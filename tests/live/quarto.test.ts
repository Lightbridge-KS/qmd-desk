import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { appendFile, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { connect, fixture } from "../client.ts";

async function closed(home: string, url: string) {
	for (let i = 0; i < 55; i++) {
		const open = await fetch(url, { signal: AbortSignal.timeout(450) }).then(
			(r) => {
				void r.body?.cancel();
				return true;
			},
			() => false,
		);
		if (!open && (await readdir(join(home, ".qmd-desk-locks"))).length === 0)
			return;
		await wait(160);
	}
	assert.fail("Preview listener or input lock survived");
}

test("real trusted output on a relocated path with spaces and Thai", async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f);
	const listing = await p.finish(await p.start("inspect"));
	assert.deepEqual(
		listing.formats?.map((v) => v.key),
		["html", "docx", "pdf"],
		JSON.stringify(listing),
	);
	for (const format of ["html", "docx"]) {
		const result = await p.finish(await p.start("render", format));
		assert.equal(result.phase, "done", JSON.stringify(result));
		const path = join(f.dir, `article.${format}`);
		assert.equal(result.output, path);
		const data = await readFile(path);
		assert(
			format === "html"
				? data.toString().includes("Field notes")
				: data.toString("ascii", 0, 2) === "PK",
		);
	}
});

test("single execution, independent owners, stale source and graceful stop", async (t) => {
	const f = await fixture(t, "counter");
	// Preserve the installed engines while isolating all writable home directories.
	const R_LIBS = execFileSync(
		"Rscript",
		["--vanilla", "-e", "cat(paste(.libPaths(),collapse=.Platform$path.sep))"],
		{ encoding: "utf8" },
	);
	const a = await connect(t, f, { R_LIBS });
	const b = await connect(t, f);
	const count = async () =>
		(await readFile(join(f.dir, "counter.txt"), "utf8")).trim().split("\n")
			.length;
	const inspect = await a.finish(await a.start("inspect"));
	assert.equal(inspect.phase, "done", JSON.stringify(inspect));
	assert.deepEqual(await readdir(f.dir), ["counter.qmd"]);
	const id = await a.start("preview", "html");
	try {
		const ready = await a.finish(id);
		assert(ready.url, JSON.stringify(ready));
		assert(
			(await (await fetch(ready.url)).text()).includes("Counting executions"),
		);
		assert.equal(await count(), 1);
		const other = await b.finish(await b.start("render", "html"));
		assert.equal(other.error, "BUSY", JSON.stringify(other));
		assert.deepEqual(
			await a.call("desk_job", { owner: b.owner, jobId: id, action: "stop" }),
			{ error: "NO_JOB" },
		);
		await appendFile(f.path, "\nUpdated draft.\n");
		await wait(2300);
		assert(!(await (await fetch(ready.url)).text()).includes("Updated draft."));
		assert.equal(await count(), 1);
		const stop = await a.finish(id, true);
		assert.equal(stop.phase, "stopped", JSON.stringify(stop));
		await closed(f.home, ready.url);
	} finally {
		await a.poll(id, "stop").catch(() => undefined);
	}
});

test("an abrupt stdio server exit leaves no preview listener or lock", async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f);
	const ready = await p.finish(await p.start("preview", "html"));
	assert(ready.url, JSON.stringify(ready));
	const pid = p.transport.pid;
	assert(pid);
	process.kill(pid, "SIGKILL");
	await closed(f.home, ready.url);
});

test("an abandoned tab loses its preview even if the server stays open", {
	timeout: 100000,
}, async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f);
	const id = await p.start("preview", "html");
	try {
		const ready = await p.finish(id);
		assert(ready.url, JSON.stringify(ready));
		await wait(61000);
		await closed(f.home, ready.url);
		const expired = await p.poll(id);
		assert.equal(expired.error, "EXPIRED", JSON.stringify(expired));
		assert.equal((await p.finish(await p.start("inspect"))).phase, "done");
	} finally {
		await p.poll(id, "stop").catch(() => undefined);
	}
});
