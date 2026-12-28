import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { mount, sentence, source } from "./browser.mjs";

test("built editor preserves values, stages only the selected occurrence, and isolates undo", async (t) => {
	const { page, editor, frame, button, click, tool, select, state } =
		await mount(t);
	assert.equal(await editor.getByText(sentence, { exact: true }).count(), 2);
	assert.equal(await button("Save").isEnabled(), false);
	await select();
	assert.equal(
		(await tool("qmd_context", { scope: "selection" })).error,
		"SHARE_REQUIRED",
	);
	await click("Ask Codex");
	await click("Share selection");
	const ctx = await tool("qmd_context", { scope: "selection" });
	assert.equal(ctx.source, sentence);
	const handle = { target: ctx.target, revision: ctx.revision };
	const revised = sentence.replace("a value of ", "");
	const args = { ...handle, replacement: revised, reason: "Shorter" };
	assert.equal(
		(
			await tool("qmd_propose", {
				...args,
				replacement: revised.replace("10", "20"),
			})
		).error,
		"PROTECTED_CHANGE",
	);
	assert.equal((await tool("qmd_reveal", handle)).revealed, ctx.target);
	const one = await tool("qmd_propose", args);
	assert(one.id);
	assert.equal((await tool("qmd_propose", args)).id, one.id);
	assert.equal(await editor.getByText(sentence, { exact: true }).count(), 2);
	const line = source.split("\n").lastIndexOf(sentence) + 1;
	await frame.getByText(`Suggested edit · Line ${line}`).waitFor();
	await frame.locator(".cm-selectionBackground").first().waitFor();
	await page.screenshot({ path: "test-results/review.png" });
	await click("Accept");
	assert.equal(await editor.getByText(sentence, { exact: true }).count(), 1);
	const text = await editor.innerText();
	assert(text.indexOf(sentence) < text.indexOf(revised));
	await click("More actions");
	await click("Undo");
	assert.equal(await editor.getByText(sentence, { exact: true }).count(), 2);
	assert.equal((await tool("qmd_propose", args)).error, "STALE_REVISION");
	await select();
	await click("Ask Codex");
	await frame.getByLabel("Allow value changes").check();
	await click("Share selection");
	const allowed = await tool("qmd_context", { scope: "selection" });
	const next = await tool("qmd_propose", {
		...args,
		target: allowed.target,
		revision: allowed.revision,
		replacement: revised.replace("10", "20"),
	});
	assert(next.id);
	assert((await frame.locator("#values").innerText()).includes("20 events"));
	await editor.getByText(sentence, { exact: true }).first().click();
	assert.equal(await button("Accept").isVisible(), false);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.calls, []);
	assert.deepEqual(state.messages, []);
});

test("display switches, Unicode, draft insertion and conditional save", async (t) => {
	const input = `\uFEFF${source.replaceAll("\n", "\r\n")}\nภาษาไทย 🧪\rFinal`;
	const { frame, editor, page, click, button, select, state } = await mount(t, {
		source: input,
		download: true,
	});
	for (let n = 0; n < 3; n++) {
		await click("Visual");
		await click("Source");
	}
	assert(!(await button("Save").isEnabled()));
	assert.deepEqual(state.calls, []);
	await select();
	await click("Ask Codex");
	await click("Prepare chat draft");
	await frame.getByText("Review the draft in chat before sending.").waitFor();
	assert.equal(state.messages.length, 1);
	assert.deepEqual(state.messages[0]._meta["openai/message"], {
		target: "active",
		send: false,
	});
	await editor.getByText("Final", { exact: true }).click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" assent");
	await click("Save");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	assert.equal(state.disk, `${input} assent`);
	assert.equal(state.writes[0].ifMatch, "v1");
	await click("More actions");
	await click("Export draft");
	await frame
		.getByText("Draft exported. The original file is unchanged.")
		.waitFor();
	assert.equal(
		Buffer.from(
			state.downloads[0].contents[0].resource.blob,
			"base64",
		).toString(),
		state.disk,
	);
	assert.deepEqual(state.calls, []);
});

test("external conflict, copy fallback, no automatic retries or executable actions", async (t) => {
	const { frame, page, editor, state, click, button, select, update } =
		await mount(t, { message: false });
	await select();
	await click("Ask Codex");
	await click("Prepare chat draft");
	assert.equal(
		await frame.getByRole("textbox", { name: "Copy the excerpt" }).inputValue(),
		sentence,
	);
	await click("Close dialog");
	await editor.getByText(sentence, { exact: true }).first().click();
	await page.keyboard.insertText("local");
	state.etag = "elsewhere";
	state.disk = "external";
	await click("Save");
	await button("Compare").waitFor({ state: "visible" });
	await click("Compare");
	assert((await frame.locator("#content").innerText()).includes("external"));
	await click("Close dialog");
	await click("Export draft");
	assert(
		(
			await frame.getByRole("textbox", { name: "Copy draft" }).inputValue()
		).includes("local"),
	);
	await click("Close dialog");
	await click("Compare");
	await click("Reload from disk…");
	await click("Discard and reload");
	assert.equal(await editor.innerText(), "external");
	state.disk = "notified";
	state.etag = "notified";
	await update();
	await editor.getByText("notified").waitFor();
	assert.deepEqual(state.messages, []);
	assert.equal(state.writes.length, 1);
	assert.deepEqual(state.calls, []);
});

