import { strict as assert } from "node:assert";
import { test } from "node:test";
import { diagnose } from "../src/core/diagnostics.ts";
import { Manuscript } from "../src/core/manuscript.ts";

const doc = new Manuscript(
	[
		"# Results",
		"",
		"~~~{r}",
		"#| label: fig-power",
		"stop('private')",
		"~~~",
	].join("\n"),
);
const trace = "Quitting from lines 4-6 [fig-power] (article.qmd)";
test("identify one chunk in the bound article from knitr evidence", () => {
	const job = diagnose(trace, "article.qmd", doc);
	assert.equal(job?.code, "KNITR_FAILURE");
	assert.equal(job?.chunk?.line, 4);
	assert.equal(
		diagnose(
			trace.replace("article.qmd", "two-words.rmarkdown"),
			"two words.qmd",
			doc,
		)?.chunk?.line,
		4,
	);
	for (const line of [
		trace.replace("article.qmd", "other.qmd"),
		trace.replace("4-6", "3-6"),
		trace.replace("fig-power", "fig-other"),
		`${trace}\n${trace}`,
	]) {
		assert(!diagnose(line, "article.qmd", doc)?.chunk, line);
	}
	assert(!diagnose(trace, "article.qmd")?.chunk);
	assert(
		!diagnose(trace, "article.qmd", new Manuscript(`${doc.text}\n${doc.text}`))
			?.chunk,
	);
});
test("local advice describes missing prerequisites and ambiguous YAML without locating a different file", () => {
	for (const [log, code] of [
		["Quarto could not be started. Check the local PATH.", "QUARTO_MISSING"],
		["Rscript: command not found", "R_MISSING"],
		["No TeX installation was detected", "TEX_MISSING"],
		["ModuleNotFoundError: No module named 'jupyter'", "JUPYTER_MISSING"],
		[
			"ERROR: YAMLException: bad indentation of a mapping entry (5:6)",
			"YAML_ERROR",
		],
	]) {
		assert.deepEqual(diagnose(log ?? "", "article.qmd", doc), { code });
	}
	assert.equal(
		diagnose("other.qmd:4: misleading error", "article.qmd", doc),
		undefined,
	);
});
