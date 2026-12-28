import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { chmod, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { bind } from "../src/server/binding.ts";
import { lockInput } from "../src/server/lock.ts";
import {
	destinationAllowed,
	fingerprint,
	formats,
	verify,
} from "../src/server/outputs.ts";
import { connect, fixture } from "./client.ts";

test("relocated stdio plugin declares exactly one .qmd handler and only app tools", async (t) => {
	const f = await fixture(t, "counter");
	const p = await connect(t, f, { PATH: f.home });
	const { tools } = await p.client.listTools();
	assert.deepEqual(tools.map((x) => x.name).sort(), [
		"desk_job",
		"desk_recovery",
		"desk_scope",
		"desk_start",
		"qmd_open",
	]);
	for (const tool of tools)
		assert.deepEqual(
			tool._meta?.ui,
			tool.name === "qmd_open"
				? { resourceUri: "ui://qmd-desk/editor-v1", visibility: ["app"] }
				: { visibility: ["app"] },
		);
	assert.deepEqual(
		tools.find((x) => x.name === "qmd_open")?._meta?.["openai/ui"],
		{ entrypoints: [{ type: "file", extensions: [".qmd"] }] },
	);
	const file = { name: "counter.qmd", resourceUri: "host://opaque" };
	assert.deepEqual(await p.call("qmd_open", { file }, null), { file });
	const { contents } = await p.client.readResource({
		uri: "ui://qmd-desk/editor-v1",
	});
	const html = contents[0];
	assert(html && "text" in html && typeof html.text === "string");
	assert.equal(html.mimeType, "text/html;profile=mcp-app");
	assert(html.text.includes("Quarto") && !/<script src=/.test(html.text));
	assert(
		html.text ===
			(await readFile(join(f.home, "moved plugin/dist/editor.html"), "utf8")),
	);
	assert.deepEqual(await readdir(f.dir), ["counter.qmd"]);
});

test("no job for an unbound, mismatched, untrusted, stale or malformed request", async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f, { PATH: f.home });
	const data = {
		owner: p.owner,
		trusted: true,
		permit: String(randomUUID()),
		digest: await p.digest(),
		kind: "render",
		format: "html",
	};
	assert.deepEqual(await p.call("desk_scope", { owner: p.owner }, null), {
		error: "NO_BINDING",
	});
	assert.deepEqual(await p.call("desk_start", data, null), {
		error: "NO_BINDING",
	});
	assert.deepEqual(await p.call("desk_start", data), {
		error: "TRUST_REQUIRED",
	});
	data.permit = await p.scope();
	const other = join(f.dir, "other.qmd");
	await writeFile(other, "other");
	assert.deepEqual(await p.call("desk_start", data, other), {
		error: "TRUST_REQUIRED",
	});
	for (const fields of [
		{ path: f.path },
		{ trusted: false },
		{ format: "--help" },
		{ format: "html --execute" },
	]) {
		const result = await p.client
			.callTool({
				name: "desk_start",
				arguments: { ...data, ...fields },
				_meta: { "openai/resource": { path: f.path } },
			})
			.catch(() => ({ isError: true }));
		assert.equal(result.isError, true);
	}
	const result = await p.finish(
		await p.start("render", "html", "0".repeat(64)),
	);
	assert.equal(result.error, "STALE_INPUT");
	const failed = await p.finish(await p.start("inspect"));
	assert.equal(failed.error, "QUARTO_FAILED");
	assert.match(failed.log ?? "", /local PATH/);
	assert.deepEqual((await readdir(f.dir)).sort(), ["article.qmd", "other.qmd"]);
});

test("normal exit reaps a helper with redirected pipes before the lock is released", async (t) => {
	const f = await fixture(t);
	await writeFile(
		join(f.home, "quarto"),
		`#!/bin/sh
/bin/sleep 10 </dev/null >/dev/null 2>&1 &
echo "$!" > helper.pid
echo '{"formats":{}}'
`,
		{ mode: 0o700 },
	);
	const client = await connect(t, f, { PATH: f.home });
	const result = await client.finish(await client.start("inspect"));
	assert.equal(result.phase, "done", JSON.stringify(result));
	const pid = Number(await readFile(join(f.dir, "helper.pid"), "utf8"));
	assert(Number.isSafeInteger(pid) && pid > 1);
	assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
	assert.deepEqual(await readdir(join(f.home, ".qmd-desk-locks")), []);
});

test("lock is exclusive and only its owner can release it", async (t) => {
	const f = await fixture(t);
	const dir = join(f.home, "locks");
	const release = await lockInput(f.path, dir);
	await assert.rejects(lockInput(f.path, dir), { code: "EEXIST" });
	const [name] = await readdir(dir);
	assert(name);
	await writeFile(join(dir, name), "different owner");
	await assert.rejects(release());
	await chmod(dir, 0o755);
	await assert.rejects(lockInput(`${f.path}x`, dir));
});