test("no ETag is read only and no live tools use an excerpt fallback", async (t) => {
	const { frame, editor, button, state, select, click } = await mount(t, {
		noEtag: true,
		disableTools: true,
		theme: "light",
		message: false,
	});
	assert.equal(await editor.getAttribute("contenteditable"), "false");
	assert(!(await button("Save").isEnabled()));
	await click("More actions");
	await click("Connection details");
	assert(
		(await frame.getByRole("dialog").innerText()).includes(
			"ETag · unavailable",
		),
	);
	await click("Close dialog");
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.calls, []);
	await select();
	await click("Ask Codex");
	assert(!(await button("Share selection").isVisible()));
	await click("Prepare chat draft");
	assert.equal(
		await frame.getByRole("textbox", { name: "Copy the excerpt" }).inputValue(),
		sentence,
	);
	assert.deepEqual(state.messages, []);
});

test("narrow panel, size limit and cancelled export", async (t) => {
	const { page, frame, editor, click, button, state } = await mount(t, {
		sizeLimit: true,
		download: "deny",
	});
	for (const width of [320, 360, 385, 420, 555, 556, 640, 780, 820, 1024]) {
		await page.setViewportSize({ width, height: 730 });
		const bounds = await frame
			.locator(".toolbar")
			.evaluate((e) => [e.scrollWidth, e.clientWidth]);
		assert(
			bounds[0] <= bounds[1] + 1,
			`Overflow at ${width}: ${bounds.join(",")}`,
		);
		if (width === 360)
			await page.screenshot({ path: "test-results/narrow.png" });
	}
	await editor.click();
	await page.keyboard.insertText("pending");
	await click("Save");
	await frame.getByText(/declined this file size/).waitFor();
	assert(await button("Save").isEnabled());
	await click("More actions");
	await click("Export draft");
	await frame.getByText("Download cancelled.").waitFor();
	assert.equal(state.disk, source);
	assert.equal(state.downloads.length, 1);
	assert(!(await frame.getByRole("dialog").isVisible()));
	await page.setViewportSize({ width: 320, height: 730 });
	await frame.getByText("Save or export before closing").waitFor();
	await click("More actions");
	await click("Copy draft");
	assert(
		(
			await frame.getByRole("textbox", { name: "Copy draft" }).inputValue()
		).includes("pending"),
	);
	assert.equal(state.downloads.length, 1);
	assert.equal(state.disk, source);
});

test("an unbound job cannot start Quarto", async (t) => {
	const { frame, click, state } = await mount(t);
	await click("Render");
	await frame.getByText(/did not supply a local article/).waitFor();
	assert.deepEqual(
		state.calls.map((x) => x.name),
		["desk_scope"],
	);
});

test("a target is private to one mount and expires on teardown", async (t) => {
	const original = await mount(t);
	const other = await mount(t);
	for (const tab of [original, other]) {
		await tab.select();
		await tab.click("Ask Codex");
		await tab.click("Share selection");
	}
	const { target, revision } = await original.tool("qmd_context", {
		scope: "selection",
	});
	const handle = { target, revision };
	assert.equal(
		(await other.tool("qmd_reveal", handle)).error,
		"STALE_REVISION",
	);
	assert.equal(
		(
			await other.tool("qmd_propose", {
				...handle,
				replacement: sentence.replace("a value of ", ""),
				reason: "Shorten",
			})
		).error,
		"STALE_REVISION",
	);
	await original.teardown();
	assert(original.state.events.includes("resources/unsubscribe"));
	assert.equal(
		await original.frame.locator("body").evaluate(() => window.tools.size),
		0,
	);
	assert.equal(
		(await other.tool("qmd_context", { scope: "selection" })).source,
		sentence,
	);
	assert.deepEqual(other.state.writes, []);
});

test("only current, explicitly granted text leaves a dirty buffer", async (t) => {
	const { editor, click, page, tool, state } = await mount(t);
	const line = "การศึกษา 10 events 🧪";
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.insertText(line);
	await page.keyboard.press("Shift+Home");
	assert.equal(
		(await tool("qmd_context", { scope: "selection" })).error,
		"SHARE_REQUIRED",
	);
	await click("Ask Codex");
	await click("Share selection");
	const granted = await tool("qmd_context", { scope: "selection" });
	assert.equal(granted.source, line);
	assert(granted.dirty);
	assert.deepEqual(granted.protected, ["10 events"]);
	assert.equal(
		(await tool("qmd_context", { scope: "status" })).source,
		undefined,
	);
	assert.equal(
		(await tool("qmd_context", { scope: "document" })).error,
		"INVALID_INPUT",
	);
	assert.equal(
		(
			await tool("qmd_propose", {
				target: granted.target,
				revision: granted.revision,
				replacement: "20 events",
				reason: "Change",
				allowValueChanges: true,
			})
		).error,
		"INVALID_INPUT",
	);
	assert.equal(state.disk, source);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.calls, []);
	assert.deepEqual(state.messages, []);
});

