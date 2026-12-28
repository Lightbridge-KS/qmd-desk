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
	foldGutter,
	foldKeymap,
	foldService,
	HighlightStyle,
	StreamLanguage,
	syntaxHighlighting,
	syntaxTree,
	unfoldAll,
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

	constructor(
		parent: HTMLElement,
		actions: {
			notify: (changed: boolean) => void;
			save: () => void;
			composed: () => void;
		},
	) {
		this.notify = actions.notify;
		this.save = actions.save;
		this.composed = actions.composed;
		this.view = new EditorView({ parent });
	}
	load(source: string): void {
		const { text, layout } = splitSource(source);
		this.layout = separators(layout);
		const state = EditorState.create({
			doc: text,
			extensions: [
				this.layout,
				history(),
				drawSelection(),
				syntax,
				syntaxHighlighting(colors),
				EditorView.lineWrapping,
				this.permission.of(this.access(true)),
				this.display.of(this.gutter()),
				EditorView.contentAttributes.of({
					"aria-label": "Quarto source",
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
					compositionend: () => {
						queueMicrotask(this.composed);
					},
				}),
				EditorView.updateListener.of((update) => {
					if (
						update.docChanged ||
						!update.startState.selection.eq(update.state.selection)
					)
						this.notify(update.docChanged);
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
	toggle(visual: boolean): void {
		if (this.composing() || this.visual === visual) return;
		const anchor = this.view.scrollSnapshot();
		this.visual = visual;
		this.view.dispatch({
			effects: [this.display.reconfigure(this.gutter()), anchor],
		});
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
		this.view.dispatch({
			effects: EditorView.scrollIntoView(span.from, { y: "center" }),
		});
		const dom = this.view.dom;
		dom.classList.remove("reveal");
		requestAnimationFrame(() => dom.classList.add("reveal"));
	}
	go(line: number): void {
		if (!this.visual) unfoldAll(this.view);
		const pos = this.view.state.doc.line(line).from;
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
			? [EditorView.editorAttributes.of({ class: "visual" })]
			: [
					lineNumbers(),
					highlightActiveLineGutter(),
					frontMatter,
					foldGutter(),
					keymap.of(foldKeymap),
				];
	}
}
