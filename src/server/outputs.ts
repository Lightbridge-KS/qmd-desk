import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import {
	basename,
	dirname,
	extname,
	isAbsolute,
	relative,
	resolve,
} from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
	formatKey,
	type Target,
	target,
	type Unavailable,
} from "../protocol/jobs.ts";
import type { Binding } from "./binding.ts";

const naming = z.object({ "output-file": z.string().optional() });
const inspected = z.object({
	fileInformation: z.record(z.string(), z.unknown()).optional(),
	formats: z.record(
		z.string(),
		z.object({
			identifier: z.object({ "base-format": z.string() }),
			pandoc: naming,
		}),
	),
	project: z
		.object({
			dir: z.string(),
			config: naming
				.extend({
					project: z
						.object({
							type: z.string().optional(),
							"output-dir": z.string().optional(),
						})
						.optional(),
				})
				.optional(),
		})
		.optional(),
});
function inside(dir: string, path: string): boolean {
	const rel = relative(dir, path);
	return !!rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith("../");
}

export type Format = { target: Target; file: string };
export function formats(json: string, binding: Binding) {
	const { root, path } = binding;
	const parsed = inspected.parse(JSON.parse(json));
	const project = parsed.project?.config?.project;
	const validProject =
		(!project?.type || project.type === "default") &&
		(!parsed.project || resolve(parsed.project.dir) === root);
	const destination = resolve(
		root,
		project?.["output-dir"] ?? ".",
		relative(root, dirname(path)),
	);
	const available: Format[] = [];
	const unavailable: Unavailable[] = [];
	// An explicit --to outside the configured formats inherits the article
	// or project filename, but never a sibling format's private override.
	const info = parsed.fileInformation;
	const entry =
		info?.[`./${basename(path)}`] ?? info?.[basename(path)] ?? info?.[path];
	const common =
		z.object({ metadata: naming.optional() }).optional().parse(entry)
			?.metadata?.["output-file"] ?? parsed.project?.config?.["output-file"];
	const add = (selected: Target, name = common) => {
		const { base, key } = selected;
		const stem = name ?? basename(path, ".qmd");
		const file = resolve(
			destination,
			name?.endsWith(`.${base}`) ? name : `${stem}.${base}`,
		);
		if (
			!inside(root, file) ||
			!stem ||
			[".", "..", "-"].includes(stem) ||
			basename(stem) !== stem ||
			/[\p{Cc}]/u.test(stem)
		) {
			unavailable.push({
				key,
				configured: selected.configured,
				reason: "destination",
			});
			return;
		}
		available.push({ target: selected, file });
	};
	for (const [key, f] of Object.entries(parsed.formats)) {
		const parsedKey = formatKey.safeParse(key);
		const t = target.safeParse({
			key,
			base: f.identifier["base-format"],
			configured: true,
		});
		if (!t.success || !validProject) {
			unavailable.push({
				configured: true,
				key: parsedKey.success ? key : "Unrecognized format",
				reason: validProject ? "format" : "project",
			});
			continue;
		}
		add(t.data, f.pandoc["output-file"]);
	}
	for (const base of ["html", "docx", "pdf"] as const) {
		if (!validProject || Object.hasOwn(parsed.formats, base)) continue;
		add({ key: base, base, configured: false });
	}
	return { available, unavailable };
}
// Only plain files in the canonical project can be output candidates.
// Check before Quarto as well as afterwards, including a not-yet-created
// output folder beneath an existing symlink.
export async function destinationAllowed(
	path: string,
	root: string,
): Promise<boolean> {
	if (!inside(root, path)) return false;
	for (let current = path; current !== root; current = dirname(current)) {
		try {
			const info = await lstat(current);
			return (
				(current === path
					? info.isFile() && info.nlink === 1
					: info.isDirectory()) && (await realpath(current)) === current
			);
		} catch (error) {
			if (
				!(error instanceof Error && "code" in error && error.code === "ENOENT")
			)
				return false;
		}
	}
	return true;
}
export async function fingerprint(path: string): Promise<string | undefined> {
	try {
		const s = await lstat(path, { bigint: true });
		if (!s.isFile()) throw Error("No output file");
		return [s.dev, s.ino, s.mtimeNs, s.size].join("/");
	} catch (e) {
		if (e instanceof Error && "code" in e && e.code === "ENOENT") return;
		throw e;
	}
}
// A ZIP header alone could belong to any archive. List the container
// without extracting it and require the two standard Word parts.
async function wordParts(path: string): Promise<boolean> {
	const { stdout } = await promisify(execFile)(
		"/usr/bin/unzip",
		["-Z1", path],
		{
			timeout: 3000,
			maxBuffer: 1024 * 1024,
			env: { LC_ALL: "C" },
		},
	);
	const names = new Set(stdout.split("\n"));
	return names.has("[Content_Types].xml") && names.has("word/document.xml");
}

export function reportedOutput(
	log: string,
	input: string,
	expected: string,
): boolean {
	const paths = log.matchAll(/^Output created: (.+)$/gm);
	const reported = new Set(
		Array.from(paths, (m) => resolve(dirname(input), m[1] ?? "")),
	);
	return reported.size === 1 && reported.has(expected);
}

export async function verify(
	path: string,
	root: string,
	before: string | undefined,
): Promise<boolean> {
	try {
		if (!(await destinationAllowed(path, root))) return false;
		const after = await fingerprint(path);
		if (!after || after === before) return false;
		const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
		try {
			const { bytesRead, buffer } = await fd.read(
				Buffer.alloc(4096),
				0,
				4096,
				0,
			);
			const head = buffer.toString("utf8", 0, bytesRead);
			let matches = false;
			switch (extname(path)) {
				case ".pdf": {
					if (!head.startsWith("%PDF-")) return false;
					const { size } = await fd.stat();
					const tail = await fd.read(
						Buffer.alloc(1024),
						0,
						1024,
						Math.max(0, size - 1024),
					);
					matches = /%%EOF\s*$/.test(
						tail.buffer.toString("ascii", 0, tail.bytesRead),
					);
					break;
				}
				case ".docx":
					matches =
						head.startsWith("PK\u0003\u0004") && (await wordParts(path));
					break;
				case ".html":
					matches = /^\s*<(?:!doctype\s+html|html)(?:\s|>)/i.test(head);
			}
			return matches && (await fingerprint(path)) === after;
		} finally {
			await fd.close();
		}
	} catch {
		return false;
	}
}