test("typing while Save & Render is waiting cannot start a stale job", async (t) => {
	const write = Promise.withResolvers();
	const captured = Promise.withResolvers();
	const { frame, editor, page, click, state } = await mount(t, {
		beforeWrite: () => {
			captured.resolve();
			return write.promise;
		},
	});
	const last = editor.getByText("A separate observation belongs here.");
	await last.click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" first");
	await click("Render");
	await click("Save & Render");
	await captured.promise;
	await last.click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" later");
	write.resolve();
	await frame.getByText(/No job started/).waitFor();
	assert.equal(state.disk, source.replace("here.", "here. first"));
	assert.equal(await frame.locator("#status").innerText(), "Unsaved");
	assert((await editor.innerText()).includes("here. first later"));
	assert.deepEqual(state.calls, []);
});

test("Cancel wins over a completed inspection still in transit", {
	timeout: 15000,
}, async (t) => {
	for (const action of ["Render", "Render formats"]) {
		const jobId = randomUUID();
		const poll = Promise.withResolvers();
		const release = Promise.withResolvers();
		const { frame, click, state } = await mount(t, {
			job: async ({ name, arguments: args }) => {
				if (name === "desk_scope")
					return {
						permit: randomUUID(),
						file: "article.qmd",
						directory: "/synthetic",
					};
				if (name === "desk_start")
					return args.kind === "inspect"
						? { jobId, phase: "running" }
						: { error: "UNSUPPORTED" };
				if (name === "desk_job") {
					if (args.action === "status") {
						poll.resolve();
						await release.promise;
					}
					return {
						jobId,
						phase: "done",
						formats: [{ key: "html", base: "html" }],
					};
				}
			},
		});
		await click(action);
		await click("Trust and continue");
		await poll.promise;
		await click("Hide toolbar");
		await frame
			.getByRole("button", { name: "Show toolbar", exact: true })
			.waitFor();
		await click("Cancel");
		release.resolve();
		await frame.getByText("Stopped", { exact: true }).waitFor();
		assert.equal(await frame.getByRole("dialog").isVisible(), false);
		assert.deepEqual(
			state.calls
				.filter((c) => c.name === "desk_start")
				.map((c) => c.arguments.kind),
			["inspect"],
		);
	}
});

test("a blank line between CR and LF survives undo, redo, Save and remount", async (t) => {
	const input = "\uFEFFa\r\nคำ\rC\n🧪";
	const { frame, editor, page, click, button, state, remount } = await mount(
		t,
		{ source: input },
	);
	await editor.getByText("C", { exact: true }).click();
	await page.keyboard.press("End");
	await page.keyboard.press("Backspace");
	await click("More actions");
	await click("Undo");
	assert(await button("Save").isDisabled());
	await click("More actions");
	await click("Redo");
	await click("Save");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	assert.equal(state.disk, "\uFEFFa\r\nคำ\r\n\n🧪");
	await remount();
	assert.deepEqual(await editor.locator(".cm-line").allTextContents(), [
		"a",
		"คำ",
		"",
		"🧪",
	]);
});

test("an undo during a rejected Save keeps Redo and the competing disk version", async (t) => {
	const pending = Promise.withResolvers();
	const release = Promise.withResolvers();
	const { frame, editor, page, click, button, state } = await mount(t, {
		beforeWrite: () => {
			pending.resolve();
			return release.promise;
		},
	});
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" local");
	await click("Save");
	await pending.promise;
	await click("More actions");
	await click("Undo");
	state.disk = source.replace("here.", "here. other");
	state.etag = "v2";
	release.resolve();
	await button("Compare").waitFor();
	await click("Compare");
	assert.deepEqual(await frame.locator("#content pre").allTextContents(), [
		source,
		state.disk,
		source,
	]);
	await click("Close dialog");
	await click("More actions");
	await click("Redo");
	await editor.getByText(/here\. local/).waitFor();
	assert(await button("Save").isDisabled());
	assert.equal(state.writes.length, 1);
});

test("joining lines, switching modes, undo and redo preserve each original separator", async (t) => {
	const input = "\uFEFFa\r\nคำ\rC\n🧪";
	const { frame, editor, page, click, button, state } = await mount(t, {
		source: input,
		theme: "light",
	});
	await editor.getByText("คำ", { exact: true }).click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Backspace");
	await click("Visual");
	await editor.getByText("aคำ", { exact: true }).waitFor();
	await click("More actions");
	await click("Undo");
	assert(!(await button("Save").isEnabled()));
	await click("More actions");
	await click("Redo");
	await click("Source");
	await click("Save");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	assert.equal(state.disk, "\uFEFFaคำ\rC\n🧪");
	await click("More actions");
	await click("Undo");
	await click("Save");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	assert.equal(state.disk, input);
	assert.deepEqual(
		state.writes.map((w) => w.ifMatch),
		["v1", "v2"],
	);
});
