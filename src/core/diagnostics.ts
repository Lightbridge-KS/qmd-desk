import type { Landmark, Manuscript } from "./manuscript.ts";

export const advice = {
	QUARTO_MISSING:
		"Install Quarto or add it to Desktop’s PATH, then restart Desktop.",
	KNITR_FAILURE:
		"Check the R chunk and its inputs. Open the log for the original error.",
	YAML_ERROR:
		"Check indentation and field names in the document or project YAML.",
	TEX_MISSING: "Check the PDF engine and TeX installation with quarto check.",
	R_MISSING: "Check the R installation, knitr and rmarkdown with quarto check.",
	JUPYTER_MISSING:
		"Check the Python environment and selected Jupyter kernel with quarto check.",
};
export type Diagnostic = { code: keyof typeof advice; chunk?: Landmark };

// Keep the raw log local. A path or line number in arbitrary program
// output is insufficient to direct the author or Codex to another file.
export function diagnose(
	log: string,
	file: string,
	doc?: Manuscript,
): Diagnostic | undefined {
	if (log.includes("Quarto could not be started. Check the local PATH."))
		return { code: "QUARTO_MISSING" };
	if (/\bYAML(?:Exception|ParseError|Error)|error parsing yaml/i.test(log))
		return { code: "YAML_ERROR" };
	if (
		/(?:no |unable to find |could not find )(?:tex installation|latex installation|pdflatex|xelatex|lualatex)|(?:pdflatex|xelatex|lualatex)(?:\.exe)?[: ]+(?:command )?not found/i.test(
			log,
		)
	)
		return { code: "TEX_MISSING" };
	if (
		/(?:unable to locate|could not find|no) (?:an? )?R (?:installation|executable)|there is no package called [‘'"](?:knitr|rmarkdown)|Rscript: (?:command )?not found/i.test(
			log,
		)
	)
		return { code: "R_MISSING" };
	if (
		/no module named ['"](?:jupyter|nbformat|ipykernel)|jupyter (?:is not available|is not installed|kernel .* not found)|NoSuchKernel/i.test(
			log,
		)
	)
		return { code: "JUPYTER_MISSING" };
	const failures = log.match(/^Quitting from lines? .+$/gm);
	if (!failures) return;
	const result: Diagnostic = { code: "KNITR_FAILURE" };
	if (!doc || failures.length !== 1 || !file.endsWith(".qmd")) return result;
	const parts = failures[0]?.match(
		/^Quitting from lines (\d+)-(\d+) \[([^\]]{1,100})\] \((.+)\)\s*$/,
	);
	if (!parts) return result;
	const [, start, end, id, reported] = parts;
	const renamed = `${file.slice(0, -4).replace(/ /g, "-")}.rmarkdown`;
	if (reported !== file && !(file.includes(" ") && reported === renamed))
		return result;
	const candidates = doc.entries.filter((e) => e.id === id);
	const item = candidates[0];
	if (item?.kind !== "chunk" || candidates.length !== 1) return result;
	const span = doc.block(item.from);
	if (
		span &&
		doc.lineAt(span.from)?.number === Number(start) - 1 &&
		doc.lineAt(span.to)?.number === Number(end)
	)
		result.chunk = item;
	return result;
}
