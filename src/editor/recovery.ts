import { type RecoveryCopy, recoveryCopy } from "../protocol/recovery.ts";
import { confirmAction, el, handle, make, text } from "./controls.ts";
import type { DesktopAdapter } from "./desktop.ts";

function chooseRecovery(file: string): Promise<"restore" | "clear"> {
	const actions = make("div", "", "row");
	const restore = make("button", "Restore draft", "solid");
	const discard = make("button", "Discard draft…", "bordered");
	actions.append(restore, discard);
	text(
		"loading",
		`An unsaved copy of ${file} is in memory for this conversation. Restoring it leaves the saved file unchanged.`,
	);
	el("welcome").append(actions);
	restore.focus();
	return new Promise((resolve) => {
		const choose = (result: "restore" | "clear") => {
			actions.remove();
			text("loading", "Checking the recovery copy…");
			resolve(result);
		};
		handle(restore, () => choose("restore"));
		handle(discard, () =>
			confirmAction(
				"Discard this draft?",
				"Remove only the unsaved copy from memory and open the file on disk.",
				"Discard draft",
				() => choose("clear"),
			),
		);
	});
}

// Serialize updates, coalescing typing while a request is in flight. The
// footer only promises the latest copy once its own acknowledgement arrived.
export class DraftRecovery {
	private readonly host: DesktopAdapter;
	// null means the file has no copy. undefined disables updates for this mount.
	private id: string | null | undefined;
	private unconfirmed?: string | null;
	private failed = false;
	private latest: RecoveryCopy | null;
	private syncing?: Promise<void>;

	private constructor(
		host: DesktopAdapter,
		id?: string | null,
		draft?: RecoveryCopy,
	) {
		this.host = host;
		this.id = id;
		this.latest = draft ?? null;
	}
	static async open(host: DesktopAdapter): Promise<DraftRecovery> {
		const available = await host.recovery({ kind: "check" });
		if ("error" in available) return new DraftRecovery(host);
		if (available.state === "empty") return new DraftRecovery(host, null);
		const kind = await chooseRecovery(host.file?.name ?? "this file");
		const result = await host.recovery({ kind, id: available.id });
		if ("error" in result) {
			if (result.error === "STALE_COPY") return DraftRecovery.open(host);
			throw Error("Recovery copy unavailable");
		}
		if (result.state === "restored")
			return new DraftRecovery(host, result.id, result.draft);
		if (result.state === "empty") return new DraftRecovery(host, null);
		throw Error("Unexpected recovery reply");
	}
	get initial(): RecoveryCopy | undefined {
		return this.latest ?? undefined;
	}
	update(base: string, source: string): void {
		const next = base === source ? null : { base, source };
		if (
			this.latest?.base !== next?.base ||
			this.latest?.source !== next?.source
		) {
			this.latest = next;
			if (this.id !== undefined && !this.syncing) this.syncing = this.sync();
		}
		this.hint();
	}
	async flush(): Promise<void> {
		await this.syncing;
	}
	private hint(): void {
		const hint = el("closeHint");
		hint.hidden =
			!this.latest && !this.syncing && this.unconfirmed === undefined;
		text(
			"closeHint",
			this.syncing
				? "Updating recovery copy…"
				: !this.latest
					? "Recovery cleanup unconfirmed"
					: this.failed || this.id === undefined
						? "Save or export before closing"
						: "In memory · Save before leaving chat",
		);
		hint.title = hint.textContent ?? "";
	}
	private async sync(): Promise<void> {
		let draft: RecoveryCopy | null;
		do {
			draft = this.latest;
			this.failed = !(await this.persist(draft));
		} while (this.latest !== draft && this.id !== undefined);
		this.syncing = undefined;
		this.hint();
	}
	private async persist(draft: RecoveryCopy | null): Promise<boolean> {
		// A size error must not forget the last copy. A subsequent undo or
		// successful Save still needs its ID for conditional removal.
		if (draft && !recoveryCopy.safeParse(draft).success) return false;
		if (this.unconfirmed !== undefined) {
			const check = await this.host.recovery({ kind: "check" });
			if ("error" in check) return false;
			const current = check.state === "empty" ? null : check.id;
			if (current !== this.id && current !== this.unconfirmed) {
				// Another mount claimed the copy. Never clear or supersede it.
				this.id = undefined;
				this.unconfirmed = undefined;
				return false;
			}
			this.id = current;
			this.unconfirmed = undefined;
		}
		const id = this.id;
		if (id === undefined) return false;
		if (!draft && !id) return true;
		const nextId = crypto.randomUUID();
		const result = draft
			? await this.host.recovery({ kind: "write", id, nextId, draft })
			: id && (await this.host.recovery({ kind: "clear", id }));
		if (!result) return false;
		if ("error" in result) {
			if (result.error === "STALE_COPY") this.id = undefined;
			else if (result.error === "UNAVAILABLE" || !draft)
				this.unconfirmed = draft ? nextId : null;
			return false;
		}
		this.id = result.state === "empty" ? null : result.id;
		return true;
	}
}
