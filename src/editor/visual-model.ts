import { parser } from "@lezer/markdown";
import { Manuscript, type SourceLine } from "../core/manuscript.ts";
import type { Span } from "../core/source.ts";
import { bareCitation } from "../core/structure.ts";

export type InlineStyle = "bold" | "italic" | "inline";
export type Format = InlineStyle | 0 | 1 | 2 | 3;
export type Cell = Span & { align: "left" | "right" | "center" };
export type Part = Span & {
	kind:
		| "prefix"
		| "attribute"
		| "open"
		| "close"
		| "citation"
		| "math"
		| "equation"
		| "table"
		| "chunk"
		| "yaml"
		| "source";
	cells?: Cell[][];
};
type Style = Span & {
	kind: InlineStyle | "link" | "list" | "blank" | "heading";
	level?: number;
};
export type Edit = Span & { insert: string };
export type Command = Edit & { selection: Span };

function intersects(a: Span, b: Span): boolean {
	return a.from < b.to && b.from < a.to;
}
export function plainCell(value: string): boolean {
	return (
		!!value &&
		value.trim() === value &&
		value.isWellFormed() &&
		!/^:?-+:?$/.test(value) &&
		!/[\p{Cc}\p{Zl}\p{Zp}|\\\x60$@*_[\]{}<>~^]/u.test(value)
	);
}

function pipeTable(lines: SourceLine[]): Cell[][] | undefined {
	const rule = lines[1]?.text;
	if (!rule || lines.length < 3 || lines.length > 200) return;
	const bars = rule
		.slice(1, -1)
		.split("|")
		.map((v) => v.trim());
	if (bars.length > 24 || !bars.every((v) => /^:?-+:?$/.test(v))) return;
	const rows: Cell[][] = [];
	for (const [i, line] of lines.entries()) {
		if (!/^\|.+\|$/.test(line.text)) return;
		if (i === 1) continue;
		const fields = line.text.slice(1, -1).split("|");
		if (fields.length !== bars.length) return;
		const row: Cell[] = [];
		let pos = line.from + 1;
		for (const [j, raw] of fields.entries()) {
			const body = raw.trim();
			if (!plainCell(body)) return;
			const from = pos + raw.length - raw.trimStart().length;
			const rule = bars[j] ?? "";
			row.push({
				from,
				to: from + body.length,
				align: rule.endsWith(":")
					? rule.startsWith(":")
						? "center"
						: "right"
					: "left",
			});
			pos += raw.length + 1;
		}
		rows.push(row);
	}
	return rows;
}

