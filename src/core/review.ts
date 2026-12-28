import type { SourceBuffer, Span } from "./source.ts";
import { checkChange, proseLine, values } from "./structure.ts";

export type Target = Span & {
	id: string;
	revision: number;
	epoch: number;
	source: string;
	allowValueChanges: boolean;
};
export type Request = {
	target: string;
	revision: number;
	replacement: string;
	reason: string;
};
export type Proposal = Request & {
	id: string;
	before: string;
	beforeValues: string[];
	afterValues: string[];
};

export class Review {
	grant?: Target;
	proposal?: Proposal;
	private epoch = 0;
	private readonly buffer: SourceBuffer;
	private readonly revision: () => number;
	constructor(buffer: SourceBuffer, revision: () => number) {
		this.buffer = buffer;
		this.revision = revision;
	}
	revoke(): void {
		this.epoch++;
		this.grant = undefined;
		this.proposal = undefined;
	}

	share(allowValueChanges: boolean) {
		if (this.buffer.composing()) return { error: "BUSY" } as const;
		const span = this.buffer.selection();
		if (!span || span.from === span.to)
			return { error: "NO_SELECTION" } as const;
		const text = this.buffer.text();
		const source = text.slice(span.from, span.to);
		if (!source.trim() || !proseLine(text, span))
			return { error: "UNSAFE_RANGE" } as const;
		this.revoke();
		this.grant = {
			...span,
			id: crypto.randomUUID(),
			epoch: this.epoch,
			revision: this.revision(),
			source,
			allowValueChanges,
		};
		return { source, allowValueChanges } as const;
	}

	context() {
		if (this.buffer.composing()) return { error: "BUSY" };
		const t = this.grant;
		if (!t)
			return {
				error: this.buffer.selection() ? "SHARE_REQUIRED" : "NO_SELECTION",
			};
		if (!this.valid(t.id, t.revision)) return { error: "STALE_REVISION" };
		return {
			target: t.id,
			revision: t.revision,
			source: t.source,
			protected: values(t.source),
			allowValueChanges: t.allowValueChanges,
		};
	}

	propose(request: Request) {
		if (this.buffer.composing()) return { error: "BUSY" };
		const t = this.valid(request.target, request.revision);
		if (!t) return { error: "STALE_REVISION" };
		if (t.source === request.replacement) return { error: "NO_CHANGE" };
		const error = checkChange(
			this.buffer.text(),
			t,
			request.replacement,
			t.allowValueChanges,
		);
		if (error) return { error };
		const old = this.proposal;
		if (
			old &&
			(old.reason !== request.reason || old.replacement !== request.replacement)
		)
			return { error: "ALREADY_REVIEWING" };
		const proposal = old ?? {
			...request,
			id: crypto.randomUUID(),
			before: t.source,
			beforeValues: values(t.source),
			afterValues: values(request.replacement),
		};
		this.proposal = proposal;
		return {
			id: proposal.id,
			status: "pending",
			beforeValues: proposal.beforeValues,
			afterValues: proposal.afterValues,
		};
	}

	accept(id: string) {
		if (this.buffer.composing()) return "BUSY";
		const p = this.proposal;
		const t = p && this.valid(p.target, p.revision);
		if (!p || p.id !== id || !t) return "STALE_REVISION";
		const error = checkChange(
			this.buffer.text(),
			t,
			p.replacement,
			t.allowValueChanges,
		);
		if (error) return error;
		this.revoke();
		this.buffer.replace(t, p.replacement);
		return "ACCEPTED";
	}
	reveal(id: string, revision: number) {
		if (this.buffer.composing()) return { error: "BUSY" };
		const t = this.valid(id, revision);
		if (!t) return { error: "STALE_REVISION" };
		this.buffer.reveal(t);
		return { revealed: id, revision };
	}
	private valid(id: string, revision: number): Target | undefined {
		const t = this.grant;
		const s = this.buffer.selection();
		return t &&
			s &&
			t.id === id &&
			revision === t.revision &&
			t.revision === this.revision() &&
			t.epoch === this.epoch &&
			s.from === t.from &&
			s.to === t.to &&
			this.buffer.text().slice(s.from, s.to) === t.source
			? t
			: undefined;
	}
}
