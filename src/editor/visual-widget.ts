import { pythonLanguage } from "@codemirror/lang-python";
import { StreamLanguage } from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { type EditorView, WidgetType } from "@codemirror/view";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { render } from "katex";
import { ChevronDown, ChevronRight, CodeXml, createElement } from "lucide";
import type { Span } from "../core/source.ts";
import { make } from "./controls.ts";
import type { Part } from "./visual-model.ts";

const rParser = StreamLanguage.define(r).parser;
export type VisualActions = {
	open: (at?: Span) => void;
	cell: (range: Span) => void;
};

function action(
	label: string,
	run: () => void,
	className: string,
): HTMLButtonElement {
	const button = make("button", label, className);
	button.type = "button";
	button.onmousedown = (e) => e.preventDefault();
	button.onclick = run;
	return button;
}
function scrollable(el: HTMLElement): void {
	el.dataset.ownScroll = "";
	el.tabIndex = 0;
}

export class SourceWidget extends WidgetType {
	private readonly part: Part;
	private readonly raw: string;
	private readonly actions: VisualActions;
	private readonly readOnly: boolean;
	constructor(
		part: Part,
		raw: string,
		actions: VisualActions,
		readOnly: boolean,
	) {
		super();
		this.readOnly = readOnly;
		this.part = part;
		this.raw = raw;
		this.actions = actions;
	}
	eq(other: SourceWidget): boolean {
		return (
			this.part.kind === other.part.kind &&
			this.part.from === other.part.from &&
			this.raw === other.raw &&
			this.readOnly === other.readOnly
		);
	}
	toDOM(view: EditorView): HTMLElement {
		const { part, raw, actions } = this;
		const open = () => actions.open({ from: part.from, to: part.to });
		switch (part.kind) {
			case "prefix":
				return make(
					"span",
					/^\s*\d/.test(raw) ? raw.trim() : "•",
					"list-symbol",
				);
			case "citation": {
				const button = action(raw, open, "v-cite");
				button.title = "Edit reference in Source";
				return button;
			}
			case "math":
			case "equation": {
				const display = part.kind === "equation";
				const width = display ? 2 : 1;
				const formula = raw.trim().slice(width, -width).trim();
				const button = action("", open, display ? "v-equation" : "v-math");
				button.title = "Edit equation in Source";
				button.setAttribute(
					"aria-label",
					`Edit equation in Source · ${formula}`,
				);
				try {
					if (formula.length > 4096) throw Error("Use Source");
					render(formula, button, {
						output: "mathml",
						trust: false,
						strict: "error",
						throwOnError: true,
						displayMode: display,
						maxExpand: 80,
						maxSize: 12,
					});
				} catch {
					button.textContent = raw;
					button.classList.add("unparsed");
				}
				button.dataset.ownScroll = "";
				return button;
			}
			case "table": {
				const box = make("div", "", "v-grid");
				scrollable(box);
				const table = make("table");
				const head = table.createTHead();
				const body = table.createTBody();
				for (const [index, cells] of (part.cells ?? []).entries()) {
					const row = (index === 0 ? head : body).insertRow();
					for (const [col, cell] of cells.entries()) {
						const td = make(index === 0 ? "th" : "td");
						if (index === 0) td.setAttribute("scope", "col");
						td.style.textAlign = cell.align;
						const value = raw.slice(cell.from - part.from, cell.to - part.from);
						const button = action(value, () => actions.cell(cell), "v-cell");
						if (index > 0 && col === 0 && /^\p{L}$/u.test(value))
							button.classList.add("symbol");
						button.disabled = this.readOnly;
						button.title = this.readOnly
							? "Read-only table cell"
							: "Edit table cell";
						button.setAttribute(
							"aria-label",
							`Row ${index + 1}, column ${col + 1} · ${value}`,
						);
						td.append(button);
						row.append(td);
					}
				}
				box.append(table);
				return box;
			}
			case "chunk":
				return this.chunk(view);
			default: {
				const box = make("div", "", "v-source");
				const pre = make("pre", raw);
				scrollable(pre);
				box.append(action("Edit in Source", open, "source-action"), pre);
				return box;
			}
		}
	}
	private chunk(view: EditorView): HTMLElement {
		const { raw, part, actions } = this;
		const start = raw.indexOf("\n"),
			stop = raw.lastIndexOf("\n");
		const marker = raw.slice(0, start);
		const engine = /\{r\b/i.test(marker) ? "R" : "Python";
		const box = make("div", "", "v-chunk");
		const bar = make("div", "", "chunk-controls");
		const pre = make("pre");
		scrollable(pre);
		const fold = action(
			"",
			() => {
				pre.hidden = !pre.hidden;
				updateLabel();
				view.requestMeasure();
			},
			"chunk-fold",
		);
		function updateLabel() {
			const label = `${pre.hidden ? "Expand" : "Fold"} ${engine} chunk`;
			fold.title = label;
			fold.setAttribute("aria-label", label);
			fold.setAttribute("aria-expanded", String(!pre.hidden));
			fold.replaceChildren(
				createElement(pre.hidden ? ChevronRight : ChevronDown),
			);
		}
		updateLabel();
		const source = action(
			"",
			() => actions.open({ from: part.from, to: part.from }),
			"chunk-edit",
		);
		source.title = "Edit chunk in Source";
		source.setAttribute("aria-label", source.title);
		source.append(createElement(CodeXml));
		bar.append(fold, make("code", marker), make("span", "", "spacer"), source);
		const code = raw.slice(start + 1, stop);
		const parser = engine === "R" ? rParser : pythonLanguage.parser;
		const put = (value: string, css: string) =>
			pre.append(
				css ? make("span", value, css) : document.createTextNode(value),
			);
		highlightCode(code, parser.parse(code), classHighlighter, put, () =>
			pre.append("\n"),
		);
		pre.append(make("span", raw.slice(stop), "chunk-end"));
		box.append(bar, pre);
		return box;
	}
}
