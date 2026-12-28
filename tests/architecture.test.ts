import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

test("the blocking reporter rejects type-only, dynamic and Node imports in the editor", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "qmd-boundaries-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const run = () =>
		spawnSync(
			resolve("node_modules/.bin/depcruise"),
			[
				"--config",
				resolve(".dependency-cruiser.cjs"),
				"--output-type",
				"err",
				"src",
			],
			{ cwd: dir, encoding: "utf8" },
		);
	for (const side of ["editor", "server", "core"])
		await mkdir(join(dir, "src", side), { recursive: true });
	for (const src of ["core", "server"])
		await writeFile(
			join(dir, "src", src, "model.ts"),
			"export type Model = string;",
		);
	const file = join(dir, "src/editor/main.ts");
	await writeFile(file, 'export type {Model} from "../core/model.ts";');
	const pass = run();
	assert.equal(pass.status, 0, pass.stderr + pass.stdout);
	await writeFile(
		file,
		'export type {Model} from "../server/model.ts"; import("node:fs");',
	);
	const fail = run();
	assert.notEqual(fail.status, 0);
	assert.match(fail.stdout + fail.stderr, /not-in-allowed.*server\/model/);
	assert.match(fail.stdout + fail.stderr, /not-in-allowed.*fs/);
});
