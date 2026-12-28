import { strict as assert } from "node:assert";
import { test } from "node:test";
import { changedValues } from "../src/core/review.ts";
import {
	DocumentSession,
	type HostFiles,
	type Snapshot,
	type WriteResult,
} from "../src/core/session.ts";
import {
	mapLayout,
	type SourceBuffer,
	type Span,
	serialize,
	splitSource,
} from "../src/core/source.ts";
import { checkChange, proseLine, values } from "../src/core/structure.ts";

const sentence = "We used a value of 10 events per predictor [@demo].";
const original = `${sentence}\n\n${sentence}`;
class Fake implements SourceBuffer, HostFiles {
	value = original;
	version = "v1";
	disk = original;
	range: Span | undefined = { from: sentence.length + 2, to: original.length };
	locked = false;
	busy = false;
	writes = 0;
	reads = 0;
	session: DocumentSession;
	constructor(
		base: Snapshot = { source: original, writable: true, etag: "v1" },
	) {
		this.session = new DocumentSession(this, this, base, () => {});
	}
	async read() {
		this.reads++;
		return { source: this.disk, writable: true, etag: this.version };
	}
	async write(source: string, tag: string): Promise<WriteResult> {
		this.writes++;
		if (tag !== this.version)
			return { outcome: "conflict", etag: this.version };
		this.disk = source;
		this.version = `v${this.writes + 1}`;
		return { outcome: "saved", etag: this.version };
	}
	source() {
		return this.value;
	}
	text() {
		return this.value;
	}
	cursor(): number {
		return this.range?.to ?? 0;
	}
	selection() {
		return this.range;
	}
	composing() {
		return this.busy;
	}
	load(s: string) {
		this.value = s;
	}
	protect(locked: boolean) {
		this.locked = locked;
	}
	replace({ from, to }: Span, r: string) {
		this.edit(this.value.slice(0, from) + r + this.value.slice(to));
	}
	reveal() {}
	edit(value: string) {
		this.value = value;
		this.session.onEdit();
	}
	grant(values = false) {
		const review = this.session.review;
		review.share(values);
		const t = review.grant;
		assert.ok(t);
		return {
			target: t.id,
			revision: t.revision,
			replacement: sentence.replace("a value of ", ""),
			reason: "Shorter",
		};
	}
}

test("one exact passage, one proposal, one edit", () => {
	const f = new Fake();
	const r = f.session.review;
	assert.equal(r.context().error, "SHARE_REQUIRED");
	const req = f.grant();
	const context = r.context();
	assert.ok("source" in context);
	assert.equal(context.source, sentence);
	assert.equal(r.reveal(req.target, 1).revealed, req.target);
	assert.equal(new Fake().session.review.propose(req).error, "STALE_REVISION");
	const reply = r.propose(req);
	assert.ok(reply.id);
	assert.equal(r.propose(req).id, reply.id);
	assert.equal(
		r.propose({ ...req, reason: "Different" }).error,
		"ALREADY_REVIEWING",
	);
	assert.equal(f.value, original);
	assert.equal(r.accept(reply.id), "ACCEPTED");
	assert.equal(f.value, `${sentence}\n\n${req.replacement}`);
	assert.equal(r.accept(reply.id), "STALE_REVISION");
	f.edit(original);
	assert.equal(r.propose(req).error, "STALE_REVISION");
	assert.equal(f.session.dirty, false);
});

