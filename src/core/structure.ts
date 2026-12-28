import type { Span } from "./source.ts";

// Single-line prose only. The unit vocabulary is deliberately finite. Keep
// punctuation, common ratios and emphasis between a value and unit intact.
const unit =
	/(?:%|‰|°[CF]|[μµmunpkc]?g|mmHg|[μµmcdk]?m[²³23]?|[μµmd]?L|ms|s|min|h|N|[kM]?Hz|[mμµ]?mol|mEq|[kM]?Pa|IU|U|[kM]?W|[mμµ]?Sv|[mμµ]?Gy|seconds?|minutes?|hours?|days?|weeks?|years?|months?|events?|patients?|subjects?|คน|ปี|วัน)/u;
const quantity = /[+\-−]?[.,]?\p{N}+(?:[.,:/–-]\p{N}+)*(?:[eE][+-]?\d+)?/u;
// Internal punctuation is part of a citation. Terminal prose punctuation
// stays outside the protected range. Keep the Visual and review keys aligned.
export const bareCitation =
	/@[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_:.#$%&+?~/-]*[\p{L}\p{M}\p{N}_-])?/u;
const token =
	/\$\$[^$\n]*\$\$|\$[^$\n]*\$|\[[^\]\n]*@[^\]\n]*?\]|\{#[^}\n]+\}/u;
const gap = /[*_]{0,3}[^\S\n]*[*_]{0,3}/;
const protectedPattern = new RegExp(
	`${token.source}|${bareCitation.source}|${quantity.source}(?:${gap.source}${unit.source}(?:/${unit.source}){0,3}(?![\\p{L}\\p{N}]))?`,
	"gu",
);

export function values(text: string): string[] {
	return text.match(protectedPattern) ?? [];
}

function markup(text: string): string[] {
	return text.match(/\\.|[*_~]+|[()[\]{}]|[$@#|]/g) ?? [];
}

// Both sides of a proposed edit must still describe prose. A rule may
// have the same sequence of emphasis marks as a line of ordinary text.
const thematic =
	/^ {0,3}(?:\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,}|-(?:[ \t]*-){2,})[ \t]*$/;
const underline = /^\s*(?:=+|-+)\s*$/;
const tableRule = /^ {0,3}[-=]{2,}(?:[ \t]+[-=]{2,})+[ \t]*$/;
const border = /^ {0,3}\+(?:[:=-]+\+)+[ \t]*$/;

function structural(row: string): boolean {
	return (
		thematic.test(row) ||
		underline.test(row) ||
		tableRule.test(row) ||
		border.test(row) ||
		/^(?: {4}| {0,3}\t|\s*table:(?:\s|$))/i.test(row) ||
		cellPipe(row)
	);
}

function unsafe(line: string): boolean {
	return (
		structural(line) ||
		/^(?: {4}|\t|\s*(?:#|>|[+*-]\s|\d+[.)]\s|:(?:\s|::)|---|\||~~~|\[.+\]:|=+\s*$))/.test(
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

// Markdown link destinations can contain escaped or nested parentheses.
// Reject uncertain suffixes rather than turning a query parameter into a
// local navigation target. An angle-bracket destination ends at ">".
function linkEnd(row: string, start: number): number | undefined {
	let depth = 1;
	let closer = "";
	for (let i = start; i < row.length; i++) {
		const c = row.charAt(i);
		if (c === "\\") {
			i++;
			continue;
		}
		if (closer) {
			if (c === closer) closer = "";
		} else if (c === "<") closer = ">";
		else if ((c === '"' || c === "'") && /\s/.test(row.charAt(i - 1)))
			closer = c;
		else if (c === "(") depth++;
		else if (c === ")" && --depth === 0) return i + 1;
	}
	return;
}

// Admit only a standalone token. Checking the complete opening punctuation
// run keeps an underscore or asterisk in an address out of the emphasis case.
function referenceId(row: string, at: number, id: string): string | undefined {
	const before = row.slice(Math.max(0, at - 8), at);
	const opening = before.match(/(?:^|\s)[[({"'“‘]{0,2}(\*{1,3}|_{1,3})?$/u);
	if (!opening) return;
	const mark = opening[1];
	if (mark) {
		if (mark.startsWith("_") && id.endsWith(mark))
			id = id.slice(0, -mark.length);
		else if (!row.startsWith(mark, at + 1 + id.length)) return;
	}
	return id.length <= 120 ? id : undefined;
}

// Match complete tags in the original source. A quoted value may span a
// blank, a heading or a table-like row. A comparison such as p<q. has no
// complete tag and must not hide the next reference. Keep offsets in UTF-16.
function tagAt(
	text: string,
	from: number,
): { to: number; name?: string } | undefined {
	const tag =
		/<(\/?[A-Za-z][\w:-]*)(?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=\x60<>]+))?)*\s*\/?>/y;
	tag.lastIndex = from;
	const match = tag.exec(text);
	if (match) return { to: tag.lastIndex, name: match[1]?.toLowerCase() };
	return;
}

// A reference scan can start partway through a wrapped tag. Consider
// only openers in prose. A tag fragment in inline or fenced code must
// never consume attributes or prose in another example.
function afterTag(text: string, start: number): number {
	if (!start || text.lastIndexOf("<", start - 1) < 0) return start;
	const rows = text.split("\n");
	const context = new ProseContext();
	let line = 0;
	let offset = 0;
	for (const _kind of classify(rows, false, context)) {
		if (offset >= start || context.tagEnd > start) break;
		offset += (rows[line++]?.length ?? 0) + 1;
	}
	return Math.max(start, context.tagEnd);
}

// Scan only complete source rows. A selection boundary must not make a
// partial ID, literal example or fragment of an address into a reference.
export function* inlineReferences(
	text: string,
	start: number,
	stop: number,
): Generator<{ id: string; from: number; to: number }> {
	const row = text.slice(start, stop);
	if (/^ {0,3}\[.+\]:/.test(row)) return;
	const tokens =
		/\\begin\{|\\\[|\\.|\x60+|\$\$?|<!--|<|\]\(|\{\{<|(?:[a-zA-Z][a-zA-Z0-9+.-]{0,19}:\/\/|www\.)\S+|@((?:fig|tbl|sec|eq|lst|thm|lem|cor|prp|cnj|def|exm|exr|sol|rem|nte|tip|wrn|imp|cau)-[\p{L}\p{N}_:.-]*[\p{L}\p{N}_-])(?![\p{L}\p{N}\p{M}_:/-])/gu;
	const citationAt = new RegExp(bareCitation.source, "uy");
	tokens.lastIndex = afterTag(text, start) - start;
	for (let m = tokens.exec(row); m; m = tokens.exec(row)) {
		const [token, id] = m;
		if (id) {
			// A longer citation key must never reveal a shorter local label.
			citationAt.lastIndex = m.index;
			if (citationAt.exec(row)?.[0] !== token) continue;
			const key = referenceId(row, m.index, id);
			if (key) yield { id: key, from: m.index, to: m.index + key.length + 1 };
		} else if (token.startsWith("\x60") || token === "$") {
			const end = inlineEnd([row], 0, tokens.lastIndex, token);
			if (!end) {
				if (token === "$" && /^\d/.test(row.charAt(tokens.lastIndex))) continue;
				return;
			}
			tokens.lastIndex = end.column + 1;
		} else if (token === "\\[" || token === "\\begin{") return;
		else if (token === "](") {
			const end = linkEnd(row, tokens.lastIndex);
			if (end === undefined) return;
			tokens.lastIndex = end;
		} else {
			let raw: string | undefined;
			if (token === "<") {
				const tag = tagAt(text, start + m.index);
				if (!tag) continue;
				if (tag.name && /^(?:script|style|pre|textarea|code)$/.test(tag.name))
					raw = tag.name;
				tokens.lastIndex = tag.to - start;
			}
			const close = raw
				? `</${raw}>`
				: token === "<!--"
					? "-->"
					: token === "{{<"
						? ">}}"
						: token === "$$"
							? "$$"
							: "";
			if (close) {
				const input = raw ? row.replace(/[A-Z]/g, (c) => c.toLowerCase()) : row;
				const end = input.indexOf(close, tokens.lastIndex);
				if (end < 0) return;
				tokens.lastIndex = end + close.length;
			}
		}
	}
}

// A pipe within an inline formula, escape or code span is not a table cell.
function cellPipe(row: string): boolean {
	if (!row.includes("|")) return false;
	const tokens = /\\.|\x60+|\$|\|/g;
	for (let m = tokens.exec(row); m; m = tokens.exec(row)) {
		const token = m[0];
		if (token === "|") return true;
		if (token.startsWith("\\")) continue;
		const end = inlineEnd([row], 0, tokens.lastIndex, token);
		if (end) tokens.lastIndex = end.column + 1;
	}
	return false;
}

// Block boundaries take precedence over unmatched inline delimiters, such
// as a currency amount in a callout. A closing marker can share a line with
// a new opener. Resume at its end, never in the body of the raw block.
class ProseContext {
	// Absolute UTF-16 end of the last complete tag. Attribute values
	// can contain code examples, comments and even entire fenced rows.
	tagEnd = 0;
	private source?: string;
	private raw = "";
	private display = false;
	// A price and a dollar inside code can also parse as a math pair.
	// Guard the union of those interpretations. The exact endpoint lets
	// math expire even when its closing token is inside a skipped literal.
	private math?: Endpoint;
	private code?: Endpoint;
	private div = 0;
	private readonly htmlBlocks?: Map<number, number>;
	private readonly openings = new Map<
		string,
		{ strict: number[]; withIndent: number[] }
	>();
	constructor(htmlBlocks?: Map<number, number>) {
		this.htmlBlocks = htmlBlocks;
	}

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
	read(rows: string[], i: number, pricesAsText: boolean, offset: number): void {
		const row = rows[i] ?? "";
		if (this.tagEnd <= offset && !this.raw && /^\s*:{3,}/.test(row)) {
			this.div = Math.max(0, this.div + (/^\s*:{3,}\s*$/.test(row) ? -1 : 1));
			this.endParagraph();
			return;
		}
		if (!row.trim() && !this.display) this.endParagraph();
		const input = row.replace(/[A-Z]/g, (c) => c.toLowerCase());
		const tokens =
			/<!--|\{\{<|<(script|style|pre|textarea|code)(?=[\s/>]|$)|\\begin\{([^{}]+)\}|\\\[|\\.|\x60+|\$\$?|</g;
		tokens.lastIndex = Math.max(0, this.tagEnd - offset);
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
			if ((html || token === "<") && !this.display) {
				this.source ??= rows.join("\n");
				const tag = tagAt(this.source, offset + match.index);
				if (tag) {
					if (!html && tag.name && this.source[tag.to - 2] !== "/")
						this.tag(tag.name, i);
					this.tagEnd = tag.to;
					tokens.lastIndex = this.tagEnd - offset;
				}
			}
			if (token === "<!--") this.raw = "-->";
			else if (token === "{{<") this.raw = ">}}";
			else if (html) this.raw = `</${html}>`;
			else if (tex) this.raw = `\\end{${tex}}`;
			else if (token === "\\[") this.raw = "\\]";
			else if (token === "$$") this.display = !this.display;
		}
	}
	// An indented closer can end a paragraph or illustrate a tag in a
	// code block. Keep both interpretations so an example cannot consume
	// the real closer. Examples never open a container in following prose.
	indented(row: string, i: number): void {
		if (!this.htmlBlocks || !this.openings.size) return;
		for (const match of row.matchAll(/<\/([A-Za-z][\w:-]*)\s*>/g)) {
			const name = match[1]?.toLowerCase();
			if (name) this.close(name, i, true);
		}
	}
	// Only this scanner knows whether a tag is in a comment, a quoted
	// attribute, an equation, a code span or a raw script. Match containers
	// here so a literal closing tag cannot expose a protected paragraph.
	private tag(name: string, i: number): void {
		if (!this.htmlBlocks) return;
		if (name.startsWith("/")) {
			this.close(name.slice(1), i, false);
		} else {
			const positions = this.openings.get(name) ?? {
				strict: [],
				withIndent: [],
			};
			positions.strict.push(i);
			positions.withIndent.push(i);
			this.openings.set(name, positions);
		}
	}
	private close(name: string, i: number, indented: boolean): void {
		const positions = this.openings.get(name);
		if (!positions || !this.htmlBlocks) return;
		// Protect the widest possible span. Matching every indented closer
		// removes as many inner tags as possible. Once that stack empties,
		// an earlier example may have left even the oldest opener live.
		const from = positions.withIndent.pop() ?? positions.strict[0];
		if (!indented) positions.strict.pop();
		if (from !== undefined && from < i)
			this.htmlBlocks.set(from, Math.max(this.htmlBlocks.get(from) ?? 0, i));
	}
}

function opensMetadata(rows: string[], i: number): boolean {
	if (i === 0) return true;
	if (rows[i - 1]?.trim() || !rows[i + 1]?.trim()) return false;
	let next = i + 1;
	while (next < rows.length && /^\s*(?:#|$)/.test(rows[next] ?? "")) next++;
	return /^\s*[^:\s].*?:(?:\s|$)/.test(rows[next] ?? "");
}

export type RowKind =
	| "text"
	| "attribute"
	| "boundary"
	| "opaque"
	| "metadata"
	| "open"
	| "code"
	| "close";

// Walk each line in source order. The outline and the prose guard must agree
// on the boundaries of metadata, fences, raw content and multiline literals.
function* classify(
	rows: string[],
	pricesAsText: boolean,
	context = new ProseContext(),
): Generator<RowKind> {
	let yaml = false;
	let fence = "";
	let next = 0;
	for (const [i, row] of rows.entries()) {
		const offset = next;
		next += row.length + 1;
		if (context.tagEnd > offset) {
			// Keep an inline tag inside its paragraph, even when its value
			// resembles a metadata or code boundary. Resume after the tag.
			yield context.inRawBlock ? "opaque" : "attribute";
			context.read(rows, i, pricesAsText, offset);
			continue;
		}
		if (yaml) {
			if (/^(?:---|\.\.\.)\s*$/.test(row)) yaml = false;
			yield "metadata";
			continue;
		}
		if (fence) {
			const trimmed = row.trim();
			if (
				!/^(?: {4}| {0,3}\t)/.test(row) &&
				trimmed.startsWith(fence) &&
				trimmed.split("").every((c) => c === fence[0])
			) {
				fence = "";
				yield "close";
			} else yield "code";
			continue;
		}
		if (context.inRawBlock) {
			yield "opaque";
			context.read(rows, i, pricesAsText, offset);
			continue;
		}
		if (/^(?: {4}| {0,3}\t)/.test(row) && !context.protectedAt(i)) {
			context.indented(row, i);
			yield "boundary";
			continue;
		}
		fence = row.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1] ?? "";
		if (fence) {
			context.endParagraph();
			yield "open";
			continue;
		}
		// A thematic break between paragraphs is not a metadata opener.
		if (/^---\s*$/.test(row) && opensMetadata(rows, i)) {
			yaml = true;
			context.endParagraph();
			yield "metadata";
			continue;
		}
		yield context.protectedAt(i) ? "opaque" : "text";
		context.read(rows, i, pricesAsText, offset);
	}
}

function markTables(rows: string[], kinds: RowKind[]): void {
	// Pandoc simple tables need a column rule. Multiline tables can
	// contain blank rows, enclosed by a second rule at the bottom.
	// Do not let a rule in a fenced example protect neighboring prose.
	const outer = /^ {0,3}-{3,}[ \t]*$/;
	let groupStart = 0;
	let opening = -1;
	let columns = -1;
	// Inline syntax affects an individual cell, never the enclosing
	// table. Keep opaque continuations and only mark ordinary text.
	const protect = (start: number, end: number) => {
		for (let i = start; i < end; i++)
			if (kinds[i] === "text") kinds[i] = "boundary";
	};
	const literal = (i: number) =>
		kinds[i] === "opaque" || kinds[i] === "attribute";
	const eligible = (i: number) =>
		literal(i) ||
		((kinds[i] === "text" || kinds[i] === "boundary") &&
			!/^ {0,3}#{1,6}\s/.test(rows[i] ?? ""));
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i] ?? "";
		if (literal(i)) continue;
		if (!eligible(i)) {
			groupStart = i + 1;
			opening = -1;
			columns = -1;
			continue;
		}
		if (!row.trim()) {
			groupStart = i + 1;
			continue;
		}
		const rule = tableRule.test(row);
		if (
			columns >= 0 &&
			((opening !== columns && outer.test(row)) ||
				(opening === columns && rule && row.trim() === rows[columns]?.trim()))
		) {
			protect(opening, i + 1);
			groupStart = i + 1;
			opening = -1;
			columns = -1;
			continue;
		}
		if (!rule) continue;
		const start = groupStart;
		if (start === i || outer.test(rows[start] ?? "")) {
			opening = start;
			columns = i;
		}
		let end = i + 1;
		while (
			eligible(end) &&
			rows[end]?.trim() &&
			(literal(end) ||
				(!tableRule.test(rows[end] ?? "") && !outer.test(rows[end] ?? "")))
		)
			end++;
		protect(start, end);
		groupStart = end;
	}
}

// Check both price interpretations so a literal dollar cannot conceal a
// protected range. A second pass is unnecessary in most articles.
export function* rowKinds(
	rows: string[],
	htmlBlocks?: Map<number, number>,
): Generator<RowKind> {
	const alternate = rows.some((row) => /\$[+\-−]?[.,]?\p{N}/u.test(row))
		? classify(rows, true, new ProseContext(htmlBlocks))
		: undefined;
	const kinds = Array.from(
		classify(rows, false, new ProseContext(htmlBlocks)),
		(kind) =>
			alternate && alternate.next().value !== kind ? ("opaque" as const) : kind,
	);
	markTables(rows, kinds);
	for (const [i, kind] of kinds.entries()) {
		const row = rows[i] ?? "";
		if (
			kind === "text" &&
			(structural(row) || underline.test(rows[i + 1] ?? ""))
		)
			yield "boundary";
		else yield kind;
	}
}

function inProtectedBlock(text: string, start: number): boolean {
	const rows = text.split("\n");
	let offset = 0;
	let i = 0;
	for (const kind of rowKinds(rows)) {
		if (offset === start) return kind !== "text";
		offset += (rows[i++]?.length ?? 0) + 1;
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
