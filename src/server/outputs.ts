import { realpath, stat } from "node:fs/promises";
import {
	basename,
	dirname,
	extname,
	isAbsolute,
	relative,
	resolve,
} from "node:path";
import { z } from "zod";
import { type Target, target } from "../protocol/jobs.ts";
import type { Binding } from "./binding.ts";

const inspected = z.object({
	formats: z.record(
		z.string(),
		z.object({
			identifier: z.object({ "base-format": z.string() }),
			pandoc: z.object({ "output-file": z.string().optional() }),
		}),
	),
	project: z
		.object({
			dir: z.string(),
			config: z
				.object({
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

export type Format = { target: Target; file: string; configured: boolean };
export function formats(json: string, binding: Binding): Format[] {
	const { root, path } = binding;
	const parsed = inspected.parse(JSON.parse(json));
	const project = parsed.project?.config?.project;
	if (
		(project?.type && project.type !== "default") ||
		(parsed.project && resolve(parsed.project.dir) !== root)
	)
		return [];
	const destination = resolve(
		root,
		project?.["output-dir"] ?? ".",
		relative(root, dirname(path)),
	);
	const result: Format[] = [];
	const configured = Object.entries(parsed.formats);
	for (const [key, f] of configured) {
		const t = target.safeParse({ key, base: f.identifier["base-format"] });
		if (!t.success) continue;
		const name =
			f.pandoc["output-file"] ?? `${basename(path, ".qmd")}.${t.data.base}`;
		const output = resolve(destination, name);
		if (
			inside(root, output) &&
			basename(name) === name &&
			extname(name) === `.${t.data.base}`
		) {
			result.push({ target: t.data, file: output, configured: true });
		}
	}
	for (const base of ["html", "docx", "pdf"] as const) {
		if (Object.hasOwn(parsed.formats, base)) continue;
		const file = resolve(destination, `${basename(path, ".qmd")}.${base}`);
		if (inside(root, file))
			result.push({ target: { key: base, base }, file, configured: false });
	}
	return result;
}
export async function fingerprint(path: string): Promise<string | undefined> {
	try {
		const s = await stat(path, { bigint: true });
		if (!s.isFile()) throw Error("No output file");
		return [s.dev, s.ino, s.mtimeNs, s.ctimeNs, s.size].join("/");
	} catch (e) {
		if (e instanceof Error && "code" in e && e.code === "ENOENT") return;
		throw e;
	}
}
export async function verify(
	path: string,
	root: string,
	before: string | undefined,
): Promise<boolean> {
	try {
		const after = await fingerprint(path);
		return (
			!!after &&
			after !== before &&
			inside(root, path) &&
			(await realpath(path)) === path &&
			(await stat(path)).size > 0
		);
	} catch {
		return false;
	}
}
