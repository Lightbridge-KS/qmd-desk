import {
	DocumentSession,
	type SaveOutcome,
	type Snapshot,
} from "../core/session.ts";
import { CodeMirrorBuffer } from "./buffer.ts";
import {
	button,
	choice,
	close,
	confirmAction,
	copyText,
	el,
	handle,
	make,
	note,
	show,
	text,
} from "./controls.ts";
import type { DesktopAdapter } from "./desktop.ts";
import { OutputControls } from "./output.ts";
import type { DraftRecovery } from "./recovery.ts";
import { Toolbar } from "./toolbar.ts";
import { registerTools } from "./tools.ts";

declare const QMD_VERSION: string;
const saves: Record<SaveOutcome, string> = {
	SAVED: "",
	CLEAN: "",
	NEW_EDITS: "Earlier changes saved. New typing is still in this draft.",
	READ_ONLY: "Desktop has not granted a version-checked save.",
	CONFLICT: "The disk version changed. Check both copies before saving.",
	TOO_LARGE:
		"The host declined this file size. Use Export draft to keep a copy.",
	UNKNOWN:
		"The save reply was lost. Check the current disk version before continuing.",
	BUSY: "Finish composing text before saving.",
	CLOSED: "",
};

export class Shell {
	readonly session: DocumentSession;
	private readonly host: DesktopAdapter;
	private readonly buffer: CodeMirrorBuffer;
	private readonly toolbar: Toolbar;
	private readonly output: OutputControls;
	private readonly recovery: DraftRecovery;
	private readonly unregister?: () => void;
	private headings: { title: string; line: number; depth: number }[] = [];
	private indexed = 0;
	private lastProposal?: string;

	constructor(host: DesktopAdapter, base: Snapshot, recovery: DraftRecovery) {
		this.host = host;
		this.recovery = recovery;
		const buffer = new CodeMirrorBuffer(el("editor"), {
			notify: (edit) =>
				edit ? this.session.onEdit() : this.session.onSelect(),
			save: () => void this.save(),
			composed: () => void this.session.onCompositionEnd(),
		});
		this.buffer = buffer;
		this.session = new DocumentSession(
			buffer,
			host,
			base,
			() => this.update(),
			recovery.initial,
		);
		this.toolbar = new Toolbar(buffer);
		this.output = new OutputControls(this.session, host, this.toolbar);
		this.unregister = registerTools(this.session, () => this.update());
		text("name", host.file?.name ?? "Quarto");
		handle(button("save"), () => this.save());
		handle(button("source"), () => this.mode(false));
		handle(button("visual"), () => this.mode(true));
		handle(button("shared"), () => this.ask());
		handle(button("section"), () => this.toolbar.toggleOutline());
		handle(button("more"), () => this.menu());
		handle(button("ask"), () => this.ask());
		handle(button("outline"), () => this.toolbar.toggleOutline());
		handle(button("recover"), () => this.export());
		handle(button("retry"), () => this.session.checkDisk());
		handle(button("compare"), () => this.compare());
		handle(button("close"), close);
		handle(button("dismiss"), () => note(""));
		handle(button("reject"), () => this.session.onSelect());
		handle(button("accept"), () => {
			if (!this.lastProposal || !this.session.editable || this.session.blocked)
				return;
			const answer = this.session.review.accept(this.lastProposal);
			if (answer !== "ACCEPTED")
				note("The selection changed or is busy. No edit was applied.");
			this.update();
		});
		el("welcome").hidden = true;
		el("panel").hidden = false;
		if (!this.session.editable && !this.session.blocked)
			note(
				"Read only. Desktop did not provide write access and a file version.",
			);
		else if (!host.subscribed)
			note(
				"Live file notifications are unavailable. Saves still check the disk version.",
			);
		this.update();
	}

