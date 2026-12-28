import { type JobEvidence, Review } from "./review.ts";
import type { SourceBuffer } from "./source.ts";

export type Snapshot = { source: string; etag?: string; writable: boolean };
export type WriteResult =
	| { outcome: "saved" | "conflict"; etag: string }
	| { outcome: "too-large"; maxBytes: number };
export interface HostFiles {
	read(): Promise<Snapshot>;
	write(source: string, ifMatch: string): Promise<WriteResult>;
}
export type SaveOutcome =
	| "CLEAN"
	| "SAVED"
	| "NEW_EDITS"
	| "READ_ONLY"
	| "CONFLICT"
	| "TOO_LARGE"
	| "UNKNOWN"
	| "BUSY"
	| "CLOSED";
export function writable(base: Snapshot): base is Snapshot & { etag: string } {
	return base.writable && !!base.etag?.trim();
}

export class DocumentSession {
	readonly review: Review;
	revision = 1;
	base: Snapshot;
	external?: Snapshot;
	unavailable = false;
	saving = false;
	closed = false;
	updates = 0;
	private readonly host: HostFiles;
	private readonly buffer: SourceBuffer;
	private readonly changed: () => void;
	private queue: Promise<unknown> = Promise.resolve();
	private readRequested = false;
	private writeCheck?: { ambiguous?: string };

	constructor(
		buffer: SourceBuffer,
		host: HostFiles,
		base: Snapshot,
		changed: () => void,
		recovered?: { base: string; source: string },
	) {
		this.buffer = buffer;
		this.host = host;
		this.changed = changed;
		this.base = base;
		this.review = new Review(buffer, () => this.revision);
		buffer.load(recovered?.source ?? base.source);
		if (recovered && recovered.source !== base.source) {
			this.revision++;
			// Never adopt a changed disk version as the draft's common base.
			// Compare must resolve it before any conditional write or job.
			if (recovered.base !== base.source) {
				this.external = base;
				this.base = { source: recovered.base, writable: false };
			}
		}
		buffer.protect(!this.editable);
	}
	get dirty(): boolean {
		return this.buffer.source() !== this.base.source;
	}
	get blocked(): boolean {
		return !!this.external || this.unavailable;
	}
	get editable(): boolean {
		return !this.closed && writable(this.base);
	}
	onEdit(): void {
		this.revision++;
		this.onSelect();
	}
	onSelect(): void {
		this.review.revoke();
		this.changed();
	}
	close(): void {
		this.closed = true;
		this.review.revoke();
	}
	observeJob(job?: JobEvidence): void {
		const shared = this.review.grant?.scope === "last_job";
		this.review.observeJob(job);
		if (shared) this.changed();
	}
	onUpdate(): Promise<void> {
		this.updates++;
		return this.checkDisk();
	}
	checkDisk(): Promise<void> {
		this.readRequested = true;
		return this.schedule(() => this.refresh());
	}
	onCompositionEnd(): Promise<void> {
		return this.schedule(() => this.refresh());
	}
	save(): Promise<SaveOutcome> {
		return this.schedule(async () => {
			if (this.closed) return "CLOSED";
			await this.refresh();
			if (this.closed) return "CLOSED";
			if (this.buffer.composing()) return "BUSY";
			if (this.blocked) return "CONFLICT";
			if (!writable(this.base)) return "READ_ONLY";
			if (!this.dirty) return "CLEAN";

			const captured = this.buffer.source();
			const etag = this.base.etag;
			this.saving = true;
			this.changed();
			try {
				const result = await this.host.write(captured, etag);
				if (this.closed) return "CLOSED";
				if (result.outcome === "too-large") return "TOO_LARGE";
				if (result.outcome === "conflict") {
					// Undo can make the buffer clean during the write. Preserve its
					// history until a successful read resolves the competing version.
					this.writeCheck = {};
					this.readRequested = true;
					await this.refresh();
					return "CONFLICT";
				}
				if (!result.etag) throw Error("Missing saved version");
				this.base = { source: captured, etag: result.etag, writable: true };
				if (this.readRequested) this.writeCheck = {};
				await this.refresh();
				if (this.closed) return "CLOSED";
				if (this.blocked) return "CONFLICT";
				return this.dirty ? "NEW_EDITS" : "SAVED";
			} catch {
				if (this.closed) return "CLOSED";
				// A missing reply can mean the write succeeded. No blind retry.
				this.writeCheck = { ambiguous: captured };
				this.readRequested = true;
				await this.refresh();
				return this.external ? "CONFLICT" : "UNKNOWN";
			} finally {
				this.saving = false;
				this.changed();
			}
		});
	}

	resolve(expected: Snapshot, choice: "reload" | "keep"): boolean {
		if (
			this.closed ||
			this.unavailable ||
			this.external !== expected ||
			this.saving ||
			this.buffer.composing()
		)
			return false;
		this.external = undefined;
		this.base = expected;
		if (choice === "reload") this.buffer.load(expected.source);
		this.buffer.protect(!writable(expected));
		this.onEdit();
		return true;
	}

	private schedule<T>(task: () => Promise<T>): Promise<T> {
		const pending = this.queue.then(task);
		this.queue = pending.catch(() => undefined);
		return pending;
	}

	private async refresh(): Promise<void> {
		while (!this.closed && this.readRequested && !this.buffer.composing()) {
			this.readRequested = false;
			try {
				const next = await this.host.read();
				if (this.closed) return;
				if (this.buffer.composing()) {
					this.readRequested = true;
					return;
				}
				this.unavailable = false;
				if (
					next.source === this.writeCheck?.ambiguous ||
					next.source === this.base.source ||
					next.source === this.buffer.source()
				) {
					this.base = next;
					this.external = undefined;
				} else if (this.dirty || this.external || this.writeCheck) {
					this.external = next;
					this.review.revoke();
				} else {
					this.base = next;
					this.buffer.load(next.source);
					this.revision++;
					this.review.revoke();
				}
				this.writeCheck = undefined;
				this.buffer.protect(!writable(this.base));
				if (!this.editable) this.review.revoke();
			} catch {
				if (this.closed) return;
				this.unavailable = true;
				this.review.revoke();
			}
			this.changed();
		}
	}
}
