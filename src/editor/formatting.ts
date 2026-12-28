import type { Span } from "../core/source.ts";
import type { CodeMirrorBuffer } from "./buffer.ts";
import {
	button,
	choice,
	close,
	el,
	handle,
	make,
	note,
	show,
} from "./controls.ts";
import type { Toolbar } from "./toolbar.ts";
import { applyCell, applyStyle } from "./visual.ts";
import { type Format, plainCell } from "./visual-model.ts";

const inline = [
	["Bold", "bold"],
	["Italic", "italic"],
	["Inline code", "inline"],
] as const;

export class Formatting {
	private readonly buffer: CodeMirrorBuffer;
	private readonly toolbar: Toolbar;
	constructor(buffer: CodeMirrorBuffer, toolbar: Toolbar) {
		this.buffer = buffer;
		this.toolbar = toolbar;
		handle(button("formatting"), () => this.menu("formatting"));
		for (const [, kind] of inline) handle(button(kind), () => this.apply(kind));
	}
	overflow(): HTMLElement[] {
		return this.buffer.visual && !el("formatting").offsetWidth
			? [choice("Text formatting", () => this.menu("more"))]
			: [];
	}
	cell(range: Span): void {
		const { view } = this.buffer;
		if (view.state.readOnly || this.buffer.composing()) return;
		const doc = view.state.doc;
		const value = doc.sliceString(range.from, range.to);
		const input = make("input", "", "cell-input");
		input.setAttribute("aria-label", "Cell text");
		input.value = value;
		const body = make("form");
		const actions = make("div", "", "row actions");
		const apply = make("button", "Apply", "solid");
		apply.type = "submit";
		const cancel = choice("Cancel", () => view.focus(), "bordered");
		cancel.type = "button";
		actions.append(cancel, apply);
		body.append(
			input,
			make("p", "Use plain text. Change the table structure in Source."),
			actions,
		);
		const changed = () => {
			const valid = plainCell(input.value.trim());
			input.setCustomValidity(
				valid ? "" : "Use a nonempty value without markup, pipes or escapes.",
			);
			input.setAttribute("aria-invalid", String(!valid));
		};
		input.oninput = changed;
		let composing = false;
		input.addEventListener("compositionstart", () => {
			composing = true;
		});
		input.addEventListener("compositionend", () => {
			composing = false;
			changed();
		});
		body.onsubmit = (event) => {
			event.preventDefault();
			if (composing) return;
			changed();
			if (!body.reportValidity()) return;
			const next = input.value.trim();
			close();
			if (
				this.buffer.visual &&
				view.state.doc === doc &&
				!view.state.readOnly &&
				(next === value || applyCell(view, range, next))
			) {
				view.focus();
				return;
			}
			note("The table is unavailable or changed. Choose the cell again.");
		};
		show("Edit table cell", body);
		input.focus();
		input.select();
	}
	private menu(anchor: string) {
		const option = (label: string, style: Format) => {
			const item = choice(label, () => this.apply(style));
			item.disabled = this.buffer.view.state.readOnly;
			return item;
		};
		this.toolbar.menu(
			anchor,
			"Text formatting",
			option("Paragraph", 0),
			option("Heading 1", 1),
			option("Heading 2", 2),
			option("Heading 3", 3),
			make("hr"),
			...inline.map(([label, style]) => option(label, style)),
		);
	}
	private apply(style: Format) {
		if (!this.buffer.visual || !applyStyle(this.buffer.view, style)) {
			note(
				typeof style === "number"
					? "Choose a paragraph or heading. Edit named headings in Source to remove their IDs."
					: "Select plain words on one line. Use Source for nested formatting.",
			);
			this.buffer.view.focus();
		}
	}
}