	update(): void {
		const { session: s, buffer: b } = this;
		if (s.closed) return;
		const source = b.source();
		const dirty = source !== s.base.source;
		text(
			"status",
			s.blocked
				? "Check file"
				: s.saving
					? "Saving…"
					: !s.editable
						? "Read only"
						: dirty
							? "Unsaved"
							: "Saved",
		);
		el("status").dataset.dirty = String(dirty);
		this.recovery.update(s.base.source, source);
		el("shared").hidden = !s.review.grant;
		el("dot").hidden = !dirty;
		button("save").disabled = !s.editable || !dirty || s.blocked || s.saving;
		text("position", b.position());
		el("conflict").hidden = !s.blocked;
		button("compare").hidden = s.unavailable || !s.external;
		text(
			"warning",
			s.unavailable
				? "Cannot read this file. Draft retained."
				: "The file changed outside this tab.",
		);
		button("ask").disabled = s.blocked;
		this.toolbar.update();
		const proposal = s.review.proposal;
		const line = b.view.state.doc.lineAt(
			b.view.state.selection.main.head,
		).number;
		this.lastProposal = proposal?.id;
		el("review").hidden = !proposal;
		if (proposal) {
			text("proposalLocation", `Suggested edit · Line ${line}`);
			text("before", proposal.before);
			text("after", proposal.replacement);
			text("reason", proposal.reason);
			text(
				"values",
				JSON.stringify(proposal.beforeValues) ===
					JSON.stringify(proposal.afterValues)
					? ""
					: `Values changed · ${proposal.beforeValues.join(", ") || "none"} → ${proposal.afterValues.join(", ") || "none"}`,
			);
		} else
			for (const field of ["before", "after", "reason", "values"])
				text(field, "");
		if (s.revision !== this.indexed) this.index();
		text("section", this.headings.findLast((h) => h.line <= line)?.title ?? "");
		this.output.update();
	}

	async dispose(): Promise<void> {
		if (this.session.closed) return;
		this.session.close();
		this.toolbar.dispose();
		this.unregister?.();
		await Promise.all([this.output.stop(), this.recovery.flush()]);
		this.buffer.view.destroy();
	}
	disconnected(): void {
		this.session.unavailable = true;
		this.session.review.revoke();
		this.update();
		note("Connection lost. Export your draft while this tab is open.");
	}

