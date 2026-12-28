import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { mount } from "./browser.mjs";

const manual = async (tab, scope) => {
	await tab.click("More actions");
	await tab.click("Ask Codex");
	await tab.frame.getByLabel("Share from").selectOption(scope);
};
const local = [
	"---",
	"title: Private",
	"---",
	"",
	"## Analysis {#sec-analysis}",
	"",
	"Compare @fig-power with @fig-unknown.",
	"",
	"### Appendix",
	"",
	"\x60\x60\x60{r}",
	"#| label: fig-power",
	"plot(secret_variable)",
	"\x60\x60\x60",
	"",
	"Elsewhere in the article.",
].join("\n");
const invoke = (tab, scope) => tab.tool("qmd_context", { scope });
const handle = (t) => ({ target: t.target, revision: t.revision });

test("a grant discloses reference locations without including their source", async (t) => {
	const tab = await mount(t, { source: local });
	const { editor, frame, page, tool, click, button, state } = tab;
	await frame
		.locator(".cm-foldGutter")
		.locator('[title="Fold line"]')
		.last()
		.click();
	await editor.locator(".cm-foldPlaceholder").first().waitFor();
	await editor.locator(".cm-line").filter({ hasText: "Compare" }).click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	await click("Ask Codex");
	const dialog = frame.getByRole("dialog");
	assert.match(await dialog.innerText(), /Line 7 · Analysis/);
	assert.match(await dialog.innerText(), /@fig-power · chunk at line 12/);
	assert.match(await dialog.innerText(), /@fig-unknown · unverified/);
	for (const scope of ["block", "outline", "selection", "last_job"]) {
		const denied = await invoke(tab, scope);
		assert.equal(denied.error, "SHARE_REQUIRED");
		assert.equal(denied.source, undefined);
	}
	await click("Share selection");
	const ctx = await invoke(tab, "selection");
	assert.equal(ctx.heading, "Analysis");
	assert.equal(ctx.line, 7);
	assert(ctx.canPropose);
	assert.equal(ctx.references[1].status, "unverified");
	assert(
		!JSON.stringify(ctx).match(
			/Appendix|secret_variable|plot|Private|Elsewhere/,
		),
	);
	const chunk = { target: ctx.references[0].target, revision: ctx.revision };
	assert.equal(
		(
			await tool("qmd_propose", {
				...chunk,
				replacement: "Again",
				reason: "No",
			})
		).error,
		"REVEAL_ONLY",
	);
	assert.equal((await tool("qmd_reveal", chunk)).revealed, chunk.target);
	await editor.locator(".target-text").first().waitFor();
	assert.equal(
		(await editor.locator(".target-text").allTextContents()).join(""),
		"#| label: fig-power",
	);
	assert.deepEqual(await invoke(tab, "selection"), ctx);
	const action = {
		...handle(ctx),
		replacement: ctx.source.replace("Compare", "Contrast"),
		reason: "More precise",
	};
	const result = await tool("qmd_propose", action);
	assert(result.id);
	assert.equal((await tool("qmd_propose", action)).id, result.id);
	assert.equal(
		(await tool("qmd_propose", { ...action, reason: "Try again" })).error,
		"ALREADY_REVIEWING",
	);
	await click("Reject");
	assert.equal((await tool("qmd_reveal", chunk)).error, "STALE_REVISION");
	assert(!(await button("Shared").isVisible()));
	assert.equal((await invoke(tab, "status")).dirty, false);
	assert.deepEqual([state.calls, state.writes, state.messages], [[], [], []]);
});

