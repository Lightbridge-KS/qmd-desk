import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
	jobReply,
	type Start,
	type State,
	scopeReply,
	terminal,
} from "../src/protocol/jobs.ts";

// Isolate writable home directories but locate the installed R packages.
export function rLibraries(): string {
	return execFileSync(
		"Rscript",
		["--vanilla", "-e", "cat(paste(.libPaths(),collapse=.Platform$path.sep))"],
		{ encoding: "utf8" },
	);
}

export async function fixture(
	t: TestContext,
	name = "article",
): Promise<{ home: string; path: string; server: string; dir: string }> {
	const home = await realpath(await mkdtemp(join(tmpdir(), "qmd-test-")));
	t.after(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
	const dir = join(home, "ตัวอย่าง study");
	await mkdir(dir);
	const path = join(dir, `${name}.qmd`);
	await cp(resolve("tests/fixtures", `${name}.qmd`), path);
	await cp(resolve("plugins/qmd-desk"), join(home, "moved plugin"), {
		recursive: true,
	});
	const server = join(home, "moved plugin", "dist/server.cjs");
	return { path, home, dir, server };
}

export async function connect(
	t: TestContext,
	source: Awaited<ReturnType<typeof fixture>>,
	env: Record<string, string> = {},
) {
	const client = new Client({ name: "qmd_test", version: "0.1.0" });
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [source.server],
		cwd: source.home,
		env: {
			HOME: source.home,
			PATH: process.env.PATH ?? "/usr/bin:/bin",
			LANG: "en_US.UTF-8",
			...env,
		},
	});
	await client.connect(transport);
	t.after(() => client.close());
	const owner = randomUUID();
	const call = async (
		name: string,
		args: Record<string, unknown>,
		path: string | null = source.path,
	) => {
		const result = await client.callTool({
			name,
			arguments: args,
			...(path ? { _meta: { "openai/resource": { path } } } : {}),
		});
		assert(!result.isError, JSON.stringify(result.content));
		return result.structuredContent;
	};
	const scope = async () => {
		const reply = scopeReply.parse(await call("desk_scope", { owner }));
		if ("error" in reply) throw Error(reply.error);
		return reply.permit;
	};
	const digest = async () =>
		createHash("sha256")
			.update(await readFile(source.path))
			.digest("hex");
	const start = async (
		kind: Start["kind"],
		format?: string,
		expected?: string,
	) => {
		const permit = await scope();
		const item = jobReply.parse(
			await call("desk_start", {
				owner,
				kind,
				permit,
				format,
				trusted: true,
				digest: expected ?? (await digest()),
			}),
		);
		if (!("jobId" in item)) throw Error(JSON.stringify(item));
		return item.jobId;
	};
	const poll = async (
		jobId: string,
		action: "status" | "stop" = "status",
	): Promise<State> => {
		const item = jobReply.parse(
			await call("desk_job", { owner, jobId, action }),
		);
		if (!("jobId" in item)) throw Error(JSON.stringify(item));
		return item;
	};
	const finish = async (jobId: string, stop = false) => {
		if (stop) await poll(jobId, "stop");
		for (let i = 0; i < 360; i++) {
			const item = await poll(jobId);
			if (terminal(item.phase) || (!stop && item.phase === "ready"))
				return item;
			await wait(175);
		}
		throw Error("Job timed out");
	};
	return { start, poll, finish, call, scope, client, transport, digest, owner };
}
