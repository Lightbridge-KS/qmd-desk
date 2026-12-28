import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { recoveryReply } from "../src/protocol/recovery.ts";
import { connect, fixture } from "./client.ts";

test("recovery requires the bound file, current copy and same server process", async (t) => {
	const f = await fixture(t);
	const a = await connect(t, f, { PATH: f.home });
	const b = await connect(t, f, { PATH: f.home });
	const base = await readFile(f.path, "utf8");
	const draft = { base, source: `${base}ฉบับร่าง 📝` };
	const write = { kind: "write", id: null, nextId: randomUUID(), draft };
	const send = async (
		request: Record<string, unknown>,
		path: string | null = f.path,
	) => recoveryReply.parse(await a.call("desk_recovery", { request }, path));
	const check = { kind: "check" };
	const empty = { state: "empty" };
	const stale = { error: "STALE_COPY" };
	assert.deepEqual(await send(write, null), { error: "NO_BINDING" });
	assert.deepEqual(await send(check), empty);
	const first = await send(write);
	assert("state" in first && first.state === "stored");
	assert.equal(first.id, write.nextId);
	assert.deepEqual(await send({ ...write, id: first.id }), stale);
	assert.deepEqual(await send(check), { state: "stored", id: first.id });
	assert.deepEqual(await send(check, join(f.dir, "other.qmd")), empty);
	assert.deepEqual(await b.call("desk_recovery", { request: check }), empty);
	assert.deepEqual(await send(write), stale);
	assert.deepEqual(await send({ kind: "restore", id: randomUUID() }), stale);
	const claim = { kind: "restore", id: first.id };
	const restored = await send(claim);
	assert("state" in restored && restored.state === "restored");
	assert.deepEqual(restored.draft, draft);
	assert.notEqual(restored.id, first.id);
	assert.deepEqual(await send(claim), stale);
	assert.deepEqual(await send({ ...write, id: first.id }), stale);
	assert.deepEqual(await send({ kind: "clear", id: first.id }), stale);
	assert.deepEqual(await send({ kind: "clear", id: restored.id }), empty);
	assert.deepEqual(await send(check), empty);
	assert.equal(await readFile(f.path, "utf8"), base);
	assert.deepEqual(await readdir(f.dir), ["article.qmd"]);
});
