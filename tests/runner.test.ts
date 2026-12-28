import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { bind } from "../src/server/binding.ts";
import { QuartoRunner, type Work } from "../src/server/quarto.ts";
import { connect, fixture } from "./client.ts";

const inspect = `#!/bin/sh
if [ "$1" = inspect ]; then
  echo '{"formats":{"docx":{"identifier":{"base-format":"docx"},"pandoc":{}}}}'
  exit 0
fi
`;

test("a changed input or cancellation wins during destination discovery and result verification", async (t) => {
	const f = await fixture(t);
	const original = await readFile(f.path);
	const binding = await bind(f.path);
	await writeFile(
		join(f.home, "quarto"),
		`${inspect}
echo executed > executed
echo 'Output created: article.docx'
`,
		{ mode: 0o700 },
	);
	// This test runs in its own Node test process. The synthetic executable
	// records every attempted launch after inspection.
	const prior = process.env.PATH;
	process.env.PATH = f.home;
	t.after(() => {
		if (prior === undefined) delete process.env.PATH;
		else process.env.PATH = prior;
	});
	for (const stage of ["inspection", "before", "after"]) {
		for (const interrupt of ["edit", "stop"]) {
			await writeFile(f.path, original);
			const work: Work = {
				binding,
				jobId: randomUUID(),
				request: {
					permit: randomUUID(),
					owner: randomUUID(),
					trusted: true,
					digest: createHash("sha256").update(original).digest("hex"),
					kind: stage === "inspection" ? "inspect" : "render",
					format: stage === "inspection" ? undefined : "docx",
				},
			};
			let interrupted = false;
			async function change() {
				if (interrupted) return;
				interrupted = true;
				if (interrupt === "edit") await writeFile(f.path, "New input");
				else runner.cancel();
			}
			const runner = new QuartoRunner(work, () => {}, {
				destinationAllowed: async () => {
					if (stage !== "after") await change();
					return true;
				},
				verify: async () => {
					if (stage === "after") await change();
					return true;
				},
			});
			const result = await runner.run();
			assert(interrupted);
			assert.equal(
				result.error,
				interrupt === "edit" ? "STALE_INPUT" : "STOPPED",
			);
			assert.equal(result.phase, interrupt === "edit" ? "failed" : "stopped");
			assert(!result.output && !result.formats && !result.url);
			assert.equal(
				(await readdir(f.dir)).includes("executed"),
				stage === "after",
			);
		}
	}
});

test("a clipped log cannot stand in for a single diagnostic line", async (t) => {
	const f = await fixture(t);
	const p = await connect(t, f, { PATH: f.home });
	const trace = "Quitting from lines 4-6 [fig-power] (article.qmd)";
	for (const prefix of ["Not a diagnosis: ", `${trace}\n`]) {
		const tail = trace.padEnd(8192, "\n");
		await writeFile(
			join(f.home, "quarto"),
			`${inspect}
printf '%s' '${prefix}${tail}' >&2
exit 1
`,
			{ mode: 0o700 },
		);
		const result = await p.finish(await p.start("render", "docx"));
		assert.equal(result.error, "QUARTO_FAILED");
		assert.equal(result.log, tail);
		assert.equal(result.logTruncated, true);
	}
});