	private async save(): Promise<void> {
		note(saves[await this.session.save()]);
	}
	private mode(visual: boolean): void {
		if (this.buffer.composing()) {
			note(saves.BUSY);
			return;
		}
		this.toolbar.reset();
		this.buffer.toggle(visual);
		button("visual").setAttribute("aria-pressed", String(visual));
		button("source").setAttribute("aria-pressed", String(!visual));
		this.buffer.view.focus();
	}
	private index(): void {
		const doc = this.buffer.view.state.doc;
		this.headings = [];
		let fence = "";
		for (let i = 1; i <= doc.lines; i++) {
			const line = doc.line(i).text;
			const delimiter = line.match(/^\s*(\x60{3,}|~{3,})/)?.[1];
			if (delimiter) {
				if (!fence) fence = delimiter;
				else if (delimiter.startsWith(fence)) fence = "";
				continue;
			}
			if (fence) continue;
			const m = line.match(/^(#{1,6})\s+(.+?)\s*(?:\{#.*\})?$/);
			if (m?.[1] && m[2])
				this.headings.push({ title: m[2], line: i, depth: m[1].length });
		}
		this.indexed = this.session.revision;
		const links = this.headings.map(({ title, line, depth }) => {
			const item = make("button", title);
			item.style.paddingLeft = `${Math.max(8, depth * 12 - 12)}px`;
			handle(item, () => {
				this.toolbar.reset();
				this.buffer.go(line);
				if (innerWidth < 556) this.toolbar.toggleOutline();
			});
			return item;
		});
		el("nav").replaceChildren(
			...(links.length ? links : [make("p", "No headings")]),
		);
	}
	private ask(): void {
		const { review } = this.session;
		const existing = review.grant;
		if (existing) {
			show(
				"Shared passage",
				make("pre", existing.source),
				make(
					"p",
					existing.allowValueChanges
						? "Value changes allowed for this passage."
						: "Wording only. Preserve values.",
				),
				choice("Prepare chat draft", () => this.draft(existing.source)),
				choice("Stop sharing", () => this.session.onSelect()),
			);
			return;
		}
		const span = this.buffer.selection();
		if (!span) {
			note("Select a sentence or a short passage in one line of prose first.");
			this.buffer.view.focus();
			return;
		}
		const revision = this.session.revision;
		const source = this.buffer.text().slice(span.from, span.to);
		const label = make("label");
		const checkbox = make("input");
		checkbox.type = "checkbox";
		label.append(checkbox, "Allow value changes");
		const actions = make("div", "", "row actions");
		const grant = async (draft: boolean) => {
			const now = this.buffer.selection();
			if (
				this.session.blocked ||
				!now ||
				now.from !== span.from ||
				now.to !== span.to ||
				revision !== this.session.revision
			) {
				note("Select the current passage again.");
				return;
			}
			const result = review.share(checkbox.checked);
			if ("error" in result) {
				note(
					"Choose one line of prose, up to 1,200 characters. Include complete values and citations.",
				);
				return;
			}
			this.update();
			note("");
			if (draft || !this.unregister) await this.draft(source);
		};
		if (this.unregister)
			actions.append(choice("Share selection", () => grant(false), "bordered"));
		actions.append(choice("Prepare chat draft", () => grant(true), "solid"));
		show(
			"Ask Codex",
			make("pre", source),
			make(
				"p",
				this.unregister
					? "Share only this passage with Codex. It can leave this device. Editing or changing the selection ends access."
					: "Live tools are unavailable. Prepare a draft or copy the excerpt for manual review. Text shared with Codex can leave this device.",
			),
			label,
			actions,
		);
	}
	private async draft(source: string): Promise<void> {
		const values = this.session.review.grant?.allowValueChanges
			? "Flag any changed values."
			: "Preserve all values, citations and references.";
		const message = `Review this selected passage from QMD Desk. ${values} ${this.unregister ? "Use qmd_context and qmd_propose for the live selection." : "Suggest a replacement in chat."}\n\n${source}`;
		const result = await this.host.draft(message);
		if (result === "copy")
			copyText(
				"Copy the excerpt",
				"Paste only the text to share in chat.",
				source,
			);
		else
			note(
				result === "draft"
					? "Review the draft in chat before sending."
					: "Desktop declined the draft. Nothing was sent automatically.",
			);
	}
	private async export(): Promise<void> {
		const source = this.buffer.source();
		const result = await this.host.download(source);
		if (result === "copy") this.copyDraft(source);
		else
			note(
				result === "cancelled"
					? "Download cancelled."
					: "Draft exported. The original file is unchanged.",
			);
	}
	private copyDraft(source: string): void {
		copyText(
			"Copy draft",
			"Copy this text to a separate file. Manual copying can change line endings. The original remains open.",
			source,
		);
	}
	private compare(): void {
		const external = this.session.external;
		if (!external) return;
		const revision = this.session.revision;
		const resolve = (choice: "keep" | "reload") => {
			if (
				revision !== this.session.revision ||
				!this.session.resolve(external, choice)
			)
				note("The comparison changed. Review the latest copies.");
			else
				note(
					choice === "keep"
						? "Draft retained. Edit or save explicitly to replace the reviewed disk copy."
						: "Loaded the reviewed disk copy.",
				);
		};
		show(
			"Compare changes",
			make("b", "Your draft"),
			make("pre", this.buffer.source()),
			make("b", "Disk"),
			make("pre", external.source),
			make("b", "Last shared version"),
			make("pre", this.session.base.source),
			choice("Keep my draft for a later Save", () => resolve("keep")),
			choice("Reload from disk…", () =>
				confirmAction(
					"Discard this draft?",
					"Reload the reviewed disk copy and clear local undo history.",
					"Discard and reload",
					() => resolve("reload"),
				),
			),
		);
	}
	private menu(): void {
		const history = (label: string, forward: boolean) => {
			const item = choice(label, () => this.buffer.history(forward));
			item.disabled = !this.session.editable || !this.buffer.depth(forward);
			return item;
		};
		const ask = choice(
			this.session.review.grant ? "Sharing options" : "Ask Codex",
			() => this.ask(),
		);
		ask.disabled = this.session.blocked;
		this.toolbar.more(
			choice("Document settings", () => {
				if (this.buffer.composing()) return note(saves.BUSY);
				this.mode(false);
				this.buffer.go(1);
				if (!/^---\s*$/.test(this.buffer.view.state.doc.line(1).text))
					note("No YAML front matter. Add a header at the start in Source.");
			}),
			history("Undo", false),
			history("Redo", true),
			ask,
			make("hr"),
			choice("Export draft", () => this.export()),
			choice("Copy draft", () => this.copyDraft(this.buffer.source())),
			choice("Check for external changes", () => this.session.checkDisk()),
			choice("Connection details", () => {
				const { session: s, host: h } = this;
				const data = [
					`QMD Desk ${QMD_VERSION}`,
					`File access · ${s.base.writable ? "writable" : "read only"}`,
					`ETag · ${s.base.etag ? "present" : "unavailable"}`,
					`Subscription · ${h.subscribed ? "active" : "unavailable"}`,
					`Resource notifications · ${s.updates}`,
					`Live tools · ${this.unregister ? "registered" : "unavailable"}`,
					`Chat drafts · ${h.extensions.message ? "available" : "manual copy"}`,
					`Download · ${h.app.getHostCapabilities()?.downloadFile ? "available" : "manual copy"}`,
					`Buffer revision · ${s.revision}`,
				];
				show(
					"Connection details",
					make("pre", data.join("\n")),
					make(
						"p",
						"Visual mode styles prose and keeps source marks editable. Save or export before closing this tab.",
					),
				);
			}),
		);
	}
}
