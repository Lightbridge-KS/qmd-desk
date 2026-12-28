import { advice, type Diagnostic, diagnose } from "../core/diagnostics.ts";
import type { DocumentSession } from "../core/session.ts";
import {
	type Failure,
	type Start,
	type State,
	type Target,
	terminal,
} from "../protocol/jobs.ts";
import {
	button,
	choice,
	confirmAction,
	copyText,
	el,
	handle,
	make,
	note,
	show,
	text,
} from "./controls.ts";
import { type DesktopAdapter, digest } from "./desktop.ts";
import type { Toolbar } from "./toolbar.ts";

const messages: Record<Failure, string> = {
	NO_BINDING:
		"Desktop did not supply a local article. Reopen a .qmd file to run Quarto.",
	TRUST_REQUIRED: "The project changed. Confirm trust again.",
	STALE_INPUT: "Saved input changed. Review the file before running again.",
	BUSY: "Another QMD Desk job owns this input. Stop it there first.",
	UNSUPPORTED: "Choose a supported standalone or document-project target.",
	OUTPUT_UNVERIFIED: "Could not verify a new result. Check the log.",
	QUARTO_FAILED: "Quarto could not complete this job. Check the log.",
	STOPPED: "Stopped",
	EXPIRED: "The job timed out. Reopen the file to retry.",
	NO_JOB: "This job is no longer available.",
	CLEANUP_FAILED:
		"Could not confirm job cleanup. Check running Quarto processes before retrying.",
};
const label: Record<Target["base"], string> = {
	html: "HTML",
	docx: "Word",
	pdf: "PDF",
};
type Action = "menu" | "render" | "preview";
type Active = {
	id: string;
	revision: number;
	kind: Start["kind"];
	stop: boolean;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class OutputControls {
	private readonly host: DesktopAdapter;
	private readonly session: DocumentSession;
	private active?: Active;
	private preparing = false;
	private permit?: string;
	private last?: Target;
	private result?: { state: State; revision: number; diagnostic?: Diagnostic };
	private file = "";
	private readonly go: (line: number) => void;
	private readonly toolbar: Toolbar;
	constructor(
		session: DocumentSession,
		host: DesktopAdapter,
		toolbar: Toolbar,
		go: (line: number) => void,
	) {
		this.go = go;
		this.toolbar = toolbar;
		this.session = session;
		this.host = host;
		handle(button("targets"), () => this.request("menu"));
		handle(button("render"), () => this.request("render"));
		handle(button("preview"), () => this.request("preview"));
		handle(button("stop"), () => this.stop());
		handle(button("hideJob"), () => {
			this.result = undefined;
			this.update();
		});
		handle(button("log"), () => this.showLog());
		handle(button("showUrl"), () => {
			const result = this.result;
			if (!result?.state.url || this.stale(result.revision)) return;
			copyText(
				"Preview URL",
				"Copy this address into a browser on this computer. Keep the preview running while viewing the page.",
				result.state.url,
			);
		});
		handle(button("openResult"), async () => {
			const r = this.result;
			const value = r?.state.url ?? r?.state.output;
			if (!value || !r || this.stale(r.revision)) return;
			if (!(await this.host.open(value, !!r.state.url)))
				copyText(
					"Open manually",
					"Desktop could not open this result. Copy the verified location.",
					value,
				);
		});
	}
	update(): void {
		const { session, active, result } = this;
		for (const id of ["targets", "render", "preview"])
			button(id).disabled =
				session.closed || session.blocked || this.preparing || !!active;
		text("format", this.last?.key ?? "");
		button("render").title = this.last
			? `Render · ${this.last.key}`
			: "Render the first supported document format or show other formats";
		const refresh = result?.state.phase === "ready";
		text("previewLabel", refresh ? "Refresh" : "Web Preview");
		button("preview").ariaLabel = refresh ? "Refresh preview" : "Web Preview";
		button("preview").title = refresh ? "Refresh preview" : "Web Preview";
		button("preview").disabled =
			session.closed ||
			session.blocked ||
			this.preparing ||
			!!active?.stop ||
			(!!active && result?.state.phase !== "ready");
		const state = result?.state;
		el("jobs").hidden = !state && !this.preparing;
		const stale = result && this.stale(result.revision);
		const ready = state?.phase === "ready";
		const action =
			active?.kind === "inspect"
				? "Inspecting formats…"
				: active?.kind === "preview"
					? "Starting web preview…"
					: "Rendering…";
		text(
			"jobText",
			this.preparing
				? "Checking saved article…"
				: state?.error
					? messages[state.error]
					: state?.phase === "stopped"
						? "Stopped"
						: !state
							? ""
							: state.output || ready
								? stale
									? "Out of date"
									: ready
										? "Web preview is running"
										: `Created ${state.output?.split("/").at(-1)}`
								: action,
		);
		button("log").hidden = !state?.log && state?.phase !== "failed";
		button("openResult").hidden = !state?.output && !ready;
		button("openResult").disabled = !!stale || !!active?.stop;
		button("showUrl").hidden = !ready || !state?.url;
		button("showUrl").disabled = !!stale || !!active?.stop;
		text("openResult", ready ? "Open preview" : "Open output");
		button("stop").hidden = !active;
		button("stop").disabled = !!active?.stop;
		text("stop", active?.stop ? "Stopping…" : ready ? "Stop" : "Cancel");
		button("hideJob").hidden = !!active || this.preparing;
	}
	async stop(): Promise<void> {
		const active = this.active;
		if (!active) return;
		active.stop = true;
		this.update();
		try {
			await this.host.control(active.id, "stop");
		} catch {
			note("Stop could not be confirmed. The job lease will expire.");
		}
	}
	private isStopped(): boolean {
		return this.result?.state.phase === "stopped";
	}
	private stale(revision: number) {
		return (
			revision !== this.session.revision ||
			this.session.closed ||
			this.session.blocked ||
			this.session.dirty
		);
	}
	private async request(action: Action, save = false): Promise<void> {
		if (this.session.closed || this.preparing) return;
		if (
			this.active &&
			(action !== "preview" ||
				this.active.stop ||
				this.result?.state.phase !== "ready")
		)
			return;
		if (this.session.dirty && !save) {
			const verb =
				action === "preview"
					? "Preview"
					: action === "menu"
						? "Inspect"
						: "Render";
			confirmAction(
				"Save this draft first?",
				`Quarto uses the saved file. If the draft changes during Save, the job will wait for a new request.`,
				`Save & ${verb}`,
				() => this.request(action, true),
			);
			return;
		}
		const uninterrupted = this.toolbar.trackInteraction();
		this.preparing = true;
		this.update();
		const revision = this.session.revision;
		try {
			if (save) {
				const outcome = await this.session.save();
				if (outcome !== "SAVED" && outcome !== "CLEAN") {
					note("The saved version is uncertain or changed. No job started.");
					return;
				}
			}
			if (this.stale(revision)) return;
			// Leave a working preview open when the author cancels or Save fails.
			if (this.active) {
				await this.stop();
				for (let i = 0; i < 70 && this.active; i++) await pause(150);
				if (this.active || !this.isStopped()) {
					note("Previous preview has not stopped safely.");
					return;
				}
				if (this.stale(revision)) return;
				this.preparing = true;
				this.update();
			}
			const scope = await this.host.scope();
			if ("error" in scope) {
				note(messages[scope.error]);
				return;
			}
			if (this.stale(revision)) return;
			if (
				(this.permit !== scope.permit || action === "menu") &&
				!uninterrupted()
			) {
				note("Focus changed. Request the output action again when ready.");
				return;
			}
			this.file = scope.file;
			if (this.permit !== scope.permit) {
				confirmAction(
					"Trust this project?",
					`Quarto can run code, filters and project scripts with your local permissions. Trust ${scope.file} in ${scope.directory} for this tab?`,
					"Trust and continue",
					() => {
						if (this.stale(revision)) {
							note(messages.STALE_INPUT);
							return;
						}
						this.permit = scope.permit;
						return this.run(action, revision);
					},
				);
				return;
			}
			await this.run(action, revision);
		} catch {
			note(
				"Desktop could not start this job. Check the local plugin connection.",
			);
		} finally {
			this.preparing = false;
			this.update();
		}
	}
	private showLog(): void {
		const r = this.result;
		if (!r) return;
		const nodes: HTMLElement[] = [
			make("p", "Local output. Check it for private details before sharing."),
		];
		if (r.state.logTruncated)
			nodes.push(
				make(
					"p",
					"Only the end of this log is available. Source navigation needs a complete log.",
				),
			);
		const d = r.diagnostic;
		if (d) nodes.push(make("p", advice[d.code]));
		const chunk = d?.chunk;
		if (chunk && !this.stale(r.revision)) {
			nodes.push(
				choice(`Go to ${chunk.id} · Line ${chunk.line}`, () => {
					if (this.result !== r || this.stale(r.revision)) {
						note(messages.STALE_INPUT);
						return;
					}
					this.go(chunk.line);
				}),
			);
		}
		nodes.push(
			make(
				"pre",
				r.state.log ||
					(r.state.error
						? `${r.state.error} · No log available.`
						: "No log available."),
			),
		);
		show("Quarto log", ...nodes);
	}
	private offerFormats(state: State, revision: number): void {
		const items: HTMLElement[] = [];
		const add = (t: Target) => {
			const item = choice(`${label[t.base]} · ${t.key}`, () => {
				if (this.stale(revision)) {
					note(messages.STALE_INPUT);
					return;
				}
				return this.run("render", revision, t);
			});
			if (t.key === this.last?.key) {
				item.classList.add("check");
				item.setAttribute("aria-pressed", "true");
			}
			items.push(item);
		};
		const reasons = {
			format: "Unsupported format",
			project: "Unsupported project",
			destination: "Unverified destination",
		};
		for (const configured of [true, false]) {
			const choices =
				state.formats?.filter((t) => t.configured === configured) ?? [];
			const disabled =
				state.unavailable?.filter((t) => t.configured === configured) ?? [];
			if (!configured && !choices.length && !disabled.length) continue;
			if (!configured) items.push(make("hr"));
			items.push(make("p", configured ? "Document formats" : "Other formats"));
			for (const choice of choices) add(choice);
			for (const item of disabled) {
				items.push(
					make("p", `${item.key} · ${reasons[item.reason]}`, "unavailable"),
				);
			}
		}
		if (!state.formats?.length)
			items.push(make("p", "No supported format is available."));
		this.toolbar.menu("targets", "Render format", ...items);
	}
	private async run(
		action: Action,
		revision: number,
		selected?: Target,
	): Promise<void> {
		if (
			this.active ||
			this.session.closed ||
			!this.permit ||
			this.stale(revision)
		)
			return;
		this.preparing = true;
		this.result = undefined;
		// A refused request leaves the previous accepted job available to share.
		this.update();
		const uninterrupted = this.toolbar.trackInteraction();
		const kind =
			action === "menu" || (action === "render" && !selected)
				? "inspect"
				: action === "preview"
					? "preview"
					: "render";
		const format = selected?.key;
		try {
			const hash = await digest(this.session.base.source);
			if (this.stale(revision)) return;
			const first = await this.host.start({
				kind,
				format,
				digest: hash,
				permit: this.permit,
			});
			if (!("jobId" in first)) {
				note(messages[first.error]);
				if (first.error === "TRUST_REQUIRED") this.permit = undefined;
				return;
			}
			if (this.session.closed) {
				await this.host.control(first.jobId, "stop");
				return;
			}
			this.active = { id: first.jobId, revision, kind, stop: false };
			this.preparing = false;
			const state = await this.watch(first, revision);
			if (!state || this.session.closed) return;
			if (state.phase === "done" && kind === "inspect" && state.formats) {
				this.result = undefined;
				if (this.stale(revision)) {
					note(messages.STALE_INPUT);
					return;
				}
				const choices = state.formats;
				this.last = choices.find((item) => item.key === this.last?.key);
				const next = this.last ?? choices.find((item) => item.configured);
				if (action === "render" && next) {
					await this.run("render", revision, next);
					return;
				}
				if (!uninterrupted()) {
					note("Focus changed. Choose Render formats again when ready.");
					return;
				}
				this.offerFormats(state, revision);
			}
			if (state.phase === "done" && state.output && selected)
				this.last = selected;
			if (kind === "render" && state.error === "UNSUPPORTED")
				this.last = undefined;
		} catch {
			note(
				"Lost contact with the job. The owner lease limits unattended execution.",
			);
			this.session.observeJob();
			this.result = undefined;
		} finally {
			this.active = undefined;
			this.preparing = false;
			this.update();
		}
	}
	private async watch(
		first: State,
		revision: number,
	): Promise<State | undefined> {
		let state = first;
		while (!this.session.closed) {
			// A completion may already be in flight when the author clicks
			// Cancel. Suppress both the follow-on action and any result link.
			if (this.active?.stop && state.phase === "done")
				state = { jobId: state.jobId, phase: "stopped" };
			const diagnostic =
				state.error === "QUARTO_FAILED"
					? diagnose(
							state.log ?? "",
							this.file,
							this.stale(revision) || state.logTruncated
								? undefined
								: this.session.review.manuscript,
						)
					: undefined;
			if (
				(state.jobId !== this.result?.state.jobId ||
					state.phase !== this.result.state.phase) &&
				this.active
			) {
				this.session.observeJob({
					kind: this.active.kind,
					phase: state.phase,
					revision,
					error: state.error,
					diagnostic,
				});
			}
			this.result = { state, revision, diagnostic };
			this.update();
			if (terminal(state.phase)) {
				this.active = undefined;
				return state;
			}
			await pause(state.phase === "ready" ? 1800 : 300);
			if (this.session.closed) break;
			const next = await this.host.control(
				first.jobId,
				this.active?.stop ? "stop" : "status",
			);
			if (!("jobId" in next)) {
				note(messages[next.error]);
				this.session.observeJob();
				this.result = undefined;
				return;
			}
			if (next.jobId !== first.jobId) throw Error("Stale job");
			state = next;
		}
		return;
	}
}
