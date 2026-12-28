/** Exercise a relocated install. This script never reads the live Codex profile. */
import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = resolve(import.meta.dirname, "..");
const executable = process.argv[2] ?? "codex";
const codex = executable.includes("/") ? resolve(executable) : executable;
const temp = await mkdtemp(join(tmpdir(), "qmd-desk-check-"));
const workspace = join(temp, "การทดสอบ local");
const home = join(temp, "home");
const market = join(temp, "market");
const env = {
	HOME: home,
	CODEX_HOME: join(temp, "codex"),
	LANG: "en_US.UTF-8",
	XDG_CONFIG_HOME: join(home, ".config"),
	XDG_DATA_HOME: join(home, ".local/share"),
	XDG_CACHE_HOME: join(home, ".cache"),
	PATH: [dirname(process.execPath), process.env.PATH].join(":"),
};
const cli = (...args) =>
	execFileSync(codex, args, {
		cwd: workspace,
		encoding: "utf8",
		env,
		timeout: 45000,
	});
const pending = new Map();
let seq = 0;
let server;
const rpc = (method, params) =>
	new Promise((resolve, reject) => {
		const id = ++seq;
		const timeout = setTimeout(
			() => reject(Error(`Timeout in ${method}`)),
			30000,
		);
		pending.set(id, (msg) => {
			clearTimeout(timeout);
			pending.delete(id);
			if (msg.error) reject(Error(msg.error.message));
			else resolve(msg.result);
		});
		server.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
	});
