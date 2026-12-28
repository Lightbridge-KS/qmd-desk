import { randomUUID } from "node:crypto";
import { extname, isAbsolute } from "node:path";
import type {
	RecoveryCopy,
	RecoveryReply,
	RecoveryRequest,
} from "../protocol/recovery.ts";

// This instance lives only in the conversation's stdio process. Use the
// host-supplied identity verbatim, even when the disk file is unavailable.
export class RecoveryStore {
	private readonly copies = new Map<
		string,
		{ id: string; draft: RecoveryCopy }
	>();

	handle(request: RecoveryRequest, path?: string): RecoveryReply {
		if (!path || !isAbsolute(path) || extname(path) !== ".qmd")
			return { error: "NO_BINDING" };
		const current = this.copies.get(path);
		if (request.kind === "check")
			return current ? { state: "stored", id: current.id } : { state: "empty" };
		// An old tab cannot overwrite or discard a copy claimed by a new mount.
		if (request.id !== (current?.id ?? null)) return { error: "STALE_COPY" };
		if (request.kind === "clear") {
			this.copies.delete(path);
			return { state: "empty" };
		}
		const draft = request.kind === "write" ? request.draft : current?.draft;
		if (!draft) return { error: "STALE_COPY" };
		if (!current && this.copies.size >= 8) return { error: "LIMIT" };
		// The writer can recognize its own update if the reply is lost.
		// A restore always gives the new tab an independent version.
		const id = request.kind === "write" ? request.nextId : randomUUID();
		if (id === current?.id) return { error: "STALE_COPY" };
		this.copies.set(path, { id, draft });
		return request.kind === "restore"
			? { state: "restored", id, draft }
			: { state: "stored", id };
	}
}
