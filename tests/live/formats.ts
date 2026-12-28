import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
	await writeFile(
		join(f.home, "_quarto.yml"),
		"project:\n  type: default\n  output-dir: out\n",
	);
	const extension = join(f.home, "_extensions", "journal");
	await mkdir(extension, { recursive: true });
	await writeFile(
		join(extension, "_extension.yml"),
		`title: Journal
version: 1.0.0
contributes:
  formats:
    docx:
      toc: true
      number-sections: true
`,
	);
	await writeFile(
		f.path,
		`---
title: "Field notes"
format:
  journal-docx:
    output-file: for-review.docx
  html:
    output-file: for-web.html
    html-math-method: mathml
---

## Methods

A paragraph.
`,
	);
	const p = await connect(t, f);
	const listing = await p.finish(await p.start("inspect"));
	assert.equal(
		listing.formats?.[0]?.key,
		"journal-docx",
		JSON.stringify(listing),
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