test("selection changes, lost focus, composition, rejection and value permission", () => {
	const f = new Fake();
	const r = f.session.review;
	const req = f.grant();
	for (const replacement of ["20 events", "10 days", "5 mg", "−10 events"]) {
		assert.equal(
			r.propose({
				...req,
				replacement: sentence.replace("10 events", replacement),
			}).error,
			"PROTECTED_CHANGE",
		);
	}
	assert.equal(
		r.propose({ ...req, replacement: sentence.replace("@demo", "@other") })
			.error,
		"PROTECTED_CHANGE",
	);
	const allowed = {
		...f.grant(true),
		replacement: sentence.replace("10", "20"),
	};
	const result = r.propose(allowed);
	assert.ok(result.id);
	assert.deepEqual(result.afterValues, ["20 events", "[@demo]"]);
	assert.deepEqual(result.changed, {
		before: ["10 events"],
		after: ["20 events"],
	});
	f.busy = true;
	assert.equal(r.accept(result.id), "BUSY");
	f.busy = false;
	f.session.onSelect();
	assert.equal(r.accept(result.id), "STALE_REVISION");
	assert.equal(r.propose(allowed).error, "STALE_REVISION");
	assert.equal(
		r.propose({ ...f.grant(), replacement: allowed.replacement }).error,
		"PROTECTED_CHANGE",
	);
	r.revoke();
	assert.equal(f.value, original);
	f.range = undefined;
	assert.equal(r.context().error, "NO_SELECTION");
});
test("only prose, with intact values", () => {
	for (const doc of [
		"---\ntitle: abc\n---",
		"---\n\ntitle: abc\n---",
		"\n---\ntitle: abc\n---",
		"Text.\n\n---\ntitle: abc\n...",
		"~~~{r}\nabc\n~~~",
		"Costs $5\n~~~{r}\n\nabc\n~~~",
		"| abc |",
		"$$\nabc\n$$",
		"$$x\nabc\ny$$",
		"$$\n\\begin{matrix}\nx\n\\end{matrix}\nabc\n$$",
		"Use \x60x\n<!-- literal -->\nabc\nend\x60 here.",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60$fee\nabc\nx\x60 here.",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60obj$fee\nabc\nx\x60 here.",
		// With the price parsed as math, the tick after fee starts a
		// code span that extends to the opening tick before hello.
		"Cost $5 and $10.\n<!-- note -->\nUse \x60$fee\x60.\nabc\n\x60hello\x60",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60obj$fee\x60.\nabc\n\x60hello\x60",
		"Cost $5 and $10.\n<!-- currency: US$\n\nabc\n-->",
		"Cost $5 and $10.\nUse:$$x\nabc\ny$$.",
		"Cost $5 and $10.\n<pre>\nobj$fee\nabc\n</pre>",
		"Cost $5 and $10.\nUse \x60\x60obj$fee\nabc\nx\x60\x60 here.",
		"Value $x\nUse \x60literal\x60\nabc\nother y$.",
		"Use $\\text{\x60\x60A''}$ and $x +\n\\text{\x60\x60B''} +\nabc\n+ y$.",
		"Use $\\text{\x60\x60A''}$.\nCode \x60\x60X\nabc\nend\x60\x60.",
		"Use $2 \\text{\x60\x60A''}$.\nCode \x60\x60X\nabc\nend\x60\x60.",
		"Use $2 \\text{\x60\x60A''}$และ\nCode \x60\x60X\nabc\nend\x60\x60.",
		"Use $2 \\text{\x60\x60A''}$and code \x60\x60X\nabc\nend\x60\x60.",
		"Use $\\text{\x60\x60A''}$และ\nCode \x60\x60X\nabc\nend\x60\x60.",
		"Use $2 + \\text{\x60\x60A''}$ and $x +\n\\text{\x60\x60B''} +\nabc\n+ y$.",
		"Use $\\text{\x60\x60A''}$.\n$$x\n\\text{\x60\x60B''}\nabc\ny$$.",
		"Use $\\text{\x60\x60A''}$.\n<!-- \x60\x60Text\nabc\n-->",
		"Use $x\nabc\ny$ here.",
		"Inline \x60code\nabc\nx\x60",
		"<!--\nabc\n-->",
		"<!-- first --> <!-- second\nabc\n-->",
		"<!-- first\n--> <!-- second\nabc\n-->",
		"<pre>first\n</pre> <script>\nabc\n</script>",
		"Pay $5.\n<!--\n\nabc\n-->",
		"Pay $5.\n<script>\n\nabc\n</script>",
		"Pay $5.\n\\begin{equation}\n\nabc\n\\end{equation}",
		"Pay $5.\n$$x\n\nabc\ny$$",
		"Text.\n\n---\n# Metadata\ntitle: abc\n---",
		"<script>\nabc\n</script>",
		"\\begin{equation}\nabc\n\\end{equation}",
		"\\[\nabc\n\\]",
		"abc\n---",
		"::: note\nabc\n:::",
		"[@abc]",
		"$abc$",
		"    abc",
		"See [abc](notes.qmd).",
		"See [abc][note].",
		"An {abc} attribute.",
		"An unmatched $abc.",
		"\\input{abc}",
	]) {
		const from = doc.indexOf("abc");
		assert.equal(proseLine(doc, { from, to: from + 3 }), undefined, doc);
	}
	const f = new Fake();
	const req = f.grant(true);
	for (const replacement of [
		"`r 42`",
		"title\n## Section",
		"<script>",
		"  > Quote",
		"![a](b)",
	]) {
		assert.equal(
			f.session.review.propose({ ...req, replacement }).error,
			"UNSAFE_RANGE",
		);
	}
});

