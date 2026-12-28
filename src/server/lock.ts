import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** One local owner across independent desktop servers. Uncertain locks fail closed. */
export async function lockInput(
	path: string,
	directory = join(homedir(), ".qmd-desk-locks"),
): Promise<() => Promise<void>> {
	await mkdir(directory, { recursive: true, mode: 0o700 });
	const state = await lstat(directory);
	if (
		!state.isDirectory() ||
		state.uid !== process.getuid?.() ||
		(state.mode & 0o077) !== 0
	)
		throw Error("Unsafe lock directory");
	const file = join(
		directory,
		`${createHash("sha256").update(path).digest("hex")}.lock`,
	);
	const identity = JSON.stringify({ pid: process.pid, token: randomUUID() });
	const handle = await open(file, "wx", 0o600);
	try {
		await handle.writeFile(identity);
	} finally {
		await handle.close();
	}
	return async () => {
		if ((await readFile(file, "utf8")) !== identity)
			throw Error("Input owner changed");
		await unlink(file);
	};
}