async function stopServer() {
	if (server && server.exitCode === null && server.signalCode === null) {
		const exited = once(server, "exit");
		server.stdin.end();
		const kill = setTimeout(() => server.kill("SIGTERM"), 3000);
		await exited;
		clearTimeout(kill);
	}
}
try {
	for (const dir of [workspace, home, market, env.CODEX_HOME])
		await mkdir(dir, { recursive: true });
	const expected = await readFile(
		join(root, "plugins/qmd-desk/dist/editor.html"),
		"utf8",
	);
	for (const path of [".agents/plugins", "plugins/qmd-desk"])
		await cp(join(root, path), join(market, path), { recursive: true });
	const version = cli("--version").trim();
	cli("plugin", "marketplace", "add", market, "--json");
	const key = "qmd-desk@qmd-desk-local";
	const install = JSON.parse(cli("plugin", "add", key, "--json"));
	assert.equal(install.pluginId, key);
	const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
	assert.equal(install.version, pkg.version);
	const cached = install.installedPath;
	for (const name of [
		"plugin.json",
		"mcp.json",
		"skills/quarto-edit/SKILL.md",
		"dist/editor.html",
		"dist/server.cjs",
		"dist/LICENSE",
		"dist/THIRD_PARTY.txt",
	]) {
		const input = await readFile(join(root, "plugins", "qmd-desk", name));
		const installed = await readFile(join(cached, name));
		assert(input.equals(installed), `Cached ${name} differs from the build`);
	}
	// A cached plugin must not resolve its bundles from the development tree.
	await rm(join(market, "plugins/qmd-desk/dist"), { recursive: true });
	server = spawn(codex, ["app-server", "--stdio"], {
		cwd: workspace,
		env,
		stdio: ["pipe", "pipe", "pipe"],
	});
	server.stderr.resume();
	server.on("exit", () => {
		for (const [id, callback] of pending)
			callback({ id, error: { message: "Early server exit" } });
	});
	createInterface({ input: server.stdout }).on("line", (line) => {
		const msg = JSON.parse(line);
		pending.get(msg.id)?.(msg);
	});
	await rpc("initialize", {
		clientInfo: {
			name: "qmd_install",
			version: pkg.version,
			title: "QMD Desk installation test",
		},
	});
	server.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
	// The global inventory can include a plugin that an older thread cannot use.
	// Start a fresh, ephemeral thread in the isolated profile. No model turn runs.
	const { thread } = await rpc("thread/start", {
		cwd: workspace,
		ephemeral: true,
	});
	const threadId = thread.id;
	assert(threadId);
	const { data } = await rpc("mcpServerStatus/list", {
		threadId,
		detail: "full",
	});
	const row = data.find((s) => s.name.includes("qmd-desk"));
	assert(row, `Missing server in ${version}`);
	const tool = row.tools.qmd_open;
	assert(
		tool,
		`Missing file tool in ${version} · ${JSON.stringify(row.toolsError)}`,
	);
	assert.deepEqual(tool._meta["openai/ui"].entrypoints, [
		{ type: "file", extensions: [".qmd"] },
	]);
	assert.deepEqual(Object.keys(row.tools).sort(), [
		"desk_job",
		"desk_recovery",
		"desk_scope",
		"desk_start",
		"qmd_open",
	]);
	for (const entry of Object.values(row.tools))
		assert.deepEqual(entry._meta.ui.visibility, ["app"]);
	const uri = tool._meta.ui.resourceUri;
	const file = { name: "article.qmd", resourceUri: "host-resource://test" };
	const opened = await rpc("mcpServer/tool/call", {
		threadId,
		server: row.name,
		tool: "qmd_open",
		arguments: { file },
	});
	assert.deepEqual(opened.structuredContent, { file });
	const { contents } = await rpc("mcpServer/resource/read", {
		threadId,
		server: row.name,
		uri,
	});
	assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
	assert(
		contents[0].text === expected,
		"The installed HTML must match the build",
	);
	// A second conversation in the same app server must not see the first
	// conversation's in-memory copy, even with the same synthetic file binding.
	const recovery = async (threadId, request) => {
		const result = await rpc("mcpServer/tool/call", {
			threadId,
			server: row.name,
			tool: "desk_recovery",
			arguments: { request },
			_meta: { "openai/resource": { path: join(workspace, file.name) } },
		});
		assert(!result.isError);
		return result.structuredContent;
	};
	const check = { kind: "check" };
	const nextId = randomUUID();
	const draft = { base: "Original", source: "Unsaved" };
	const stored = await recovery(threadId, {
		kind: "write",
		id: null,
		nextId,
		draft,
	});
	assert.deepEqual(stored, { state: "stored", id: nextId });
	assert.deepEqual(await recovery(threadId, check), stored);
	const other = await rpc("thread/start", { cwd: workspace, ephemeral: true });
	assert.notEqual(other.thread.id, threadId);
	assert.deepEqual(await recovery(other.thread.id, check), { state: "empty" });
	assert.deepEqual(await recovery(threadId, check), stored);
	const restored = await recovery(threadId, { kind: "restore", id: nextId });
	assert.equal(restored.state, "restored");
	assert.notEqual(restored.id, nextId);
	assert.deepEqual(restored.draft, draft);
	assert.deepEqual(await recovery(threadId, { kind: "clear", id: nextId }), {
		error: "STALE_COPY",
	});
	assert.deepEqual(
		await recovery(threadId, { kind: "clear", id: restored.id }),
		{ state: "empty" },
	);
	assert.deepEqual(await recovery(threadId, check), { state: "empty" });
	await stopServer();
	assert.equal(
		JSON.parse(cli("plugin", "remove", key, "--json")).pluginId,
		key,
	);
	assert.equal(
		JSON.parse(
			cli("plugin", "marketplace", "remove", "qmd-desk-local", "--json"),
		).marketplaceName,
		"qmd-desk-local",
	);
	assert(!existsSync(cached), "Uninstall left the cached build");
	const settings = join(env.CODEX_HOME, "config.toml");
	if (existsSync(settings))
		assert(
			!(await readFile(settings, "utf8")).includes("qmd-desk"),
			"Uninstall left plugin configuration",
		);
	console.log(
		`PASS ${version} · ${row.pluginId} · fresh thread · .qmd · ${Object.keys(row.tools).length} app-only tools · ${Buffer.byteLength(expected)} verified bytes · ${pkg.version} installed and removed`,
	);
} finally {
	await stopServer();
	await rm(temp, {
		recursive: true,
		force: true,
		maxRetries: 3,
		retryDelay: 150,
	});
}
