import { type ChildProcess, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import {
	type JobCommand,
	type JobReply,
	jobState,
	type Scope,
	type Start,
	type State,
	terminal,
} from "../protocol/jobs.ts";
import { type Binding, bind } from "./binding.ts";
import type { Work } from "./quarto.ts";

type Grant = { binding: Binding; permit: string };
type Entry = { owner: string; path: string; child: ChildProcess; state: State };

export class JobCoordinator {
	private grants = new Map<string, Grant>();
	private jobs = new Map<string, Entry>();
	private readonly workerFile: string;
	constructor(workerFile: string) {
		this.workerFile = workerFile;
	}
	async scope(owner: string, path?: string): Promise<Scope> {
		const binding = await bind(path).catch(() => undefined);
		if (!binding) return { error: "NO_BINDING" };
		const grant = this.grants.get(owner);
		if (
			grant &&
			grant.binding.path === binding.path &&
			grant.binding.root === binding.root
		)
			return {
				directory: binding.root,
				file: basename(binding.path),
				permit: grant.permit,
			};
		const permit = randomUUID();
		if (this.grants.size >= 128)
			this.grants.delete(this.grants.keys().next().value ?? "");
		this.grants.set(owner, { binding, permit });
		return { directory: binding.root, file: basename(binding.path), permit };
	}

	async start(request: Start, path?: string): Promise<JobReply> {
		const binding = await bind(path).catch(() => undefined);
		if (!binding) return { error: "NO_BINDING" };
		const grant = this.grants.get(request.owner);
		if (
			!request.trusted ||
			!grant ||
			grant.permit !== request.permit ||
			grant.binding.path !== binding.path ||
			grant.binding.root !== binding.root
		)
			return { error: "TRUST_REQUIRED" };
		if (
			(request.kind === "inspect" && request.format) ||
			(request.kind === "render" && !request.format)
		)
			return { error: "UNSUPPORTED" };
		for (const entry of this.jobs.values()) {
			if (
				!terminal(entry.state.phase) &&
				(entry.path === binding.path || entry.owner === request.owner)
			)
				return { error: "BUSY" };
		}
		const jobId = randomUUID();
		const child = fork(this.workerFile, ["--worker"], {
			stdio: ["ignore", "ignore", "inherit", "ipc"],
			execArgv: [],
		});
		const entry: Entry = {
			child,
			path: binding.path,
			owner: request.owner,
			state: { jobId, phase: "starting" },
		};
		this.jobs.set(jobId, entry);
		const finish = () => {
			if (!terminal(entry.state.phase))
				entry.state = { jobId, phase: "failed", error: "CLEANUP_FAILED" };
			setTimeout(() => this.jobs.delete(jobId), 120000).unref();
		};
		child.on("message", (payload) => {
			if (terminal(entry.state.phase)) return;
			const next = jobState.safeParse({
				...(typeof payload === "object" ? payload : {}),
				jobId,
			});
			if (next.success) entry.state = next.data;
		});
		child.once("error", finish);
		child.once("exit", finish);
		child.send({ binding, request, jobId } satisfies Work);
		return entry.state;
	}
	async control(command: JobCommand, path?: string): Promise<JobReply> {
		const entry = this.jobs.get(command.jobId);
		if (!entry || entry.owner !== command.owner) return { error: "NO_JOB" };
		if (
			!path ||
			(path !== entry.path &&
				(await bind(path).catch(() => undefined))?.path !== entry.path)
		)
			return { error: "NO_BINDING" };
		if (entry.child.connected && !terminal(entry.state.phase))
			entry.child.send(command.action === "stop" ? "stop" : "poll", () => {});
		return entry.state;
	}
	close(): void {
		for (const { child } of this.jobs.values())
			if (child.connected) child.disconnect();
		this.grants.clear();
	}
}