test("closed blocks do not prevent sharing subsequent prose", () => {
	for (const block of [
		"---\ntitle: Sample\n---",
		"<!-- previous -->",
		"<!-- one\n--> <!-- two\n-->",
		"::: note\nThe visit cost $5.\n:::\n",
		"Cost $5.\n<!--\nHidden.\n-->",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60$fee\x60.",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60obj$fee\x60.",
		"Cost $5 and $10.\n<!-- currency: US$\n\nabc\n-->",
		"Cost $5 and $10.\nUse:$$x\nabc\ny$$.",
		"Use $\\text{\x60\x60A''}$.",
		"Use $\\text{\x60\x60A''}$ and $x +\n\\text{\x60\x60B''} +\nabc\n+ y$.",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60$fee\nabc\nx\x60 here.",
		"Use \x60<!--\x60 to start a comment.",
		"<pre>\n$draft\n</pre>",
		"$$x\ny$$",
		"$$\n\\begin{matrix}\nx\n\\end{matrix}\nabc\n$$",
		"Use \x60x\n<!-- literal -->\nabc\nend\x60 here.",
		"An $x$ term and a \x60cost$\x60 example.",
		"Use $x$$y$.",
		"~~~{r}\nx <- '$value'\n~~~",
		"\\begin{equation}\nN = 10\n\\end{equation}",
		"Previous.\n\n---\n",
		"Previous.\n\n---\nAfter.\n",
		"Previous.\n\n---\n# Next heading\n",
	]) {
		const doc = `${block}\nText.`;
		assert(proseLine(doc, { from: doc.length - 5, to: doc.length }), doc);
	}
	for (const source of [
		"Use $\\text{\x60\x60Hi''}$.\nText.\nUse $\\text{\x60\x60Bye''}$.",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60$fee\x60.\nText.\n\n\x60hello\x60",
		"Cost $5 and $10.\n<!-- note -->\nUse \x60obj$fee\x60.\nText.\n\n\x60hello\x60",
	]) {
		const from = source.indexOf("Text.");
		assert(proseLine(source, { from, to: from + 5 }), source);
	}
});

test("currency before a comment cannot hide code or consume a later paragraph", () => {
	for (const marker of ["\x60", "\x60\x60"]) {
		const doc = `Cost $5.\n<!-- note -->\nUse ${marker}code\nabc\nx${marker}.\n\nUse $x$.`;
		for (const source of [doc, doc.split("\n\n")[0] ?? ""]) {
			const f = new Fake({ source, etag: "1", writable: true });
			const from = source.indexOf("abc");
			f.range = { from, to: from + 3 };
			assert.equal(f.session.review.share(false).error, "UNSAFE_RANGE");
			assert.equal(checkChange(source, f.range, "xyz", true), "UNSAFE_RANGE");
		}
	}
	for (const tail of ["", "\n\nUse $x$.", "\nUse $x$.", "\n\\$12"]) {
		const source = `Cost $5.\n<!-- note -->\nText.${tail}`;
		const f = new Fake({ source, etag: "1", writable: true });
		const from = source.indexOf("Text.");
		f.range = { from, to: from + 5 };
		const proposal = f.session.review.propose({
			...f.grant(),
			replacement: "Note.",
		});
		assert.ok(proposal.id);
		assert.equal(f.session.review.accept(proposal.id), "ACCEPTED");
		assert.equal(f.value, source.replace("Text.", "Note."));
	}
});

