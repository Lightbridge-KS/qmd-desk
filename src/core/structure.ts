import type { Span } from "./source.ts";

// M0 allows single-line prose only. Never edit a partial citation, math span,
// code cell, or heading attribute. Expand the grammar before expanding the scope.
const protectedPattern =
	/\$\$[^$\n]*\$\$|\$[^$\n]*\$|\[[^\]\n]*@[^\]\n]*?\]|@[\p{L}\p{N}_:./-]*[\p{L}\p{N}_-]|\{#[^}\n]+\}|[+\-−]?[.,]?\p{N}+(?:[.,:/–-]\p{N}+)*(?:[eE][+-]?\d+)?(?:\s?(?:%|‰|°[CF]|[μµmunpkc]?g(?:\/(?:kg|[md]?L))?|mmHg|[μµmcdk]?m(?:[²³23])?|[md]?L|ms|s|min|h|Hz|days?|years?|months?|events?|patients?|subjects?)(?![\p{L}\p{N}]))?/gu;

export function values(text: string): string[] {
	return text.match(protectedPattern) ?? [];
}

function markup(text: string): string[] {
	return text.match(/\\.|[*_~]+|[()[\]{}]|[$@#|]/g) ?? [];
}

function unsafe(line: string): boolean {
	return (
		/^(?: {4}|\t|\s*(?:#|>|[+*-]\s|\d+[.)]\s|:::|---|\||~~~|\[.+\]:|=+\s*$))/.test(
			line,
		) ||
		/[<>\x60|\p{Cc}\p{Zl}\p{Zp}]/u.test(line) ||
		// Only recognized citations, IDs and math may contain these delimiters.
		/\]\s*[([]/.test(line) ||
		/[[\]{}\\$@]/.test(line.replace(protectedPattern, ""))
	);
}

// Anchor unshared values to the unchanged edges of the line. A replacement
// can shrink a neighboring unit without itself intersecting the new token.
function outsideValues(
	line: string,
	left: number,
	right: number,
): string | undefined {
	const fixed: [number, string][] = [];
	for (const match of line.matchAll(protectedPattern)) {
		const a = match.index;
		const b = a + match[0].length;
		if (b <= left) fixed.push([a, match[0]]);
		else if (a >= right) fixed.push([a - line.length, match[0]]);
		else if (a < left || b > right) return;
	}
	return JSON.stringify(fixed);
}

type Endpoint = { line: number; column: number };
function includes(
	end: Endpoint | undefined,
	line: number,
	column = 0,
): boolean {
	return (
		!!end && (line < end.line || (line === end.line && column <= end.column))
	);
}

// Decide at the opener. A currency amount cannot reserve the rest of a
// paragraph and hide a later code span. Skip escaped dollars, stop at the
// first real math delimiter and match code fences by their exact length.
function inlineEnd(
	rows: string[],
	line: number,
	column: number,
	opener: string,
): Endpoint | undefined {
	const math = opener === "$";
	if (math && !/\S/.test(rows[line]?.charAt(column) ?? "")) return;
	const token = math ? /\\.|\$/g : /\x60+/g;
	for (let i = line; i < rows.length; i++) {
		const row = rows[i] ?? "";
		if (i > line && !row.trim()) break;
		token.lastIndex = i === line ? column : 0;
		for (let m = token.exec(row); m; m = token.exec(row)) {
			if (m[0] !== opener) continue;
			if (
				!math ||
				(/\S/.test(row.charAt(m.index - 1)) &&
					!/\d/.test(row.charAt(m.index + 1)))
			)
				return { line: i, column: token.lastIndex - 1 };
			return;
		}
	}
	return;
}

// Block boundaries take precedence over unmatched inline delimiters, such
// as a currency amount in a callout. A closing marker can share a line with
// a new opener. Resume at its end, never in the body of the raw block.
class ProseContext {
	private raw = "";
	private display = false;
	// A price and a dollar inside code can also parse as a math pair.
	// Guard the union of those interpretations. The exact endpoint lets
	// math expire even when its closing token is inside a skipped literal.
	private math?: Endpoint;
	private code?: Endpoint;
	private div = 0;

	protectedAt(line: number): boolean {
		return !!(
			this.raw ||
			this.div ||
			this.display ||
			includes(this.math, line) ||
			includes(this.code, line)
		);
	}
	get inRawBlock(): boolean {
		return !!this.raw;
	}
	endParagraph(): void {
		this.display = false;
		this.math = undefined;
		this.code = undefined;
	}
	read(rows: string[], i: number, pricesAsText: boolean): void {
		const row = rows[i] ?? "";
		if (!this.raw && /^\s*:{3,}/.test(row)) {
			this.div = Math.max(0, this.div + (/^\s*:{3,}\s*$/.test(row) ? -1 : 1));
			this.endParagraph();
			return;
		}
		if (!row.trim() && !this.display) this.endParagraph();
		const input = row.replace(/[A-Z]/g, (c) => c.toLowerCase());
		const tokens =
			/<!--|<(script|style|pre|textarea|code)\b|\\begin\{([^{}]+)\}|\\\[|\\.|\x60+|\$\$?/g;
		while (tokens.lastIndex < input.length) {
			if (this.raw) {
				const end = input.indexOf(this.raw, tokens.lastIndex);
				if (end < 0) return;
				tokens.lastIndex = end + this.raw.length;
				this.raw = "";
				continue;
			}
			const match = tokens.exec(input);
			if (!match) return;
			const [token, html, tex] = match;
			if (includes(this.code, i, match.index)) continue;
			// Adjacent inline equations share a delimiter run. Reprocess
			// the second dollar as a possible opener.
			if (includes(this.math, i, match.index)) {
				if (
					token === "$$" &&
					this.math?.line === i &&
					this.math.column === match.index
				)
					tokens.lastIndex = match.index + 1;
				// TeX quotes are literal. The price reading handles competing code spans.
				continue;
			}
			if (token === "$") {
				if (this.display) continue;
				if (
					pricesAsText &&
					/^[+\-−]?[.,]?\p{N}/u.test(
						row.slice(tokens.lastIndex, tokens.lastIndex + 4),
					)
				)
					continue;
				this.math = inlineEnd(rows, i, tokens.lastIndex, token);
				continue;
			}
			if (token.startsWith("\x60")) {
				if (!this.display)
					this.code = inlineEnd(rows, i, tokens.lastIndex, token);
				continue;
			}
			if (token === "<!--") this.raw = "-->";
			else if (html) this.raw = `</${html}>`;
			else if (tex) this.raw = `\\end{${tex}}`;
			else if (token === "\\[") this.raw = "\\]";
			else if (token === "$$") this.display = !this.display;
		}
	}
}

function opensMetadata(rows: string[], i: number): boolean {
	if (i === 0) return true;
	if (rows[i - 1]?.trim() || !rows[i + 1]?.trim()) return false;
	let next = i + 1;
	while (next < rows.length && /^\s*(?:#|$)/.test(rows[next] ?? "")) next++;
	return /^\s*[^:\s].*?:(?:\s|$)/.test(rows[next] ?? "");
}

function inProtectedBlock(text: string, start: number): boolean {
	const rows = text.split("\n");
	// A price may pair with a dollar anywhere inside a code span, raw
	// block or equation. Run the two readings independently so that an
	// opener in one cannot swallow a protected construct in the other.
	return (
		protectedIn(rows, start, false) ||
		(/\$[+\-−]?[.,]?\p{N}/u.test(text.slice(0, start)) &&
			protectedIn(rows, start, true))
	);
}

function protectedIn(
	rows: string[],
	start: number,
	pricesAsText: boolean,
): boolean {
	let offset = 0;
	let yaml = false;
	let fence = "";
	const context = new ProseContext();
	for (const [i, row] of rows.entries()) {
		if (offset === start) {
			// The line above a Setext underline is a heading.
			return !!(
				yaml ||
				fence ||
				context.protectedAt(i) ||
				/^\s*(?:=+|-+)\s*$/.test(rows[i + 1] ?? "")
			);
		}
		offset += row.length + 1;
		if (yaml) {
			if (/^(?:---|\.\.\.)\s*$/.test(row)) yaml = false;
			continue;
		}
		if (fence) {
			if (
				row.trim().startsWith(fence) &&
				row
					.trim()
					.split("")
					.every((c) => c === fence[0])
			)
				fence = "";
			continue;
		}
		if (context.inRawBlock) {
			context.read(rows, i, pricesAsText);
			continue;
		}
		fence = row.trimStart().match(/^(?:\x60{3,}|~{3,})/)?.[0] ?? "";
		if (fence) {
			context.endParagraph();
			continue;
		}
		// A thematic break between paragraphs is not a metadata opener.
		if (/^---\s*$/.test(row) && opensMetadata(rows, i)) {
			yaml = true;
			context.endParagraph();
			continue;
		}
		context.read(rows, i, pricesAsText);
	}
	return true;
}

export function proseLine(
	text: string,
	span: Span,
): { line: string; left: number; right: number; outside: string } | undefined {
	if (
		span.from < 0 ||
		span.to > text.length ||
		span.to <= span.from ||
		span.to - span.from > 1200 ||
		!text.slice(span.from, span.to).isWellFormed()
	)
		return;
	const start = text.lastIndexOf("\n", span.from - 1) + 1;
	const end = text.indexOf("\n", span.from);
	if (end !== -1 && end < span.to) return;
	const line = text.slice(start, end === -1 ? undefined : end);
	if (unsafe(line) || inProtectedBlock(text, start)) return;
	const left = span.from - start;
	const right = span.to - start;
	const outside = outsideValues(line, left, right);
	if (outside === undefined) return;
	return { line, left, right, outside };
}

export function checkChange(
	text: string,
	span: Span,
	replacement: string,
	allowValues: boolean,
): "PROTECTED_CHANGE" | "UNSAFE_RANGE" | undefined {
	const context = proseLine(text, span);
	if (
		!context ||
		!replacement.trim() ||
		replacement.length > 1200 ||
		!replacement.isWellFormed()
	)
		return "UNSAFE_RANGE";
	const { line, left, right } = context;
	const next = line.slice(0, left) + replacement + line.slice(right);
	if (unsafe(next)) return "UNSAFE_RANGE";
	if (
		!allowValues &&
		JSON.stringify(values(next)) !== JSON.stringify(values(line))
	)
		return "PROTECTED_CHANGE";
	if (outsideValues(next, left, left + replacement.length) !== context.outside)
		return "UNSAFE_RANGE";
	if (JSON.stringify(markup(line)) !== JSON.stringify(markup(next)))
		return "UNSAFE_RANGE";
	return;
}