test("the current block uses unsaved text, exposes a single editable line and isolates undo", async (t) => {
	const tab = await mount(t, { source: local });
	const { editor, page, frame, tool, click, state } = tab;
	await editor.getByText("Elsewhere in the article.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" ภาษาไทย 15 mg");
	await manual(tab, "block");
	await click("Share block");
	const ctx = await invoke(tab, "block");
	assert.equal(ctx.source, "Elsewhere in the article. ภาษาไทย 15 mg");
	assert.equal(ctx.heading, "Appendix");
	assert.deepEqual(ctx.protected, ["15 mg"]);
	assert.equal((await invoke(tab, "selection")).error, "NO_SELECTION");
	assert.equal((await invoke(tab, "outline")).error, "SHARE_REQUIRED");
	const action = {
		...handle(ctx),
		reason: "Correct wording",
		replacement: ctx.source.replace("article", "paper"),
	};
	assert.equal(
		(
			await tool("qmd_propose", {
				...action,
				replacement: action.replacement.replace("mg", "kg"),
			})
		).error,
		"PROTECTED_CHANGE",
	);
	assert((await tool("qmd_propose", action)).id);
	await frame.getByText("Suggested edit · Line 16").waitFor();
	await click("Accept");
	assert.match(await editor.innerText(), /paper\. ภาษาไทย 15 mg/);
	await click("More actions");
	await click("Undo");
	assert.match(await editor.innerText(), /article\. ภาษาไทย 15 mg/);
	assert.equal((await tool("qmd_reveal", handle(ctx))).error, "STALE_REVISION");
	assert.equal((await invoke(tab, "status")).shared, false);
	assert.equal(state.disk, local);
});

test("code, multiline blocks and a capped outline are read-only and individually revocable", async (t) => {
	const extra = Array.from(
		{ length: 26 },
		(_, i) => `## Heading ${i}\n\nA paragraph.\n`,
	).join("\n");
	const tab = await mount(t, { source: `${local}\nAnother line.\n\n${extra}` });
	const { editor, frame, tool, click, page, state } = tab;
	await editor
		.locator(".cm-line")
		.filter({ hasText: "secret_variable" })
		.click();
	await manual(tab, "block");
	assert.match(
		await frame.getByRole("dialog").innerText(),
		/Read-only context/,
	);
	await click("Share block");
	const code = await invoke(tab, "block");
	assert.equal(code.source, local.split("\n").slice(10, 14).join("\n"));
	assert(!code.canPropose);
	assert.equal(
		(
			await tool("qmd_propose", {
				...handle(code),
				replacement: "",
				reason: "remove",
			})
		).error,
		"INVALID_INPUT",
	);
	assert.equal(
		(
			await tool("qmd_propose", {
				...handle(code),
				replacement: "other",
				reason: "remove",
			})
		).error,
		"REVEAL_ONLY",
	);
	await click("Shared");
	await click("Stop sharing");
	assert.equal(
		(await tool("qmd_reveal", handle(code))).error,
		"STALE_REVISION",
	);
	await editor.getByText("Another line.").click();
	await manual(tab, "block");
	await click("Share block");
	const para = await invoke(tab, "block");
	assert.equal(para.source, "Elsewhere in the article.\nAnother line.");
	assert(!para.canPropose);
	await editor.focus();
	await page.keyboard.press("ArrowLeft");
	assert.equal((await invoke(tab, "block")).error, "SHARE_REQUIRED");
	await manual(tab, "outline");
	assert.match(await frame.getByRole("dialog").innerText(), /first 24/);
	await click("Share outline");
	const outline = await invoke(tab, "outline");
	assert.equal(outline.outline.length, 24);
	assert(outline.truncated);
	assert(!outline.canPropose);
	assert.equal(outline.source, undefined);
	assert(
		!JSON.stringify(outline).match(
			/Heading 25|secret_variable|paragraph|Elsewhere/,
		),
	);
	const jump = {
		target: outline.outline.at(-1).target,
		revision: outline.revision,
	};
	assert.equal((await tool("qmd_reveal", jump)).revealed, jump.target);
	await editor.locator(".target-text").first().waitFor();
	assert.deepEqual(await invoke(tab, "outline"), outline);
	assert.equal((await invoke(tab, "block")).source, undefined);
	await click("Shared");
	await click("Stop sharing");
	assert.equal((await tool("qmd_reveal", jump)).error, "STALE_REVISION");
	assert.deepEqual([state.calls, state.writes, state.messages], [[], [], []]);
});

test("job sharing is explicit, bounded and separate from local paths and logs", async (t) => {
	const permit = randomUUID();
	const tab = await mount(t, {
		source: local,
		job: async ({ name }) => {
			if (name === "desk_scope")
				return { permit, file: "article.qmd", directory: "/synthetic" };
			if (name === "desk_start")
				return {
					jobId: randomUUID(),
					phase: "failed",
					error: "QUARTO_FAILED",
					log: "private trace /synthetic/secret.txt",
				};
			return { error: "NO_JOB" };
		},
	});
	const { frame, click, editor, page, state } = tab;
	await manual(tab, "last_job");
	await frame.getByText(/No job summary is available/).waitFor();
	await click("Close dialog");
	await click("Render");
	await click("Trust and continue");
	await frame.getByText(/could not complete/).waitFor();
	assert.equal((await invoke(tab, "last_job")).error, "SHARE_REQUIRED");
	await manual(tab, "last_job");
	assert(!/secret|synthetic/.test(await frame.getByRole("dialog").innerText()));
	await click("Share job summary");
	const job = await invoke(tab, "last_job");
	assert.deepEqual(job.job, {
		kind: "inspect",
		phase: "failed",
		error: "QUARTO_FAILED",
		outOfDate: false,
	});
	assert(!/secret|synthetic|trace/.test(JSON.stringify(job)));
	assert(!job.canPropose);
	await editor.getByText("Elsewhere in the article.").click();
	await page.keyboard.insertText("draft");
	assert.equal((await invoke(tab, "last_job")).error, "SHARE_REQUIRED");
	await manual(tab, "last_job");
	await click("Share job summary");
	assert((await invoke(tab, "last_job")).job.outOfDate);
	assert.deepEqual(state.messages, []);
});

test("a pending disclosure expires when the host reloads, without reattaching a similar paragraph", async (t) => {
	const tab = await mount(t, { source: local });
	const { state, click, frame, editor, update, button } = tab;
	await editor.getByText("Elsewhere in the article.").click();
	await manual(tab, "block");
	state.disk = local.replace("Analysis", "Updated heading");
	state.etag = "changed";
	await update();
	await editor
		.getByText(/Updated heading/)
		.first()
		.waitFor();
	await click("Prepare chat draft");
	await frame.getByText(/reviewed context changed/).waitFor();
	assert(!(await button("Shared").isVisible()));
	assert.equal((await invoke(tab, "block")).error, "SHARE_REQUIRED");
	assert.deepEqual(state.messages, []);
});

test("a share prompt never defaults to the whole article when a passage is missing or too large", async (t) => {
	const tab = await mount(t, { source: `# Draft\n\n${"a".repeat(1201)}` });
	const { frame, click, state, button } = tab;
	await manual(tab, "block");
	await frame.getByText(/Move the caret/).waitFor();
	assert(!(await button("Share block").isVisible()));
	await click("Close dialog");
	await tab.editor.locator(".cm-line").last().click();
	await manual(tab, "block");
	await frame.getByText(/1,200/).waitFor();
	assert(!(await button("Prepare chat draft").isVisible()));
	assert(!(await button("Share block").isVisible()));
	assert.deepEqual(state.messages, []);
});

test("a reference requires new permission after cursor movement even if the author returns", async (t) => {
	const tab = await mount(t, { source: local });
	const { editor, click, tool, page, frame } = tab;
	const line = editor.locator(".cm-line").filter({ hasText: "Compare" });
	await line.click();
	await manual(tab, "block");
	await click("Share block");
	const ctx = await invoke(tab, "block");
	const target = { target: ctx.references[0].target, revision: ctx.revision };
	await tab.button("Hide toolbar").focus();
	await page.keyboard.press("Tab");
	assert(await editor.evaluate((node) => node === document.activeElement));
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowLeft");
	await frame.getByText(/Ln 7\s+Col/).waitFor();
	assert.equal((await tool("qmd_reveal", target)).error, "STALE_REVISION");
	assert.equal((await invoke(tab, "block")).error, "SHARE_REQUIRED");
	await manual(tab, "block");
	await click("Share block");
	const fresh = await invoke(tab, "block");
	assert.equal(fresh.source, ctx.source);
	assert.notEqual(fresh.target, ctx.target);
	assert.equal(fresh.revision, ctx.revision);
	await click("Shared");
	await click("Stop sharing");
	await click("Toggle outline");
	await frame
		.getByRole("navigation")
		.getByRole("button", { name: "chunk · fig-power" })
		.click();
	await frame.getByText(/Ln 12/).waitFor();
});

test("a refused start keeps the previous job and a phase change expires the grant", async (t) => {
	const permit = randomUUID(),
		delayed = Promise.withResolvers(),
		started = Promise.withResolvers(),
		complete = Promise.withResolvers();
	let attempts = 0;
	const tab = await mount(t, {
		source: local,
		job: async ({ name, arguments: args }) => {
			if (name === "desk_scope")
				return { permit, file: "article.qmd", directory: "/synthetic" };
			if (name === "desk_start") {
				if (attempts === 1) {
					attempts++;
					started.resolve();
					await delayed.promise;
					return { error: "BUSY" };
				}
				if (args.kind === "inspect")
					return {
						jobId: randomUUID(),
						phase: "done",
						formats: [{ base: "html", key: "html" }],
					};
				if (++attempts === 1)
					return {
						jobId: randomUUID(),
						phase: "done",
						output: "/synthetic/article.html",
					};
				return { jobId: randomUUID(), phase: "running" };
			}
			if (name === "desk_job") {
				await complete.promise;
				return { jobId: args.jobId, phase: "stopped" };
			}
			return { error: "NO_JOB" };
		},
	});
	const { click, frame } = tab;
	await click("Render");
	await click("Trust and continue");
	await frame.getByText(/Created article.html/).waitFor();
	await manual(tab, "last_job");
	await click("Share job summary");
	const previous = await invoke(tab, "last_job");
	assert.equal(previous.job.phase, "done");
	await click("Render");
	await started.promise;
	assert.deepEqual(await invoke(tab, "last_job"), previous);
	delayed.resolve();
	await frame.getByText(/owns this input/).waitFor();
	assert.deepEqual(await invoke(tab, "last_job"), previous);
	await click("Render");
	await frame.getByText("Rendering…").waitFor();
	assert.equal((await invoke(tab, "last_job")).error, "SHARE_REQUIRED");
	await manual(tab, "last_job");
	await click("Share job summary");
	assert.equal((await invoke(tab, "last_job")).job.phase, "running");
	complete.resolve();
	await frame.getByText("Stopped", { exact: true }).waitFor();
	assert.equal((await invoke(tab, "last_job")).error, "SHARE_REQUIRED");
});

test("a lost job status cannot imply a safe retry", async (t) => {
	const permit = randomUUID();
	const tab = await mount(t, {
		job: async ({ name }) => {
			if (name === "desk_scope")
				return { permit, file: "article.qmd", directory: "/synthetic" };
			if (name === "desk_start")
				return { jobId: randomUUID(), phase: "running" };
			return { error: "NO_JOB" };
		},
	});
	const { click, frame } = tab;
	await click("Render");
	await click("Trust and continue");
	await frame.getByText(/This job is no longer available/).waitFor();
	await manual(tab, "last_job");
	await frame.getByText(/No job summary is available/).waitFor();
	assert.equal((await invoke(tab, "last_job")).error, "SHARE_REQUIRED");
});

test("returning to a passage keeps typing there and an intentional first-line click still works", async (t) => {
	const tab = await mount(t, { source: local });
	const { editor, click, frame, page } = tab;
	await editor.locator(".cm-line").filter({ hasText: "Compare" }).click();
	await page.keyboard.press("End");
	await manual(tab, "block");
	await click("Share block");
	await tab.button("Hide toolbar").focus();
	await page.keyboard.press("Tab");
	await page.keyboard.insertText(" Checked.");
	await editor
		.getByText(/@fig-unknown\. Checked\./)
		.first()
		.waitFor();
	assert.equal((await invoke(tab, "block")).error, "SHARE_REQUIRED");
	await manual(tab, "block");
	await click("Share block");
	await editor
		.locator(".cm-line")
		.first()
		.click({ position: { x: 1, y: 9 } });
	await frame.getByText(/Ln 1\s+Col 1$/).waitFor();
	await page.keyboard.insertText("Test");
	assert.match(await editor.innerText(), /^Test---/);
	assert.deepEqual(tab.state.writes, []);
});