test("custom targets are exact and stale outputs or escaping destinations are unverifiable", async (t) => {
	const f = await fixture(t);
	const spec = {
		identifier: { "base-format": "docx" },
		pandoc: { "output-file": "journal.docx" },
	};
	const b = await bind(f.path);
	const choices = formats(
		JSON.stringify({ formats: { "journal-docx": spec } }),
		b,
	);
	const first = choices.available[0];
	assert(first);
	assert.equal(first.target.key, "journal-docx");
	assert.equal(first.file, join(f.dir, "journal.docx"));
	assert(
		choices.available.some(
			(x) => x.target.key === "docx" && x.file === join(f.dir, "article.docx"),
		),
	);
	await writeFile(first.file, "old");
	const before = await fingerprint(first.file);
	assert(!(await verify(first.file, b.root, before)));
	await writeFile(first.file, "changed but not Word");
	assert(!(await verify(first.file, b.root, before)));
	await writeFile(first.file, "PK\x03\x04synthetic");
	assert(!(await verify(first.file, b.root, before)));
	const link = join(f.dir, "old.docx");
	await symlink(first.file, link);
	assert(!(await verify(link, b.root, undefined)));
	assert.equal(
		formats(
			JSON.stringify({
				project: {
					dir: b.root,
					config: { project: { "output-dir": "../outside" } },
				},
				formats: { docx: spec },
			}),
			b,
		).available.length,
		0,
	);
});

test("unsupported formats and unsafe destinations cannot fall back to the base writer", async (t) => {
	const f = await fixture(t);
	const b = await bind(f.path);
	const sample = (base: string, name: string) => ({
		identifier: { "base-format": base },
		pandoc: { "output-file": name },
	});
	const doc = {
		formats: {
			typst: sample("typst", "article.pdf"),
			"abc-html": sample("html", "web.html"),
			docx: sample("docx", "../outside.docx"),
			"--exec": sample("html", "other.html"),
		},
	};
	const catalog = formats(JSON.stringify(doc), b);
	assert.deepEqual(
		catalog.available.map((x) => [x.target.key, x.target.configured]),
		[
			["abc-html", true],
			["html", false],
			["pdf", false],
		],
	);
	assert.deepEqual(
		catalog.unavailable.map((x) => [x.key, x.reason]),
		[
			["typst", "format"],
			["docx", "destination"],
			["Unrecognized format", "format"],
		],
	);
	const site = formats(
		JSON.stringify({
			...doc,
			project: { dir: b.root, config: { project: { type: "website" } } },
		}),
		b,
	);
	assert.equal(site.available.length, 0);
	assert(site.unavailable.every((item) => item.reason === "project"));
	await symlink(f.home, join(b.root, "link"));
	assert(
		!(await destinationAllowed(
			join(b.root, "link", "new", "file.html"),
			b.root,
		)),
	);
	assert(await destinationAllowed(join(b.root, "new", "file.html"), b.root));
});

test("the runner rejects a false success and a changed input even when execution failed", async (t) => {
	const f = await fixture(t);
	const runner = join(f.home, "quarto");
	const resultPath = join(f.dir, "article.html");
	await writeFile(resultPath, "<!DOCTYPE html><p>Old</p>");
	const p = await connect(t, f, { PATH: f.home });
	const run = async (commands: string) => {
		await writeFile(
			runner,
			[
				"#!/bin/sh",
				'if [ "$1" = inspect ]; then',
				'  echo \'{"formats":{"html":{"identifier":{"base-format":"html"},"pandoc":{}}}}\'',
				"  exit 0",
				"fi",
				commands,
			].join("\n"),
			{ mode: 0o700 },
		);
		const result = await p.finish(await p.start("render", "html"));
		assert(!result.output);
		return result.error;
	};
	assert.equal(
		await run("echo 'Output created: article.html'"),
		"OUTPUT_UNVERIFIED",
	);
	assert.equal(await run("echo 'changed' > article.html"), "OUTPUT_UNVERIFIED");
	assert.equal(
		await run(
			"echo '<!DOCTYPE html><p>New</p>' > article.html\necho 'Output created: elsewhere.html'",
		),
		"OUTPUT_UNVERIFIED",
	);
	assert.equal(
		await run("echo '<!DOCTYPE html><p>Absent</p>' > article.html"),
		"OUTPUT_UNVERIFIED",
	);
	assert.equal(await run("echo change >> article.qmd\nexit 1"), "STALE_INPUT");
	assert.deepEqual(await readdir(join(f.home, ".qmd-desk-locks")), []);
});

test("an unsafe shared output filename also excludes unconfigured writers", async (t) => {
	const f = await fixture(t);
	const b = await bind(f.path);
	const shared = { "output-file": "../outside" };
	const data = {
		formats: {
			html: {
				identifier: { "base-format": "html" },
				pandoc: { "output-file": "page" },
			},
		},
		fileInformation: { "./article.qmd": { metadata: shared } },
	};
	const catalog = formats(JSON.stringify(data), b);
	assert.deepEqual(
		catalog.available.map((x) => x.file),
		[join(b.root, "page.html")],
	);
	assert.deepEqual(catalog.unavailable, [
		{ key: "docx", reason: "destination", configured: false },
		{ key: "pdf", reason: "destination", configured: false },
	]);
});
