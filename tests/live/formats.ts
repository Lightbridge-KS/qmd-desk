import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { connect, fixture } from "../client.ts";

test("PDF output includes the title using an existing TeX installation", async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f);
	const result = await p.finish(await p.start("render", "pdf"));
	assert.equal(result.phase, "done", JSON.stringify(result));
	assert(result.output);
	assert.equal(
		(await readFile(result.output)).toString("ascii", 0, 5),
		"%PDF-",
	);
	const text = execFileSync("pdftotext", [result.output, "-"], {
		encoding: "utf8",
	});
	assert(text.includes("Field notes"));
});

test("a project preserves exact extension keys and renamed output paths", async (t) => {
	const f = await fixture(t);
	const project = "tests/fixtures/journal";
	for (const name of ["_quarto.yml", "_extensions"])
		await cp(join(project, name), join(f.home, name), { recursive: true });
	await cp(join(project, "study", "article.qmd"), f.path);
	const p = await connect(t, f);
	const listing = await p.finish(await p.start("inspect"));
	assert.equal(
		listing.formats?.[0]?.key,
		"journal-docx",
		JSON.stringify(listing),
	);
	assert.deepEqual(
		listing.formats?.map((t) => [t.key, t.configured]),
		[
			["journal-docx", true],
			["html", true],
			["docx", false],
			["pdf", false],
		],
	);
	for (const [key, name] of [
		["journal-docx", "for-review.docx"],
		["docx", "article.docx"],
		["html", "for-web.html"],
	] as const) {
		const result = await p.finish(await p.start("render", key));
		assert.equal(result.phase, "done", JSON.stringify(result));
		assert.equal(result.output, join(f.home, "out", basename(f.dir), name));
		if (key === "html") {
			assert((await readFile(result.output, "utf8")).includes("Field notes"));
		} else {
			const xml = execFileSync(
				"unzip",
				["-p", result.output, "word/document.xml"],
				{ encoding: "utf8" },
			);
			assert.equal(xml.includes("TOC "), key === "journal-docx");
		}
	}
});

test("real inspection lists unsupported document targets without enabling them", async (t) => {
	const f = await fixture(t);
	await writeFile(
		f.path,
		"---\ntitle: Other formats\nformat:\n  revealjs: default\n  gfm: default\n  ipynb: default\n  typst: default\n  html: default\n---\n\n## First slide\n",
	);
	const p = await connect(t, f);
	const state = await p.finish(await p.start("inspect"));
	assert.deepEqual(
		state.unavailable?.map((f) => f.key),
		["revealjs", "gfm", "ipynb", "typst"],
	);
	assert.deepEqual(
		state.formats?.map((f) => f.key),
		["html", "docx", "pdf"],
	);
	assert.equal(
		(await p.finish(await p.start("render", "revealjs"))).error,
		"UNSUPPORTED",
	);
	assert.equal(
		(await p.finish(await p.start("preview", "docx"))).error,
		"UNSUPPORTED",
	);
});
test("Web Preview prefers configured HTML extensions to plain HTML", async (t) => {
	const f = await fixture(t);
	const extension = join(f.dir, "_extensions", "local");
	await mkdir(extension, { recursive: true });
	await writeFile(
		join(extension, "_extension.yml"),
		"title: Local\nversion: 1.0.0\ncontributes:\n  formats:\n    html:\n      toc: true\n      html-math-method: mathml\n",
	);
	await writeFile(
		f.path,
		"---\ntitle: Local preview\nformat: local-html\n---\n\n## Methods\n\nA short paragraph.\n",
	);
	const p = await connect(t, f);
	const id = await p.start("preview");
	try {
		const ready = await p.finish(id);
		assert(ready.url, JSON.stringify(ready));
		const html = await (
			await fetch(ready.url, { signal: AbortSignal.timeout(5000) })
		).text();
		assert(html.includes("Local preview") && html.includes('id="TOC"'));
	} finally {
		await p.finish(id, true);
	}
});

test("article and project output names apply to explicit plain writers", async (t) => {
	const f = await fixture(t);
	await writeFile(
		join(f.home, "_quarto.yml"),
		"project:\n  type: default\n  output-dir: out\nformat: html\noutput-file: shared\n",
	);
	const p = await connect(t, f);
	for (const [header, target, expected] of [
		["", "html", "shared.html"],
		["", "docx", "shared.docx"],
		["output-file: for-web.html\n", "docx", "for-web.html.docx"],
	] as const) {
		await writeFile(
			f.path,
			`---\ntitle: Other writers\n${header}---\n\nA short paragraph.\n`,
		);
		const result = await p.finish(await p.start("render", target));
		assert.equal(result.phase, "done", JSON.stringify(result));
		assert.equal(result.output, join(f.home, "out", basename(f.dir), expected));
	}
});
