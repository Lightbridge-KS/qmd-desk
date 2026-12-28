import { isolateHistory } from "@codemirror/commands";
import {
	Annotation,
	EditorState,
	type Extension,
	Facet,
	Prec,
	type Range,
	StateField,
	Transaction,
} from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import type { Span } from "../core/source.ts";
import {
	type Command,
	type Edit,
	type Format,
	VisualModel,
} from "./visual-model.ts";
import { SourceWidget, type VisualActions } from "./visual-widget.ts";

const controls = Facet.define<VisualActions>();
const permission = Annotation.define<Command>();

function project(state: EditorState) {
	const model = new VisualModel(state.doc.toString());
	const actions = state.facet(controls)[0];
	if (!actions) throw Error("Visual actions missing");
	const display: Range<Decoration>[] = [];
	const atomic: Range<Decoration>[] = [];
	const keep: Range<Decoration>[] = [];
	for (const style of model.styles) {
		if (
			style.kind === "heading" ||
			style.kind === "list" ||
			style.kind === "blank"
		) {
			display.push(
				Decoration.line({
					class:
						style.kind === "heading" ? `v-h${style.level}` : `v-${style.kind}`,
				}).range(style.from),
			);
		} else
			display.push(
				Decoration.mark({ class: `v-${style.kind}` }).range(
					style.from,
					style.to,
				),
			);
	}
	for (const p of model.parts) {
		const raw = state.sliceDoc(p.from, p.to);
		const block = ["table", "chunk", "equation", "source", "yaml"].includes(
			p.kind,
		);
		const show =
			block ||
			p.kind === "math" ||
			p.kind === "citation" ||
			(p.kind === "prefix" && !raw.includes("#"));
		const widget =
			show && p.kind !== "yaml"
				? new SourceWidget(p, raw, actions, state.readOnly)
				: undefined;
		const span = Decoration.replace({ widget, block, inclusive: block }).range(
			p.from,
			p.to,
		);
		// CodeMirror inserts zero-width widget buffers that allow a line
		// break before punctuation. Keep short tokens with their punctuation.
		if ((p.kind === "citation" || p.kind === "math") && raw.length < 35) {
			const suffix = state
				.sliceDoc(p.to, Math.min(p.to + 4, state.doc.length))
				.match(/^[.,;:!?)]+/)?.[0];
			if (suffix)
				keep.push(
					Decoration.mark({ class: "v-keep", inclusiveStart: true }).range(
						p.from,
						p.to + suffix.length,
					),
				);
		}
		display.push(span);
		if (p.from !== p.to) atomic.push(span);
	}
	return {
		model,
		display: Decoration.set(display, true),
		atomic: Decoration.set(atomic, true),
		keep: Decoration.set(keep, true),
	};
}
const field = StateField.define({
	create: project,
	update(old, tr) {
		return tr.docChanged || tr.startState.readOnly !== tr.state.readOnly
			? project(tr.state)
			: old;
	},
	provide: (f) => [
		EditorView.decorations.from(f, (v) => v.display),
		EditorView.outerDecorations.from(f, (v) => v.keep),
		EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
	],
});

function lineEdge(view: EditorView, end: boolean, extend: boolean): boolean {
	const selection = view.state.selection.main;
	const line = view.state.doc.lineAt(selection.head);
	const edge = end ? line.to : line.from;
	const head = modelIn(view)?.caret(edge);
	if (
		head === undefined ||
		head === edge ||
		view.composing ||
		view.compositionStarted
	)
		return false;
	view.dispatch({
		selection: { anchor: extend ? selection.anchor : head, head },
		scrollIntoView: true,
		userEvent: "select",
	});
	return true;
}

export function visualEditing(
	actions: VisualActions,
	blocked: () => void,
): Extension {
	return [
		controls.of(actions),
		EditorView.contentAttributes.of({ "aria-label": "Quarto visual editor" }),
		Prec.high(
			keymap.of(
				["Home", "End", "Mod-ArrowLeft", "Mod-ArrowRight"].map((key) => {
					const end = key === "End" || key === "Mod-ArrowRight";
					return {
						key,
						run: (view) => lineEdge(view, end, false),
						shift: (view) => lineEdge(view, end, true),
					};
				}),
			),
		),
		EditorView.editorAttributes.of({ class: "visual" }),
		field,
		EditorState.transactionFilter.of((tr) => {
			if (!tr.docChanged) return tr;
			let change: Edit | undefined;
			let n = 0;
			tr.changes.iterChanges((from, to, _a, _b, insert) => {
				n++;
				change = { from, to, insert: insert.toString() };
			});
			const edit: Edit | undefined = change;
			const allowed = tr.annotation(permission);
			const model = tr.startState.field(field).model;
			if (
				!tr.startState.readOnly &&
				n === 1 &&
				edit &&
				(allowed
					? allowed.from === edit.from &&
						allowed.to === edit.to &&
						allowed.insert === edit.insert
					: model.allows(edit))
			)
				return tr;
			queueMicrotask(blocked);
			return [];
		}),
	];
}

export function modelIn(view: EditorView): VisualModel | undefined {
	return view.state.field(field, false)?.model;
}

function apply(view: EditorView, cmd: Command | undefined): boolean {
	if (!cmd || view.state.readOnly || view.composing || view.compositionStarted)
		return false;
	const { from, to, insert, selection } = cmd;
	view.dispatch({
		changes: { from, to, insert },
		selection: { anchor: selection.from, head: selection.to },
		annotations: [
			isolateHistory.of("full"),
			Transaction.userEvent.of("input.format"),
			permission.of(cmd),
		],
	});
	view.focus();
	return true;
}
export function applyStyle(view: EditorView, style: Format): boolean {
	return apply(view, modelIn(view)?.format(style, view.state.selection.main));
}
export function applyCell(
	view: EditorView,
	cell: Span,
	value: string,
): boolean {
	return apply(view, modelIn(view)?.cell(cell, value));
}
