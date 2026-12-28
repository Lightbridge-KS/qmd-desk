import type { Failure, Start, State } from "../protocol/jobs.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { type Landmark, Manuscript } from "./manuscript.ts";
import type { SourceBuffer, Span } from "./source.ts";
import { checkChange, proseLine, values } from "./structure.ts";

export type Scope = "selection" | "block" | "outline" | "last_job";
export type JobEvidence = {
	revision: number;
	kind: Start["kind"];
	phase: State["phase"];
	error?: Failure;
	diagnostic?: Diagnostic;
};
type Location = { kind: Landmark["kind"]; line: number; target: string };
type Details = {
	line?: number;
	heading?: string;
	references?: (
		| { reference: string; status: "unverified" }
		| ({ reference: string; status: "local" } & Location)
	)[];
	outline?: (Location & { title: string })[];
	truncated?: boolean;
	job?: {
		kind: JobEvidence["kind"];
		phase: JobEvidence["phase"];
		error?: Failure;
		outOfDate: boolean;
		diagnostic?: {
			code: Diagnostic["code"];
			label?: string;
			location?: Location;
		};
	};
};
// Only projected details and the reviewed passage cross the WebMCP boundary.
// Neither the map of actual positions nor the underlying job is serialized.
export type Target = {
	scope: Scope;
	id: string;
	epoch: number;
	revision: number;
	source: string;
	details: Details;
	passage?: Span;
	locations: Map<string, Span>;
	proposable: boolean;
	allowValueChanges: boolean;
	job?: JobEvidence;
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
	needsSourceReview: boolean;
};

// Keep the original ordering and multiplicity in the value diff.
// Equal outer tokens need no attention. Never erase a change of order.
export function changedValues(
	before: string[],
	after: string[],
): { before: string[]; after: string[] } {
	let start = 0;
	let a = before.length,
		b = after.length;
	while (start < a && start < b && before[start] === after[start]) start++;
	while (a > start && b > start && before[a - 1] === after[b - 1]) {
		a--;
		b--;
	}
	return { before: before.slice(start, a), after: after.slice(start, b) };
}
function bounded(title: string): string {
	const points = Array.from(title);
	return points.length > 100 ? `${points.slice(0, 99).join("")}…` : title;
}

