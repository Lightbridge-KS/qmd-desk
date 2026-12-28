import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { mount } from "./browser.mjs";

const journal = { base: "docx", key: "journal-docx", configured: true };
const html = { base: "html", key: "html", configured: true };
const plain = { base: "docx", key: "docx", configured: false };
const unavailable = [
	{ key: "revealjs", reason: "format", configured: true },
	{ key: "pdf", reason: "destination", configured: false },
];

function job(start) {
	const permit = randomUUID();
	return async ({ name, arguments: args }) => {
		if (name === "desk_scope")
			return { directory: "/synthetic", file: "article.qmd", permit };
		if (name === "desk_start")
			return { jobId: randomUUID(), ...(await start(args)) };
		return { error: "NO_JOB" };
	};
}

test("Render keeps the exact last success, falls back after removal and separates unsupported targets", async (t) => {
	let formats = [journal, html, plain];
	const calls = [];
	const { click, frame, page, button, state } = await mount(t, {
		browser: { viewport: { width: 336, height: 560 } },
		job: job((args) => {
			if (args.kind === "inspect")
				return { phase: "done", formats, unavailable };
			calls.push(args.format);
			return {
				phase: "done",
				output: `/synthetic/${args.format}${args.format === "html" ? ".html" : ".docx"}`,
			};
		}),
	});
	await click("Render formats");
	await click("Trust and continue");
	const group = frame.getByRole("group", { name: "Render format" });
	await group.getByText("Document formats").waitFor();
	const items = await group.innerText();
	for (const item of [
		"revealjs · Unsupported format",
		"pdf · Unverified destination",
		"Other formats",
	])
		assert(items.includes(item));
	assert(
		items.indexOf("revealjs · Unsupported format") <
			items.indexOf("Other formats"),
	);
	assert(
		items.indexOf("Other formats") <
			items.indexOf("pdf · Unverified destination"),
	);
	assert(items.indexOf("Other formats") < items.indexOf("Word · docx"));
	assert.equal(
		await group.evaluate((n) => n.scrollWidth <= n.clientWidth),
		true,
	);
	await page.keyboard.press("ArrowDown");
	assert(
		await button("Word · journal-docx").evaluate(
			(n) => n === document.activeElement,
		),
	);
	await page.keyboard.press("Enter");
	await frame.getByText("Created journal-docx.docx").waitFor();
	assert.match(await button("Render").getAttribute("title"), /journal-docx/);
	formats = [html, journal, plain];
	await click("Dismiss job");
	await click("Render");
	await frame.getByText("Created journal-docx.docx").waitFor();
	formats = [html, plain];
	await click("Render");
	await frame.getByText("Created html.html").waitFor();
	await click("Render formats");
	await click("Word · docx");
	await frame.getByText("Created docx.docx").waitFor();
	assert.deepEqual(calls, ["journal-docx", "journal-docx", "html", "docx"]);
	assert.deepEqual(state.writes, []);
});
test("Render does not silently replace unsupported document formats with a plain writer", async (t) => {
	const { click, button, state, frame, page } = await mount(t, {
		job: job(() => ({ phase: "done", formats: [plain], unavailable })),
	});
	await click("Render");
	await click("Trust and continue");
	await button("Word · docx").waitFor();
	assert(
		(
			await frame.getByRole("group", { name: "Render format" }).innerText()
		).includes("Unsupported format"),
	);
	await page.keyboard.press("Escape");
	assert.deepEqual(
		state.calls
			.filter((c) => c.name === "desk_start")
			.map((c) => c.arguments.kind),
		["inspect"],
	);
});
test("a mapped failure reveals only a confirmed chunk and stops doing so after a change", async (t) => {
	const source = [
		"# Failure",
		"",
		"~~~{r}",
		"#| label: fig-power",
		"stop('private')",
		"~~~",
		"",
		"End.",
	].join("\n");
	const { click, button, frame, page, editor, tool } = await mount(t, {
		browser: { viewport: { width: 336, height: 560 } },
		source,
		job: job(({ kind }) =>
			kind === "inspect"
				? { phase: "done", formats: [html] }
				: {
						phase: "failed",
						error: "QUARTO_FAILED",
						log: "Quitting from lines 4-6 [fig-power] (article.qmd)\nprivate trace /synthetic/error.log",
					},
		),
	});
	await click("Render");
	await click("Trust and continue");
	await frame.getByText(/could not complete/).waitFor();
	assert(
		await frame
			.locator("#jobText")
			.evaluate(
				(n) =>
					n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight,
			),
	);
	await click("Show log");
	await frame.getByText(/Check the R chunk/).waitFor();
	await click("Go to fig-power · Line 4");
	await page.setViewportSize({ width: 870, height: 560 });
	await frame.getByText(/Ln 4/).waitFor();
	const share = async () => {
		await click("More actions");
		await click("Ask Codex");
		await frame.getByLabel("Share from").selectOption("last_job");
		const screen = await frame.getByRole("dialog").innerText();
		assert(!screen.match(/private|synthetic/));
		await click("Share job summary");
		return tool("qmd_context", { scope: "last_job" });
	};
	const data = await share();
	assert(!JSON.stringify(data).match(/private|synthetic|stop\(|error\.log/));
	assert.equal(data.job.diagnostic.label, "fig-power");
	const dest = data.job.diagnostic.location;
	assert.equal(dest.line, 4);
	const handle = { target: dest.target, revision: data.revision };
	assert.equal((await tool("qmd_reveal", handle)).revealed, dest.target);
	assert.equal(
		(await tool("qmd_propose", { ...handle, reason: "No", replacement: "no" }))
			.error,
		"REVEAL_ONLY",
	);
	await editor.getByText("End.").click();
	await page.keyboard.insertText("Edited ");
	assert.equal((await tool("qmd_reveal", handle)).error, "STALE_REVISION");
	await click("Show log");
	assert(!(await button("Go to fig-power · Line 4").isVisible()));
	await click("Close dialog");
	const stale = (await share()).job;
	assert(stale.outOfDate);
	assert.deepEqual(stale.diagnostic, { code: "KNITR_FAILURE" });
});

test("a partial knitr log never links to a chunk or shares its location", async (t) => {
	const { click, frame, button, tool } = await mount(t, {
		source: "# Results\n\n~~~{r}\n#| label: fig-power\nstop('test')\n~~~",
		job: job(({ kind }) =>
			kind === "inspect"
				? { phase: "done", formats: [html] }
				: {
						phase: "failed",
						error: "QUARTO_FAILED",
						logTruncated: true,
						log: "Quitting from lines 4-6 [fig-power] (article.qmd)".padEnd(
							8192,
							"\n",
						),
					},
		),
	});
	await click("Render");
	await click("Trust and continue");
	await click("Show log");
	await frame.getByText(/needs a complete log/).waitFor();
	assert(!(await button("Go to fig-power · Line 4").isVisible()));
	await click("Close dialog");
	await click("More actions");
	await click("Ask Codex");
	await frame.getByLabel("Share from").selectOption("last_job");
	await click("Share job summary");
	const ctx = await tool("qmd_context", { scope: "last_job" });
	assert.deepEqual(ctx.job.diagnostic, { code: "KNITR_FAILURE" });
});

test("a cancelled render cannot publish a late success link", {
	timeout: 15000,
}, async (t) => {
	const jobId = randomUUID();
	const poll = Promise.withResolvers();
	const release = Promise.withResolvers();
	const { click, frame, button } = await mount(t, {
		job: async ({ name, arguments: args }) => {
			if (name === "desk_scope")
				return {
					permit: randomUUID(),
					file: "article.qmd",
					directory: "/synthetic",
				};
			if (name === "desk_start")
				return args.kind === "inspect"
					? { jobId: randomUUID(), phase: "done", formats: [html] }
					: { jobId, phase: "running" };
			if (args.action === "status") {
				poll.resolve();
				await release.promise;
			}
			return { jobId, phase: "done", output: "/synthetic/article.html" };
		},
	});
	await click("Render");
	await click("Trust and continue");
	await poll.promise;
	await click("Cancel");
	release.resolve();
	await frame.getByText("Stopped", { exact: true }).waitFor();
	assert(!(await button("Open output").isVisible()));
});