test("wording-only review keeps the decimal point and sign with a fractional value", () => {
	for (const value of [".5 mg", "−.5 mg", ",5 mg", "+.5 mg", "-.5 mg"]) {
		const line = `We used ${value}.`;
		assert.deepEqual(values(line), [value]);
		assert.equal(
			checkChange(line, { from: 0, to: line.length }, "We used 5 mg.", false),
			"PROTECTED_CHANGE",
		);
		assert.equal(
			proseLine(line, { from: line.indexOf("5"), to: line.length }),
			undefined,
		);
	}
});

test("a grant cannot change a protected token outside its span by joining text", () => {
	const line = "We used 10 events.";
	const head = { from: 0, to: line.indexOf("10") };
	assert.equal(checkChange(line, head, "Using ", true), undefined);
	for (const replacement of ["We used 2", "We used −", "We used 1."]) {
		assert.equal(checkChange(line, head, replacement, true), "UNSAFE_RANGE");
	}
	const words = "We included 10 cases.";
	const tail = { from: words.indexOf(" cases"), to: words.length };
	assert.equal(checkChange(words, tail, "0 cases.", true), "UNSAFE_RANGE");
	const measurement = "The measurement was 10 mm thick.";
	const afterUnit = {
		from: measurement.indexOf(" thick"),
		to: measurement.length,
	};
	for (const replacement of ["Hg.", "X.", "ol."])
		assert.equal(
			checkChange(measurement, afterUnit, replacement, true),
			"UNSAFE_RANGE",
		);
	assert.equal(checkChange(measurement, afterUnit, " wide.", true), undefined);
	const both = "Between 10 mm and 20 mm.";
	const middle = { from: both.indexOf(" and"), to: both.indexOf("20") };
	assert.equal(checkChange(both, middle, " through ", true), undefined);
	assert.equal(checkChange(both, middle, " through .", true), "UNSAFE_RANGE");
	assert.equal(proseLine("ab🧪", { from: 2, to: 3 }), undefined);
});
test("BOM, mixed line endings, emoji, no final newline", () => {
	const source = "\uFEFFa\r\n🌅\nผล\rD";
	const { text, layout } = splitSource(source);
	assert.equal(serialize(text, layout), source);
	const changed = mapLayout(layout, [
		{ startLine: 0, endLine: 0, addedBreaks: 1 },
		{ startLine: 2, endLine: 3, addedBreaks: 0 },
	]);
	assert.equal(
		serialize(`x\n${text.replace("\nD", "D")}`, changed),
		"\uFEFFx\r\na\r\n🌅\nผลD",
	);
	assert.throws(() => serialize("lost", layout));
});
test("safe open needs both permission and a version", async () => {
	for (const base of [
		{ source: original, writable: false, etag: "v1" },
		{ source: original, writable: true },
		{ source: original, writable: true, etag: " " },
	]) {
		const f = new Fake(base);
		assert(f.locked);
		assert.equal(await f.session.save(), "READ_ONLY");
		assert.equal(f.writes, 0);
	}
});
test("serialize saves and preserve typing during the write", async () => {
	const f = new Fake();
	const start = Promise.withResolvers<void>();
	const wait = Promise.withResolvers<void>();
	const write = f.write.bind(f);
	const tags: string[] = [];
	f.write = async (source, tag) => {
		tags.push(tag);
		start.resolve();
		await wait.promise;
		return write(source, tag);
	};
	f.edit("one");
	const first = f.session.save();
	await start.promise;
	f.edit("two");
	const second = f.session.save();
	assert.equal(tags.length, 1);
	wait.resolve();
	assert.equal(await first, "NEW_EDITS");
	assert.equal(await second, "SAVED");
	assert.deepEqual(tags, ["v1", "v2"]);
	assert.equal(f.disk, "two");
	assert.equal(f.value, "two");
});
test("a deferred conflict read after undo still requires Compare", async () => {
	const f = new Fake();
	const start = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<WriteResult>();
	f.write = () => {
		start.resolve();
		return reply.promise;
	};
	f.edit("draft");
	const pending = f.session.save();
	await start.promise;
	f.edit(original);
	f.busy = true;
	f.disk = "outside";
	f.version = "v2";
	reply.resolve({ outcome: "conflict", etag: "v2" });
	assert.equal(await pending, "CONFLICT");
	f.busy = false;
	await f.session.onCompositionEnd();
	assert.equal(f.value, original);
	assert.equal(f.session.base.source, original);
	assert.equal(f.session.external?.source, "outside");
	assert.equal(await f.session.save(), "CONFLICT");
});
test("stale write preserves three versions and requires explicit comparison", async () => {
	const f = new Fake();
	f.edit("local");
	f.disk = "other";
	f.version = "v2";
	assert.equal(await f.session.save(), "CONFLICT");
	assert.equal(f.session.external?.source, "other");
	assert.equal(f.value, "local");
	assert.equal(f.session.base.source, original);
	assert.equal(f.disk, "other");
	assert.equal(await f.session.save(), "CONFLICT");
	assert.equal(f.writes, 1);
	const external = f.session.external;
	assert(external);
	f.disk = "newer";
	f.version = "v3";
	await f.session.onUpdate();
	assert.equal(f.session.resolve(external, "keep"), false);
	assert.equal(f.session.resolve(f.session.external, "keep"), true);
	assert(f.session.dirty);
	assert.equal(f.disk, "newer");
	assert.equal(await f.session.save(), "SAVED");
	assert.equal(f.disk, "local");
});
test("host update during save is reconciled before queued save", async () => {
	const f = new Fake();
	const write = f.write.bind(f);
	f.write = async (source, tag) => {
		const result = await write(source, tag);
		f.disk = "outside";
		f.version = "v3";
		f.edit("draft2");
		void f.session.onUpdate();
		return result;
	};
	f.edit("draft1");
	assert.deepEqual(await Promise.all([f.session.save(), f.session.save()]), [
		"CONFLICT",
		"CONFLICT",
	]);
	assert.equal(f.session.external?.source, "outside");
	assert.equal(f.value, "draft2");
	assert.equal(f.writes, 1);
});
test("lost reply, size limit and deletion never cause a blind write", async () => {
	const f = new Fake();
	f.edit("draft");
	const write = f.write.bind(f);
	f.write = async () => ({ outcome: "too-large", maxBytes: 2 });
	assert.equal(await f.session.save(), "TOO_LARGE");
	assert(f.session.dirty);
	f.write = async (s, t) => {
		await write(s, t);
		throw Error("Lost reply");
	};
	assert.equal(await f.session.save(), "UNKNOWN");
	assert.equal(f.session.dirty, false);
	assert.equal(f.writes, 1);
	f.edit("again");
	f.read = async () => {
		throw Error("gone");
	};
	await f.session.onUpdate();
	assert.equal(await f.session.save(), "CONFLICT");
	assert.equal(f.value, "again");
	assert.equal(f.writes, 1);
});
test("no load during composition or after disposal", async () => {
	const f = new Fake();
	f.disk = "other";
	f.version = "v2";
	f.busy = true;
	await f.session.onUpdate();
	assert.equal(f.value, original);
	f.busy = false;
	await f.session.onCompositionEnd();
	assert.equal(f.value, "other");
	const wait = Promise.withResolvers<Required<Snapshot>>();
	f.read = () => wait.promise;
	const update = f.session.onUpdate();
	await Promise.resolve();
	f.session.close();
	wait.resolve({ source: "late", writable: true, etag: "v5" });
	await update;
	assert.equal(f.value, "other");
});

test("value differences preserve repetition, reordering and additions", () => {
	assert.deepEqual(changedValues(["1", "2", "1"], ["1", "1", "2"]), {
		before: ["2", "1"],
		after: ["1", "2"],
	});
	assert.deepEqual(changedValues(["1", "1"], ["1"]), {
		before: ["1"],
		after: [],
	});
	assert.deepEqual(changedValues(["@fig-a"], ["15 mg", "@fig-a"]), {
		before: [],
		after: ["15 mg"],
	});
	assert.deepEqual(changedValues(["1"], ["1"]), { before: [], after: [] });
});