export class Review {
	grant?: Target;
	proposal?: Proposal;
	private epoch = 0;
	private readonly buffer: SourceBuffer;
	private readonly revision: () => number;
	private cached?: Manuscript;
	private lastJob?: JobEvidence;
	constructor(buffer: SourceBuffer, revision: () => number) {
		this.buffer = buffer;
		this.revision = revision;
	}
	get manuscript(): Manuscript {
		const text = this.buffer.text();
		if (!this.cached || this.cached.text !== text)
			this.cached = new Manuscript(text);
		return this.cached;
	}
	revoke(): void {
		this.epoch++;
		this.grant = undefined;
		this.proposal = undefined;
	}
	observeJob(job?: JobEvidence): void {
		if (this.grant?.scope === "last_job") this.revoke();
		this.lastJob = job;
	}
	preview(scope: Scope): Target | { error: string } {
		if (this.buffer.composing()) return { error: "BUSY" };
		const details: Details = {};
		const t: Target = {
			scope,
			details,
			id: crypto.randomUUID(),
			epoch: this.epoch,
			revision: this.revision(),
			source: "",
			locations: new Map(),
			proposable: false,
			allowValueChanges: false,
		};
		const locate = (item: Landmark): Location => {
			const target = crypto.randomUUID();
			t.locations.set(target, { from: item.from, to: item.to });
			return { line: item.line, kind: item.kind, target };
		};
		if (scope === "last_job") {
			const j = this.lastJob;
			if (!j) return { error: "NO_JOB" };
			t.job = j;
			details.job = {
				kind: j.kind,
				phase: j.phase,
				error: j.error,
				outOfDate: j.revision !== t.revision,
			};
			const diagnostic = j.diagnostic;
			const chunk = details.job.outOfDate ? undefined : diagnostic?.chunk;
			if (diagnostic)
				details.job.diagnostic = {
					code: diagnostic.code,
					...(chunk ? { label: chunk.id, location: locate(chunk) } : {}),
				};
			t.source = [
				j.kind,
				j.phase,
				j.error,
				diagnostic?.code,
				chunk ? `Chunk ${chunk.id} at line ${chunk.line}` : "",
				details.job.outOfDate ? "Out of date" : "",
			]
				.filter(Boolean)
				.join(" · ");
			return t;
		}
		const doc = this.manuscript;
		if (scope === "outline") {
			if (!doc.entries.length) return { error: "NO_OUTLINE" };
			const outline = doc.entries
				.slice(0, 24)
				.map((item) => ({ ...locate(item), title: bounded(item.title) }));
			details.outline = outline;
			details.truncated = outline.length < doc.entries.length;
			t.source = outline
				.map((item) => `Line ${item.line} · ${item.kind} · ${item.title}`)
				.join("\n");
			return t;
		}
		const span =
			scope === "selection"
				? this.buffer.selection()
				: doc.block(this.buffer.cursor());
		if (!span || span.from === span.to)
			return { error: scope === "block" ? "NO_BLOCK" : "NO_SELECTION" };
		if (span.to - span.from > 1200) return { error: "UNSAFE_RANGE" };
		const row = doc.lineAt(span.from);
		const source = doc.text.slice(span.from, span.to);
		const safe = !!proseLine(doc.text, span);
		if (
			!row ||
			!source.trim() ||
			!source.isWellFormed() ||
			(!safe && scope === "selection")
		)
			return { error: "UNSAFE_RANGE" };
		t.source = source;
		t.passage = span;
		t.locations.set(t.id, span);
		t.proposable = safe;
		details.line = row.number;
		const heading = doc.headings.findLast((h) => h.line <= row.number);
		if (heading) details.heading = bounded(heading.title);
		details.references =
			row.kind === "open"
				? []
				: doc
						.references(span)
						.map(({ reference, match }) =>
							match
								? { reference, status: "local", ...locate(match) }
								: { reference, status: "unverified" },
						);
		return t;
	}
	share(allowValueChanges: boolean, preview = this.preview("selection")) {
		if ("error" in preview) return preview;
		if (this.buffer.composing()) return { error: "BUSY" } as const;
		if (!this.current(preview)) return { error: "STALE_REVISION" } as const;
		this.revoke();
		this.grant = {
			...preview,
			epoch: this.epoch,
			allowValueChanges: preview.proposable && allowValueChanges,
		};
		return {
			source: this.grant.source,
			allowValueChanges: this.grant.allowValueChanges,
		} as const;
	}
	context(scope: Scope = "selection") {
		if (this.buffer.composing()) return { error: "BUSY" };
		const t = this.grant;
		if (!t || t.scope !== scope)
			return {
				error:
					scope === "selection" && !this.buffer.selection()
						? "NO_SELECTION"
						: "SHARE_REQUIRED",
			};
		if (!this.current(t)) return { error: "STALE_REVISION" };
		const passage = t.passage
			? {
					target: t.id,
					source: t.source,
					protected: values(t.source),
					allowValueChanges: t.allowValueChanges,
				}
			: undefined;
		return {
			scope,
			revision: t.revision,
			canPropose: t.proposable,
			...t.details,
			...passage,
		};
	}
	propose(request: Request) {
		if (this.buffer.composing()) return { error: "BUSY" };
		const grant = this.grant;
		if (
			grant &&
			grant.revision === request.revision &&
			grant.locations.has(request.target) &&
			(!grant.proposable || grant.id !== request.target) &&
			this.current(grant)
		)
			return { error: "REVEAL_ONLY" };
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
			// The first reveal can itself switch views. Remember this requirement
			// on the proposal before performing any navigation.
			needsSourceReview:
				this.buffer.canReplace?.(t, request.replacement) === false,
		};
		if (!old) this.buffer.reveal(t);
		this.proposal = proposal;
		return {
			id: proposal.id,
			status: "pending",
			changed: changedValues(proposal.beforeValues, proposal.afterValues),
			beforeValues: proposal.beforeValues,
			afterValues: proposal.afterValues,
		};
	}

	onViewChange(): void {
		const p = this.proposal;
		const span = this.grant?.passage;
		if (p && span && this.buffer.canReplace?.(span, p.replacement) === false)
			p.needsSourceReview = true;
	}
	// Only the author-facing Review in Source action calls this method.
	// A live tool can navigate to a different target but cannot confirm it.
	reviewSource(id: string): boolean {
		const p = this.proposal;
		if (!p || p.id !== id || this.buffer.composing()) return false;
		const t = this.valid(p.target, p.revision);
		if (!t || this.buffer.canReplace?.(t, p.replacement) === false)
			return false;
		this.buffer.reveal(t);
		p.needsSourceReview = false;
		return true;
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
		if (
			p.needsSourceReview ||
			this.buffer.canReplace?.(t, p.replacement) === false
		)
			return "UNSAFE_RANGE";
		this.revoke();
		this.buffer.replace(t, p.replacement);
		return "ACCEPTED";
	}
	reveal(id: string, revision: number) {
		if (this.buffer.composing()) return { error: "BUSY" };
		const t = this.grant;
		const span = t?.locations.get(id);
		if (!t || !span || revision !== t.revision || !this.current(t))
			return { error: "STALE_REVISION" };
		this.buffer.reveal(span);
		return { revealed: id, revision };
	}
	private current(t: Target): boolean {
		if (t.epoch !== this.epoch || t.revision !== this.revision()) return false;
		if (t.scope === "last_job") return t.job === this.lastJob;
		if (!t.passage) return t.scope === "outline";
		const span =
			t.scope === "selection"
				? this.buffer.selection()
				: this.manuscript.block(this.buffer.cursor());
		return (
			!!span &&
			span.from === t.passage.from &&
			span.to === t.passage.to &&
			this.buffer.text().slice(span.from, span.to) === t.source
		);
	}
	private valid(id: string, revision: number): (Target & Span) | undefined {
		const t = this.grant;
		if (
			!t?.passage ||
			!t.proposable ||
			id !== t.id ||
			revision !== t.revision ||
			!this.current(t)
		)
			return;
		return { ...t, ...t.passage };
	}
}
