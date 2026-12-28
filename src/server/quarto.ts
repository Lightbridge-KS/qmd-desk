import { type ChildProcess, execFile, spawn } from "node:child_process";
import { basename, dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify, stripVTControlCharacters } from "node:util";
import type { Failure, Start, State } from "../protocol/jobs.ts";
import { type Binding, matches } from "./binding.ts";
import {
	destinationAllowed,
	fingerprint,
	formats,
	reportedOutput,
	verify,
} from "./outputs.ts";

export type Work = { binding: Binding; jobId: string; request: Start };
export type Result = Omit<State, "jobId">;

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
	try {
		process.kill(-pid, signal);
		return true;
	} catch (e) {
		if (e instanceof Error && "code" in e && e.code === "ESRCH") return false;
		throw e;
	}
}

async function stopGroup(pid: number): Promise<void> {
	if (!signalGroup(pid, "SIGTERM")) return;
	for (let n = 0; n < 20; n++) {
		await wait(60);
		if (!signalGroup(pid, 0)) return;
	}
	signalGroup(pid, "SIGKILL");
	for (let n = 0; n < 20; n++) {
		await wait(60);
		if (!signalGroup(pid, 0)) return;
	}
	throw Error("Process group still running");
}

/** Only an IPv4 loopback listener in the Quarto process group can become a link. */
export async function ownsListener(pid: number, url: string): Promise<boolean> {
	try {
		const u = new URL(url);
		if (
			u.protocol !== "http:" ||
			u.hostname !== "127.0.0.1" ||
			!u.port ||
			u.username ||
			u.password ||
			u.hash ||
			u.search
		)
			return false;
		const { stdout } = await promisify(execFile)(
			"/usr/sbin/lsof",
			[
				"-nP",
				"-a",
				"-g",
				String(pid),
				`-iTCP:${u.port}`,
				"-sTCP:LISTEN",
				"-Fn",
			],
			{ timeout: 2000 },
		);
		return stdout.split("\n").includes(`n127.0.0.1:${u.port}`);
	} catch {
		return false;
	}
}

export class QuartoRunner {
	private active?: ChildProcess;
	private stopping?: Promise<void>;
	private aborted?: Failure;
	private log = "";
	private logTruncated = false;
	private readonly checks: {
		destinationAllowed: typeof destinationAllowed;
		verify: typeof verify;
	};
	private readonly work: Work;
	private readonly notify: (result: Result) => void;
	constructor(
		work: Work,
		notify: (result: Result) => void,
		checks = { destinationAllowed, verify },
	) {
		this.work = work;
		this.checks = checks;
		this.notify = notify;
	}
	cancel(reason: Failure = "STOPPED"): void {
		this.aborted ??= reason;
		this.stopActiveGroup();
	}

	async run(): Promise<Result> {
		const { binding, request } = this.work;
		const file = `./${basename(binding.path)}`;
		try {
			if (!(await this.current())) return this.failure("STALE_INPUT");
			const data = await this.invoke(["inspect", file], "inspect");
			if (!(await this.current())) return this.failure("STALE_INPUT");
			if (data.exit !== 0) return this.failure("QUARTO_FAILED");
			const { available, unavailable } = formats(data.stdout, binding);
			const choices = [];
			for (const f of available) {
				if (await this.checks.destinationAllowed(f.file, binding.root))
					choices.push(f);
				else
					unavailable.push({
						key: f.target.key,
						configured: f.target.configured,
						reason: "destination",
					});
				if (this.aborted) return this.failure(this.aborted);
			}
			if (request.kind === "inspect") {
				if (!(await this.current())) return this.failure("STALE_INPUT");
				return {
					phase: "done",
					formats: choices.map((f) => f.target),
					unavailable,
				};
			}
			const option =
				request.kind === "preview" && !request.format
					? choices.find((f) => f.target.base === "html")
					: choices.find((f) => f.target.key === request.format);
			if (
				!option &&
				unavailable.some(
					(f) => f.key === request.format && f.reason === "destination",
				)
			)
				return this.failure("OUTPUT_UNVERIFIED");
			if (
				!option ||
				(request.kind === "preview" && option.target.base !== "html")
			)
				return this.failure("UNSUPPORTED");
			const before = await fingerprint(option.file);
			const args = [request.kind, file, "--to", option.target.key];
			if (request.kind === "preview")
				args.push(
					"--no-browser",
					"--no-watch-inputs",
					"--host",
					"127.0.0.1",
					"--timeout",
					"120",
				);
			// A save can race destination checks while this worker holds the job lock.
			if (!(await this.current())) return this.failure("STALE_INPUT");
			const { exit } = await this.invoke(args, request.kind);
			if (!(await this.current())) return this.failure("STALE_INPUT");
			if (exit !== 0) return this.failure("QUARTO_FAILED");
			if (request.kind === "preview")
				return {
					phase: "stopped",
					log: this.log,
					logTruncated: this.logTruncated,
				};
			const valid =
				reportedOutput(this.log, binding.path, option.file) &&
				(await this.checks.verify(option.file, binding.root, before));
			// Word verification may wait for a child process. Never publish a
			// result if the input changed or a stop arrived during that wait.
			if (!(await this.current())) return this.failure("STALE_INPUT");
			if (!valid) return this.failure("OUTPUT_UNVERIFIED");
			return {
				phase: "done",
				output: option.file,
				log: this.log,
				logTruncated: this.logTruncated,
			};
		} catch (error) {
			if (!(await this.current())) return this.failure("STALE_INPUT");
			if (!this.aborted)
				this.append(
					error instanceof Error && "code" in error && error.code === "ENOENT"
						? "Quarto could not be started. Check the local PATH."
						: "Could not inspect the article or verify the result.",
				);
			return this.failure("QUARTO_FAILED");
		}
	}

