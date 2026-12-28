import { lockInput } from "./lock.ts";
import { QuartoRunner, type Result, type Work } from "./quarto.ts";

// A separate IPC child can still reap Quarto after an abrupt stdio server exit.
// Desktop must renew the lease while the file tab still owns a running job.
export function supervise(): void {
	if (!process.send) throw Error("Missing IPC parent");
	const send = (result: Result) => {
		if (process.connected) process.send?.(result, () => {});
	};
	let runner: QuartoRunner | undefined;
	let disconnected = false;
	const stop = () => {
		disconnected = true;
		runner?.cancel();
	};
	process.once("disconnect", stop);
	process.once("SIGTERM", stop);
	process.once("SIGINT", stop);
	const lease = setTimeout(() => runner?.cancel("EXPIRED"), 60000);
	process.once("message", async (work: Work) => {
		runner = new QuartoRunner(work, send);
		process.on("message", (msg) => {
			if (msg === "stop") stop();
			else if (msg === "poll") lease.refresh();
		});
		if (disconnected) stop();
		let result: Result = { phase: "failed", error: "BUSY" };
		try {
			const unlock = await lockInput(work.binding.path);
			try {
				result = await runner.run();
			} finally {
				// A lock without a verified process exit is safer than concurrent output.
				if (result.error !== "CLEANUP_FAILED") await unlock();
			}
		} catch (error) {
			if (
				!(error instanceof Error && "code" in error && error.code === "EEXIST")
			)
				result = { phase: "failed", error: "CLEANUP_FAILED" };
		} finally {
			clearTimeout(lease);
			send(result);
			if (process.connected) process.disconnect();
		}
	});
	lease.unref();
}