const inlineTokens =
	/\$(?=\S)(?:\\.|[^$\n\\])+?(?<!\s)\$(?!\d)|\[[^[\]\n]*@[\p{L}\p{N}_:.-]+[^[\]\n]*\](?!\()/u;
// Match a standalone citation, including its optional suppress-author
// marker. Ambiguous address fragments stay visible as literal source.
const boundary = /(?<=(?:^|\s)[[({"'“‘]{0,2})-?/u;
const tokens = new RegExp(
	`${inlineTokens.source}|${boundary.source}${bareCitation.source}`,
	"gu",
);

// Use Lezer only for complete, flat inline constructs. Uncertain lines
// stay visible as literal source. No HTML or link destination is mounted.
function prose(line: SourceLine, parts: Part[], styles: Style[]): boolean {
	const { from, to, text } = line;
	if (!text.trim()) {
		styles.push({ kind: "blank", from, to });
		return true;
	}
	const heading = text.match(/^( {0,3})(#{1,6})[ \t]+(?=\S)/);
	const list = text.match(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+(?=\S)/);
	if (list && /^\s*\d{4}/.test(list[0])) return false;
	const prefix = heading?.[0] ?? list?.[0] ?? "";
	const suffix = heading
		? (text.match(/[ \t]\{#[\p{L}\p{N}_.:-]+(?:\s+[^{}]+)?\}\s*$/u)?.[0] ?? "")
		: "";
	if (prefix) {
		styles.push({
			kind: heading ? "heading" : "list",
			from,
			to,
			level: heading?.[2]?.length,
		});
		parts.push({ kind: "prefix", from, to: from + prefix.length });
	}
	const start = from + prefix.length;
	const body = text.slice(prefix.length, text.length - suffix.length);
	if (!body.trim() || /^\s*(?:>|#{1,6}\s|:{2,}|\[.+\]:|\{\{<)/.test(body))
		return false;
	const local: Part[] = [];
	const mark = (
		kind: Style["kind"],
		left: number,
		right: number,
		width: number,
		closing = width,
	) => {
		local.push(
			{ kind: "open", from: left, to: left + width },
			{ kind: "close", from: right - closing, to: right },
		);
		styles.push({ kind, from: left + width, to: right - closing });
	};
	let uncertain = false;
	const masked = body.replace(tokens, (token: string, index: number) => {
		if (
			token.startsWith("[") &&
			(/[<>\\{}\x60$]/.test(token) ||
				!/(?:\[|[\s;])-?@[\p{L}\p{N}_]/u.test(token))
		)
			uncertain = true;
		local.push({
			kind: token.startsWith("$") ? "math" : "citation",
			from: start + index,
			to: start + index + token.length,
		});
		return "x".repeat(token.length);
	});
	if (uncertain || /[<>{}\\@]/.test(masked) || /\$(?![\d.,])/.test(masked))
		return false;
	// Unpaired source marks may start a construct that wraps to the next row.
	const unparsed =
		/[\x60[\]~^]|\*{2,}|(?<!\S)\*(?=\S)|(?<=\S)\*(?!\S)|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;
	let consumed = 0;
	for (const node of parser.parseInline(masked, start)) {
		if (unparsed.test(masked.slice(consumed, node.from - start))) return false;
		consumed = node.to - start;
		if (local.some((p) => intersects(p, node))) return false;
		const raw = body.slice(node.from - start, node.to - start);
		const kind = parser.nodeSet.types[node.type]?.name;
		if (
			kind === "Emphasis" ||
			kind === "StrongEmphasis" ||
			kind === "InlineCode"
		) {
			const size = kind === "StrongEmphasis" ? 2 : 1;
			if (raw.length <= 2 * size || /[*_\x60[\]]/.test(raw.slice(size, -size)))
				return false;
			mark(
				kind === "StrongEmphasis"
					? "bold"
					: kind === "Emphasis"
						? "italic"
						: "inline",
				node.from,
				node.to,
				size,
			);
		} else if (kind === "Link") {
			const label = raw.match(/^\[([^[\]*_\x60]+)\]\([^\s()]+\)$/)?.[1];
			if (!label) return false;
			mark("link", node.from, node.to, 1, raw.length - label.length - 1);
		} else return false;
	}
	if (unparsed.test(masked.slice(consumed))) return false;
	parts.push(...local);
	if (suffix) parts.push({ kind: "attribute", from: to - suffix.length, to });
	return true;
}

const marker = { bold: "**", italic: "*", inline: "\x60" } as const;
export class VisualModel {
	readonly article: Manuscript;
	readonly styles: Style[] = [];
	readonly parts: Part[] = [];
	constructor(text: string) {
		this.article = new Manuscript(text);
		const lines = this.article.lines;
		const literals = this.article.htmlBlocks;
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			if (!line) break;
			const first = i;
			let kind: Part["kind"] = "source";
			let cells: Cell[][] | undefined;
			const literal = literals.get(i);
			if (literal !== undefined) {
				i = literal;
			} else if (line.kind === "metadata") {
				while (i + 1 < lines.length && lines[i + 1]?.kind === "metadata") i++;
				if (
					first === 0 &&
					i > first &&
					i + 1 < lines.length &&
					/^(?:---|\.\.\.)\s*$/.test(lines[i]?.text ?? "")
				) {
					kind = "yaml";
				}
			} else if (line.kind === "open") {
				while (i + 1 < lines.length && lines[i + 1]?.kind === "code") i++;
				if (lines[i + 1]?.kind === "close") {
					i++;
					if (
						/^ {0,3}(?:\x60{3,}|~{3,})\s*\{(?:r|python)(?:[\s,][^}]*)?\}\s*$/i.test(
							line.text,
						)
					)
						kind = "chunk";
				}
			} else if (line.kind === "opaque" || line.kind === "attribute") {
				while (lines[i + 1]?.kind === line.kind) i++;
			} else if (line.kind === "text" && /^\s*\$\$/.test(line.text)) {
				if (/^\s*\$\$\s*$/.test(line.text)) {
					while (i + 1 < lines.length && lines[i + 1]?.kind === "opaque") {
						i++;
						if (/^\s*\$\$/.test(lines[i]?.text ?? "")) break;
					}
				}
				if (
					/^\s*\$\$(?:(?!\$\$)[\s\S])+\$\$\s*$/.test(
						text.slice(line.from, lines[i]?.to),
					)
				)
					kind = "equation";
			} else if (line.kind === "boundary" && line.text.startsWith("|")) {
				while (
					lines[i + 1]?.text.startsWith("|") &&
					lines[i + 1]?.kind === "boundary"
				)
					i++;
				if (first === 0 || !lines[first - 1]?.text.trim()) {
					cells = pipeTable(lines.slice(first, i + 1));
					if (cells) kind = "table";
				}
			} else if (line.kind === "text" && line.text.length < 16384) {
				const parts: Part[] = [],
					styles: Style[] = [];
				if (prose(line, parts, styles)) {
					this.parts.push(...parts);
					this.styles.push(...styles);
					continue;
				}
			}
			// A row skipped by a multiline part may itself start a longer
			// HTML range. Follow overlapping ends before resuming prose.
			for (let row = first + 1; row <= i; row++) {
				const end = literals.get(row);
				if (end === undefined) continue;
				i = Math.max(i, end);
				kind = "source";
				cells = undefined;
			}
			const to = lines[i]?.to ?? line.to;
			const previous = this.parts.at(-1);
			if (
				kind === "source" &&
				previous?.kind === "source" &&
				previous.to + 1 === line.from
			)
				previous.to = to;
			else this.parts.push({ kind, from: line.from, to, cells });
		}
		this.parts.sort((a, b) => a.from - b.from);
	}

	// The line's leading marker and trailing ID have zero visual width.
	// Place Home and End on the title side of these boundaries.
	caret(pos: number): number {
		const line = this.article.lineAt(pos);
		if (!line) return pos;
		if (
			line.kind === "metadata" &&
			this.parts[0]?.kind === "yaml" &&
			pos <= this.parts[0].to
		) {
			const end = this.parts[0].to;
			const first = this.article.lines.find(
				(row) => row.from > end && row.text.trim(),
			);
			return this.caret(first?.from ?? this.article.text.length);
		}
		for (const part of this.parts) {
			if (part.from > pos) break;
			if (part.to < pos) continue;
			if (part.kind === "prefix") return part.to;
			if (part.kind === "attribute") return part.from;
		}
		return pos;
	}
	// A plain edit must preserve each hidden or protected source range
	// and its interpretation. Reparse to catch changes at a boundary.
	allows(edit: Edit): boolean {
		const { from, to, insert } = edit;
		if (
			from < 0 ||
			to < from ||
			to > this.article.text.length ||
			!insert.isWellFormed()
		)
			return false;
		if (this.parts.some((p) => intersects(p, edit))) return false;
		return this.changesOnly(edit, [], []);
	}

	format(style: Format, span: Span): Command | undefined {
		const { from, to } = span;
		const { text } = this.article;
		const line = this.article.lineAt(from);
		if (
			!line ||
			from < 0 ||
			to < from ||
			to > line.to ||
			line.kind !== "text" ||
			!line.text.trim()
		)
			return;
		if (typeof style === "number") {
			if (
				this.parts.some(
					(p) =>
						intersects(line, p) &&
						((!style && p.kind === "attribute") ||
							p.kind === "source" ||
							p.kind === "table" ||
							p.kind === "chunk" ||
							p.kind === "yaml" ||
							p.kind === "equation"),
				)
			)
				return;
			const prefix = this.parts.find(
				(p) => p.from === line.from && p.kind === "prefix",
			);
			if (
				prefix &&
				!this.styles.some((s) => s.from === line.from && s.kind === "heading")
			)
				return;
			const original = text.slice(line.from, prefix?.to ?? line.from);
			const insert = style
				? original
					? original.replace(/#+/, "#".repeat(style))
					: `${"#".repeat(style)} `
				: "";
			if (insert === original) return;
			const shift = (pos: number) =>
				line.from +
				insert.length +
				Math.max(0, pos - line.from - original.length);
			const cmd = {
				from: line.from,
				to: line.from + original.length,
				insert,
				selection: { from: shift(from), to: shift(to) },
			};
			if (
				!this.changesOnly(
					cmd,
					prefix ? [prefix] : [],
					style
						? [
								{
									kind: "prefix",
									from: line.from,
									to: line.from + insert.length,
								},
							]
						: [],
				)
			)
				return;
			return cmd;
		}
		const selected = text.slice(from, to);
		if (
			!selected ||
			selected.trim() !== selected ||
			/[*_\x60[\]\n]/.test(selected) ||
			!selected.isWellFormed()
		)
			return;
		if (this.parts.some((p) => intersects(p, span))) return;
		const current = this.styles.find(
			(s) => s.kind === style && s.from === from && s.to === to,
		);
		if (current) {
			const open = this.parts.find((p) => p.kind === "open" && p.to === from);
			const close = this.parts.find((p) => p.kind === "close" && p.from === to);
			if (!open || !close) return;
			const cmd = {
				from: open.from,
				to: close.to,
				insert: selected,
				selection: { from: open.from, to: open.from + selected.length },
			};
			return this.changesOnly(cmd, [open, close], []) ? cmd : undefined;
		}
		const token = marker[style];
		const start = from + token.length;
		const end = to + token.length;
		const cmd = {
			from,
			to,
			insert: token + selected + token,
			selection: { from: start, to: end },
		};
		return this.changesOnly(
			cmd,
			[],
			[
				{ kind: "open", from, to: start },
				{ kind: "close", from: end, to: end + token.length },
			],
		)
			? cmd
			: undefined;
	}

	cell(span: Span, insert: string): Command | undefined {
		const table = this.parts.find(
			(p) =>
				p.kind === "table" &&
				p.cells?.some((row) =>
					row.some((c) => c.from === span.from && c.to === span.to),
				),
		);
		if (!table || !plainCell(insert)) return;
		const { from, to } = span;
		const delta = insert.length - (to - from);
		const anchor = table.to + delta;
		const cmd = { from, to, insert, selection: { from: anchor, to: anchor } };
		return this.changesOnly(
			cmd,
			[table],
			[{ kind: "table", from: table.from, to: anchor }],
		)
			? cmd
			: undefined;
	}

	private changesOnly(edit: Edit, remove: Part[], add: Part[]): boolean {
		const { from, to, insert } = edit;
		const source = this.article.text;
		const text = source.slice(0, from) + insert + source.slice(to);
		if (!text.isWellFormed()) return false;
		const next = new VisualModel(text);
		const delta = insert.length - (to - from);
		const expected = this.parts
			.filter((part) => !remove.includes(part))
			.map((part) =>
				part.from >= to
					? { kind: part.kind, from: part.from + delta, to: part.to + delta }
					: part,
			);
		expected.push(...add);
		expected.sort((a, b) => a.from - b.from);
		return (
			expected.length === next.parts.length &&
			expected.every((part, n) => {
				const other = next.parts[n];
				return (
					other?.kind === part.kind &&
					part.from === other.from &&
					part.to === other.to
				);
			})
		);
	}
}