	private async current(): Promise<boolean> {
		const { binding, request } = this.work;
		return (
			!this.aborted && (await matches(binding, request.digest)) && !this.aborted
		);
	}
	private stopActiveGroup(): void {
		if (this.active?.pid && !this.stopping) {
			this.stopping = stopGroup(this.active.pid).catch(() => {
				this.aborted = "CLEANUP_FAILED";
			});
		}
	}
	private failure(error: Failure): Result {
		return {
			phase: this.aborted === "STOPPED" ? "stopped" : "failed",
			error: this.aborted ?? error,
			log: this.log,
			logTruncated: this.logTruncated,
		};
	}
	private append(data: string): void {
		const combined = stripVTControlCharacters(this.log + data);
		if (combined.length > 8192) this.logTruncated = true;
		this.log = combined.slice(-8192).toWellFormed();
	}
	private async invoke(
		args: string[],
		kind: Start["kind"],
	): Promise<{ exit: number | null; stdout: string }> {
		if (this.aborted) throw Error("Cancelled");
		const proc = spawn("quarto", args, {
			cwd: dirname(this.work.binding.path),
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
			shell: false,
		});
		this.active = proc;
		this.notify({ phase: "running" });
		let stdout = "";
		let preview = false;
		let check: Promise<void> | undefined;
		const inspectUrl = (): void => {
			if (kind !== "preview" || check || !proc.pid || preview || this.aborted)
				return;
			const link = this.log.match(
				/Listening on (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)/i,
			)?.[1];
			if (!link) return;
			const pid = proc.pid;
			check = (async () => {
				for (
					let i = 0;
					i < 10 && !this.aborted && proc.exitCode === null;
					i++
				) {
					if (await ownsListener(pid, link)) {
						if (!(await matches(this.work.binding, this.work.request.digest))) {
							this.cancel("STALE_INPUT");
							return;
						}
						if (proc.exitCode === null && !this.aborted) {
							preview = true;
							this.notify({
								phase: "ready",
								url: link,
								log: this.log,
								logTruncated: this.logTruncated,
							});
						}
						return;
					}
					await wait(150);
				}
				if (proc.exitCode === null && !this.aborted)
					this.cancel("OUTPUT_UNVERIFIED");
			})().catch(() => this.cancel("OUTPUT_UNVERIFIED"));
		};
		proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			if (kind === "inspect") {
				if (stdout.length + chunk.length > 16 * 1024 * 1024)
					this.cancel("UNSUPPORTED");
				else stdout += chunk;
			} else {
				this.append(chunk);
				inspectUrl();
			}
		});
		proc.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			this.append(chunk);
			inspectUrl();
		});
		const timeout = setTimeout(
			() => {
				if (!preview) this.cancel("EXPIRED");
			},
			kind === "inspect" ? 45000 : 600000,
		);
		try {
			const exit = await new Promise<number | null>((resolve, reject) => {
				// A project helper can outlive its parent, with or without open
				// pipes. Reap the group before the next command or lock release.
				proc.once("exit", () => this.stopActiveGroup());
				proc.once("error", reject);
				proc.once("close", resolve);
			});
			await check;
			await this.stopping;
			if (kind === "preview" && exit === 0 && !preview && !this.aborted)
				this.aborted = "OUTPUT_UNVERIFIED";
			return { exit, stdout };
		} finally {
			clearTimeout(timeout);
			this.active = undefined;
			this.stopping = undefined;
		}
	}
}
