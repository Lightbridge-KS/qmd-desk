import type { Span } from "./source.ts";
import { inlineReferences, type RowKind, rowKinds } from "./structure.ts";

export type Landmark = Span & {
	kind: "heading" | "chunk" | "label";
	line: number;
	title: string;
	id?: string;
	depth: number;
};
export type SourceLine = Span & { kind: RowKind; text: string; number: number };

const heading = /^ {0,3}(#{1,6})\s+(.+)$/;
const attribute = /\{#([\p{L}\p{N}_.:-]+)(?:\s+[^{}]*)?\}\s*$/u;
const labelPattern = /^label:\s*(['"]?)([\p{L}\p{N}_.:-]+)\1(?:\s+#.*)?\s*$/u;
function chunkLabel(lines: SourceLine[], start: number): Landmark | undefined {
	const open = lines[start];
	if (
		!open ||
		!/^ {0,3}(?:\x60{3,}|~{3,})\s*\{[a-z]\w*(?:\s[^}]*)?\}\s*$/i.test(open.text)
	)
		return;
	let label: Landmark | undefined;
	let options = true;
	let prefix: string | undefined;
	for (let i = start + 1; i < lines.length; i++) {
		const row = lines[i];
		if (row?.kind === "close") return label;
		if (row?.kind !== "code") break;
		if (!options) continue;
		// Only a label at the root of a contiguous option preamble counts.
		// A deeper "label:" may belong to a nested mapping or block scalar.
		const option = row.text.match(/^( {0,3}#\| +)(\S.*)$/);
		if (!option?.[1] || !option[2]) {
			if (!/^ {0,3}#\|\s*$/.test(row.text)) options = false;
			continue;
		}
		if (option[2].startsWith("#")) continue;
		prefix ??= option[1];
		if (option[1] !== prefix) continue;
		const id = option[2].match(labelPattern)?.[2];
		if (/^label\s*:/.test(option[2]) && !id) return;
		if (id) {
			if (label) return;
			label = {
				kind: "chunk",
				title: id,
				id,
				line: row.number,
				from: row.from,
				to: row.to,
				depth: 1,
			};
		}
	}
	return;
}
// A continuation of a quoted tag is never a landmark or a grantable
// prose line. A paragraph can still contain a complete inline tag and
// references following its closing bracket.
function inlineRow(row: SourceLine | undefined): boolean {
	return row?.kind === "text" || row?.kind === "attribute";
}
function blockBreak(row: SourceLine | undefined): boolean {
	if (row?.kind === "attribute") return !row.text.trim();
	return (
		row?.kind !== "text" ||
		!row.text.trim() ||
		heading.test(row.text) ||
		/^\s*(?:[-+*]\s|\d+[.)]\s|[>|<:]|\$\$|---)|^\s*\{\{</.test(row.text)
	);
}

/** Source positions are local to one LF-normalized buffer revision. */
export class Manuscript {
	readonly text: string;
	readonly lines: SourceLine[] = [];
	// Matched multiline HTML containers, by zero-based row index.
	readonly htmlBlocks = new Map<number, number>();
	readonly entries: Landmark[] = [];
	readonly headings: Landmark[] = [];
	constructor(text: string) {
		this.text = text;
		const rows = text.split("\n");
		let from = 0;
		for (const kind of rowKinds(rows, this.htmlBlocks)) {
			const line = rows[this.lines.length] ?? "";
			const to = from + line.length;
			this.lines.push({
				from,
				to,
				number: this.lines.length + 1,
				kind,
				text: line,
			});
			from = to + 1;
		}
		for (const [i, row] of this.lines.entries()) {
			if (row.kind === "open") {
				const label = chunkLabel(this.lines, i);
				if (label) this.entries.push(label);
				continue;
			}
			if (row.kind !== "text" && row.kind !== "boundary") continue;
			const { from, to, text: body, number: line } = row;
			const id = body.match(attribute)?.[1];
			const h = body.match(heading);
			if (h?.[1] && h[2]) {
				const title = h[2]
					.replace(attribute, "")
					.trimEnd()
					.replace(/\s#+$/, "")
					.trim();
				if (!title) continue;
				const item: Landmark = {
					kind: "heading",
					line,
					from,
					to,
					title,
					id,
					depth: h[1].length,
				};
				this.entries.push(item);
				this.headings.push(item);
			} else if (
				id &&
				/^ {0,3}(?:!\[.*\]\(.*\)|:\s+.+|\$\$.*\$\$)\s*\{#/u.test(body)
			) {
				this.entries.push({
					kind: "label",
					line,
					from,
					to,
					title: id,
					id,
					depth: 1,
				});
			}
		}
	}
	lineAt(pos: number): SourceLine | undefined {
		if (pos < 0 || pos > this.text.length) return;
		let lo = 0,
			hi = this.lines.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if ((this.lines[mid]?.to ?? 0) < pos) lo = mid + 1;
			else hi = mid;
		}
		return this.lines[lo];
	}
	block(pos: number): Span | undefined {
		const row = this.lineAt(pos);
		if (!row) return;
		let first = row.number - 1,
			last = first;
		if (row.kind === "open" || row.kind === "code" || row.kind === "close") {
			while (first > 0 && this.lines[first]?.kind !== "open") first--;
			while (last < this.lines.length && this.lines[last]?.kind !== "close")
				last++;
			if (
				this.lines[first]?.kind !== "open" ||
				this.lines[last]?.kind !== "close"
			)
				return;
		} else {
			if (blockBreak(row)) return;
			while (first > 0 && !blockBreak(this.lines[first - 1])) first--;
			while (last + 1 < this.lines.length && !blockBreak(this.lines[last + 1]))
				last++;
			// A blank line or table boundary may split a quoted attribute.
			// Neither side of the split is a complete paragraph.
			if (
				this.lines[first]?.kind === "attribute" ||
				this.lines[last + 1]?.kind === "attribute"
			)
				return;
		}
		const a = this.lines[first],
			b = this.lines[last];
		if (a && b) return { from: a.from, to: b.to };
		return;
	}
	references(span: Span): { reference: string; match?: Landmark }[] {
		const keys = new Set<string>();
		const first = this.lineAt(span.from),
			last = this.lineAt(span.to);
		if (!first || !last || !inlineRow(first)) return [];
		// A wrapped HTML attribute or link title may begin before the
		// selection. Scan its original paragraph but emit only whole IDs
		// inside the reviewed span. Stop at headings, blanks and fences.
		let start = first.from;
		for (let i = first.number - 2; i >= 0; i--) {
			const prev = this.lines[i];
			if (
				!prev ||
				!inlineRow(prev) ||
				!prev.text.trim() ||
				(prev.kind === "text" && heading.test(prev.text))
			)
				break;
			start = prev.from;
		}
		for (const ref of inlineReferences(this.text, start, last.to)) {
			const from = start + ref.from;
			if (
				from < span.from ||
				start + ref.to > span.to ||
				!inlineRow(this.lineAt(from))
			)
				continue;
			keys.add(ref.id);
			if (keys.size === 8) break;
		}
		return Array.from(keys, (key) => {
			const matches = this.entries.filter((item) => item.id === key);
			return {
				reference: `@${key}`,
				match: matches.length === 1 ? matches[0] : undefined,
			};
		});
	}
}
