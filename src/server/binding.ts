import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, extname, isAbsolute, join } from "node:path";

export type Binding = { path: string; root: string };
async function exists(file: string): Promise<boolean> {
	try {
		await lstat(file);
		return true;
	} catch (e) {
		if (e instanceof Error && "code" in e && e.code === "ENOENT") return false;
		throw e;
	}
}

export async function bind(input: string | undefined): Promise<Binding> {
	if (
		!input ||
		!isAbsolute(input) ||
		extname(input) !== ".qmd" ||
		!(await lstat(input)).isFile()
	)
		throw Error("No article");
	const path = await realpath(input);
	let root = dirname(path);
	while (true) {
		for (const name of ["_quarto.yml", "_quarto.yaml"]) {
			if (await exists(join(root, name))) return { path, root };
		}
		if (dirname(root) === root) break;
		root = dirname(root);
	}
	return { path, root: dirname(path) };
}

export async function matches(
	binding: Binding,
	digest: string,
): Promise<boolean> {
	try {
		const current = await bind(binding.path);
		if (current.path !== binding.path || current.root !== binding.root)
			return false;
		const handle = await open(
			binding.path,
			constants.O_RDONLY | constants.O_NOFOLLOW,
		);
		try {
			const hash = createHash("sha256");
			for await (const bytes of handle.createReadStream({ autoClose: false }))
				hash.update(bytes);
			return hash.digest("hex") === digest;
		} finally {
			await handle.close();
		}
	} catch {
		return false;
	}
}
