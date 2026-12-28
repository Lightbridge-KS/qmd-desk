/** The editor counts UTF-16 units in LF text. Disk snapshots include the BOM and every original separator. */
export type Layout = { bom: boolean; breaks: string[] };
export type Span = { from: number; to: number };
export type ByteChange = {
	startLine: number;
	endLine: number;
	addedBreaks: number;
};

export function splitSource(source: string): { text: string; layout: Layout } {
	const bom = source.startsWith("\uFEFF");
	const body = bom ? source.slice(1) : source;
	return {
		text: body.replace(/\r\n?/g, "\n"),
		layout: { bom, breaks: body.match(/\r\n?|\n/g) ?? [] },
	};
}
export function serialize(text: string, layout: Layout): string {
	let i = 0;
	const body = text.replaceAll("\n", (_, offset: number) => {
		const eol = layout.breaks[i++];
		if (eol === undefined) throw Error("Missing line ending");
		// Deleting a line's last character can put a lone CR beside an LF.
		// Encode two breaks, leaving the original layout intact for undo.
		if (eol === "\r" && text[offset + 1] === "\n" && layout.breaks[i] === "\n")
			return "\r\n";
		return eol;
	});
	if (i !== layout.breaks.length || !body.isWellFormed())
		throw Error("Invalid source layout");
	return (layout.bom ? "\uFEFF" : "") + body;
}
export function mapLayout(prev: Layout, edits: ByteChange[]): Layout {
	const next: string[] = [];
	let copied = 0;
	for (const { startLine, endLine, addedBreaks } of edits) {
		for (; copied < startLine; copied++) next.push(prev.breaks[copied] ?? "\n");
		const separator =
			prev.breaks[startLine] ?? prev.breaks[startLine - 1] ?? "\n";
		for (let j = 0; j < addedBreaks; j++) next.push(separator);
		copied = endLine;
	}
	return { bom: prev.bom, breaks: next.concat(prev.breaks.slice(copied)) };
}

export interface SourceBuffer {
	source(): string;
	text(): string;
	selection(): Span | undefined;
	cursor(): number;
	composing(): boolean;
	load(source: string): void;
	protect(readOnly: boolean): void;
	canReplace?(span: Span, replacement: string): boolean;
	replace(span: Span, replacement: string): void;
	reveal(span: Span): void;
}
