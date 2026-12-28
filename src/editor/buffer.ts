import {
	defaultKeymap,
	history,
	historyKeymap,
	invertedEffects,
	isolateHistory,
	redo,
	redoDepth,
	undo,
	undoDepth,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { pythonLanguage } from "@codemirror/lang-python";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import {
	foldedRanges,
	foldGutter,
	foldKeymap,
	foldService,
	HighlightStyle,
	StreamLanguage,
	syntaxHighlighting,
	syntaxTree,
	unfoldAll,
	unfoldEffect,
} from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import {
	Compartment,
	EditorState,
	StateEffect,
	StateField,
	Transaction,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	highlightActiveLineGutter,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import {
	type ByteChange,
	type Layout,
	mapLayout,
	type SourceBuffer,
	type Span,
	serialize,
	splitSource,
} from "../core/source.ts";

import { modelIn, visualEditing } from "./visual.ts";
import type { VisualActions } from "./visual-widget.ts";

const languageR = StreamLanguage.define(r);
const syntax = yamlFrontmatter({
	content: markdown({
		base: markdownLanguage,
		codeLanguages: (fence) => {
			const lang = fence.match(/^\{?([a-zA-Z]+)/)?.[1]?.toLowerCase();
			return lang === "r"
				? languageR
				: lang === "python"
					? pythonLanguage
					: null;
		},
	}),
});
const colors = HighlightStyle.define([
	{
		tag: [t.keyword, t.bool, t.operator, t.link, t.url, t.modifier],
		color: "var(--violet)",
	},
	{
		tag: [
			t.attributeName,
			t.propertyName,
			t.labelName,
			t.function(t.variableName),
		],
		color: "var(--blue)",
	},
	{ tag: [t.number, t.string, t.literal], color: "var(--jade)" },
	{
		tag: [t.comment, t.meta, t.punctuation, t.processingInstruction],
		color: "var(--muted)",
	},
	{ tag: t.heading, class: "heading" },
	{ tag: t.strong, fontWeight: "bold" },
	{ tag: t.emphasis, fontStyle: "italic" },
	{ tag: t.monospace, class: "mono" },
]);

// Markdown supplies the fence and heading folds. The outer front matter
// boundary needs its own range so it can be collapsed as one unit.
const frontMatter = foldService.of((state, from, to) => {
	if (from !== 0) return null;
	const node = syntaxTree(state).topNode.firstChild;
	if (node?.name !== "Frontmatter" || node.lastChild?.name !== "DashLine")
		return null;
	const end = state.doc.lineAt(node.lastChild.from).to;
	return end > to ? { from: to, to: end } : null;
});

const locate = StateEffect.define<Span>();
const marker = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(set, tr) {
		if (tr.docChanged || tr.selection) return Decoration.none;
		for (const effect of tr.effects)
			if (effect.is(locate)) {
				const { from, to } = effect.value;
				return Decoration.set([
					from === to
						? Decoration.line({ class: "target-line" }).range(
								tr.state.doc.lineAt(from).from,
							)
						: Decoration.mark({ class: "target-text" }).range(from, to),
				]);
			}
		return set;
	},
	provide: (field) => EditorView.decorations.from(field),
});

const restore = StateEffect.define<Layout>();
function separators(initial: Layout) {
	const field = StateField.define<Layout>({
		create: () => initial,
		update(layout, tr) {
			const old = tr.effects.filter((e) => e.is(restore)).at(-1);
			if (old) return old.value;
			if (!tr.docChanged) return layout;
			const changes: ByteChange[] = [];
			tr.changes.iterChanges((from, to, _c, _d, insert) => {
				const startLine = tr.startState.doc.lineAt(from).number - 1;
				const endLine = tr.startState.doc.lineAt(to).number - 1;
				if (startLine !== endLine || insert.lines > 1)
					changes.push({ startLine, endLine, addedBreaks: insert.lines - 1 });
			});
			return changes.length ? mapLayout(layout, changes) : layout;
		},
		provide: (state) =>
			invertedEffects.of((tr) =>
				tr.docChanged && tr.startState.field(state) !== tr.state.field(state)
					? [restore.of(tr.startState.field(state))]
					: [],
			),
	});
	return field;
}

export class CodeMirrorBuffer implements SourceBuffer {
	readonly view: EditorView;
	visual = false;
	private readonly permission = new Compartment();
	private readonly display = new Compartment();
	private layout = separators({ bom: false, breaks: [] });
	private readonly notify: (changed: boolean) => void;
	private readonly save: () => void;
	private readonly composed: () => void;
	private readonly actions: VisualActions;
	private readonly blocked: () => void;
	private sourceCaret?: number;

	constructor(
		parent: HTMLElement,
		actions: {
			notify: (changed: boolean) => void;
			save: () => void;
			composed: () => void;
			visual: VisualActions;
			blocked: () => void;
		},
	) {
		this.actions = actions.visual;
		this.blocked = actions.blocked;
		this.notify = actions.notify;
		this.save = actions.save;
		this.composed = actions.composed;
		this.view = new EditorView({ parent });
	}
	load(source: string): void {
		this.sourceCaret = undefined;
		const { text, layout } = splitSource(source);
		this.layout = separators(layout);
		const state = EditorState.create({
			doc: text,
			extensions: [
				this.layout,
				history(),
				drawSelection(),
				marker,
				syntax,
				syntaxHighlighting(colors),
				EditorView.lineWrapping,
				this.permission.of(this.access(true)),
				this.display.of(this.gutter()),
				EditorView.contentAttributes.of({
					spellcheck: "false",
				}),
				keymap.of([
					{
						key: "Mod-s",
						preventDefault: true,
						run: () => {
							this.save();
							return true;
						},
					},
					...defaultKeymap,
					...historyKeymap,
				]),
				EditorView.domEventHandlers({
					focus: (_event, view) => {
						// On keyboard return from a modal, Chromium can reset its native
						// selection to offset zero while the editor retains the passage.
						// Correct just that mismatch before the next selectionchange.
						const native = view.contentDOM.ownerDocument.getSelection();
						const range = view.state.selection.main;
						if (
							!view.composing &&
							native?.isCollapsed &&
							native.anchorNode &&
							view.contentDOM.contains(native.anchorNode) &&
							range.to > 0 &&
							view.posAtDOM(native.anchorNode, native.anchorOffset) === 0
						) {
							const anchor = view.domAtPos(range.anchor);
							const head = view.domAtPos(range.head);
							native.setBaseAndExtent(
								anchor.node,
								anchor.offset,
								head.node,
								head.offset,
							);
						}
					},
					compositionend: () => {
						queueMicrotask(this.composed);
					},
				}),
				EditorView.updateListener.of((update) => {
					if (
						update.docChanged ||
						!update.startState.selection.eq(update.state.selection)
					) {
						this.sourceCaret = undefined;
						this.notify(update.docChanged);
					}
				}),
			],
		});
		this.view.setState(state);
	}
	source(): string {
		return serialize(this.text(), this.view.state.field(this.layout));
	}
	text(): string {
		return this.view.state.doc.toString();
	}
	composing(): boolean {
		return this.view.composing || this.view.compositionStarted;
	}
	cursor(): number {
		return this.view.state.selection.main.head;
	}
	selection(): Span | undefined {
		const { from, to } = this.view.state.selection.main;
		return from === to ? undefined : { from, to };
	}
	protect(readOnly: boolean): void {
		if (this.view.state.readOnly !== readOnly)
			this.view.dispatch({
				effects: this.permission.reconfigure(this.access(readOnly)),
			});
	}
	keepVisibleCaret(): void {
		this.sourceCaret = undefined;
	}
	toggle(visual: boolean, keepCaret: boolean): void {
		if (this.composing() || this.visual === visual) return;
		const anchor = this.view.scrollSnapshot();
		if (visual) unfoldAll(this.view);
		this.visual = visual;
		const restoreCaret = !visual && !keepCaret ? this.sourceCaret : undefined;
		this.sourceCaret = undefined;
		this.view.dispatch({
			effects: [this.display.reconfigure(this.gutter()), anchor],
			selection:
				restoreCaret === undefined ? undefined : { anchor: restoreCaret },
			annotations: Transaction.addToHistory.of(false),
		});
		if (visual && !keepCaret && !this.selection()) {
			const raw = this.cursor();
			const pos = modelIn(this.view)?.caret(raw);
			if (pos !== undefined && pos !== raw) {
				this.view.dispatch({
					selection: { anchor: pos },
					annotations: Transaction.addToHistory.of(false),
				});
				// Returning from an inspection restores the precise source offset.
				// Moving, editing or sharing a new target cancels the return.
				this.sourceCaret = raw;
			}
		}
	}
	canReplace(span: Span, replacement: string): boolean {
		return (
			modelIn(this.view)?.allows({
				from: span.from,
				to: span.to,
				insert: replacement,
			}) ?? true
		);
	}
	select(span: Span): void {
		unfoldAll(this.view);
		this.view.dispatch({
			selection: { anchor: span.from, head: span.to },
			effects: EditorView.scrollIntoView(span.from, { y: "center" }),
		});
		this.view.focus();
	}
	replace(span: Span, replacement: string): void {
		if (this.view.state.readOnly || this.composing())
			throw Error("Editor busy");
		this.view.dispatch({
			changes: { from: span.from, to: span.to, insert: replacement },
			selection: { anchor: span.from + replacement.length },
			scrollIntoView: true,
			annotations: [
				isolateHistory.of("full"),
				Transaction.userEvent.of("input.qmdProposal"),
			],
		});
		this.view.focus();
	}
	reveal(span: Span): void {
		const effects: StateEffect<unknown>[] = [];
		if (
			modelIn(this.view)?.parts.some(
				(p) =>
					p.from < span.to &&
					span.from < p.to &&
					["yaml", "chunk", "equation", "source", "table"].includes(p.kind),
			)
		)
			this.actions.open();
		if (!this.visual) {
			foldedRanges(this.view.state).between(span.from, span.to, (from, to) => {
				if (from < span.to && to > span.from)
					effects.push(unfoldEffect.of({ from, to }));
			});
		}
		effects.push(
			locate.of(span),
			EditorView.scrollIntoView(span.from, { y: "center" }),
		);
		this.view.dispatch({
			effects,
			annotations: Transaction.addToHistory.of(false),
		});
	}
	go(line: number): void {
		if (!this.visual) unfoldAll(this.view);
		const start = this.view.state.doc.line(line).from;
		const pos = modelIn(this.view)?.caret(start) ?? start;
		this.view.dispatch({
			selection: { anchor: pos },
			effects: EditorView.scrollIntoView(pos, { y: "center" }),
		});
		this.view.focus();
	}
	history(forward: boolean): void {
		if (!this.view.state.readOnly && !this.composing())
			(forward ? redo : undo)(this.view);
		this.view.focus();
	}
	depth(forward: boolean): number {
		return (forward ? redoDepth : undoDepth)(this.view.state);
	}
	position(): string {
		const at = this.view.state.selection.main.head;
		const line = this.view.state.doc.lineAt(at);
		return `Ln ${line.number}  Col ${at - line.from + 1}`;
	}
	private access(readOnly: boolean) {
		return [
			EditorState.readOnly.of(readOnly),
			EditorView.editable.of(!readOnly),
			EditorView.contentAttributes.of({
				tabindex: "0",
				"aria-readonly": String(readOnly),
			}),
		];
	}
	private gutter() {
		return this.visual
			? visualEditing(this.actions, this.blocked)
			: [
					EditorView.contentAttributes.of({ "aria-label": "Quarto source" }),
					lineNumbers(),
					highlightActiveLineGutter(),
					frontMatter,
					foldGutter(),
					keymap.of(foldKeymap),
				];
	}
}
