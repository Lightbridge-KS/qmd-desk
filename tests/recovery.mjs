import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mount, source } from "./browser.mjs";
import { connect, fixture } from "./client.ts";

async function setup(t, input = source) {
	const f = await fixture(t);
	const server = await connect(t, f, { PATH: f.home });
	const tab = await mount(t, {
		source: input,
		job: (params) => server.call(params.name, params.arguments),
	});
	const { editor, frame, page } = tab;
	const type = async (marker) => {
		await editor.getByText("A separate observation belongs here.").click();
		await page.keyboard.press("End");
		await page.keyboard.insertText(marker);
		await frame.getByText(/In memory · Save/).waitFor();
	};
	return { ...tab, type };
}

test("a removed frame can restore exact bytes in a new tab without sharing or writing", async (t) => {
	const input =
		"\uFEFF" +
		source.replaceAll("\n", "\r\n") +
		"\nlast line\rno final newline";
	const { frame, editor, click, tool, select, remount, state, type } =
		await setup(t, input);
	await select();
	await click("Ask Codex");
	await click("Share selection");
	const { target, revision } = await tool("qmd_context", {
		scope: "selection",
	});
	await type(" M0-RECOVER ภาษาไทย 📝");
	await remount();
	await click("Restore draft");
	await frame.getByText("Unsaved", { exact: true }).waitFor();
	assert.match(await editor.innerText(), /M0-RECOVER ภาษาไทย 📝/);
	assert.equal(
		(await tool("qmd_context", { scope: "selection" })).error,
		"NO_SELECTION",
	);
	assert.equal(
		(await tool("qmd_reveal", { target, revision })).error,
		"STALE_REVISION",
	);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.messages, []);
	assert.deepEqual(state.calls, []);
	assert.equal(state.disk, input);
	await click("Save");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	assert.equal(
		state.disk,
		input.replace("here.", "here. M0-RECOVER ภาษาไทย 📝"),
	);
	assert.equal(state.writes[0].ifMatch, "v1");
	await remount();
	assert.equal(
		await frame.getByRole("button", { name: "Restore draft" }).isVisible(),
		false,
	);
	assert.match(await editor.innerText(), /M0-RECOVER/);
	assert.deepEqual(state.calls, []);
});

test("a changed disk file requires Compare and a discarded recovery copy stays gone", async (t) => {
	const { frame, editor, click, button, remount, state, type } = await setup(t);
	await type(" M0-RECOVER");
	state.disk = source.replace("here.", "here. external");
	state.etag = "v2";
	await remount();
	await click("Restore draft");
	await button("Compare").waitFor();
	assert(await button("Save").isDisabled());
	await click("Compare");
	const versions = await frame.locator("#content pre").allTextContents();
	assert.deepEqual(versions, [
		source.replace("here.", "here. M0-RECOVER"),
		state.disk,
		source,
	]);
	await click("Close dialog");
	await remount();
	await click("Discard draft…");
	await click("Cancel");
	await click("Discard draft…");
	await click("Discard draft");
	await editor.getByText(/here. external/).waitFor();
	await remount();
	assert.equal(await button("Restore draft").isVisible(), false);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.messages, []);
	assert.deepEqual(state.calls, []);
});

test("only the latest typing is acknowledged and reverting to disk clears the copy", async (t) => {
	const f = await fixture(t);
	const server = await connect(t, f, { PATH: f.home });
	const held = Promise.withResolvers();
	const started = Promise.withResolvers();
	const { page, editor, frame, remount, state, click } = await mount(t, {
		job: async (params) => {
			if (params.arguments.request.kind === "write") {
				started.resolve();
				await held.promise;
			}
			return server.call(params.name, params.arguments);
		},
	});
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" first");
	await started.promise;
	await page.keyboard.insertText(" last");
	await frame.getByText("Updating recovery copy…").waitFor();
	held.resolve();
	await frame.getByText(/In memory · Save/).waitFor();
	await remount();
	await click("Restore draft");
	await editor.getByText(/here. first last/).waitFor();
	await page.keyboard.press("End");
	const last = editor.getByText(/here. first last/);
	await last.click();
	await page.keyboard.press("End");
	for (let i = 0; i < " first last".length; i++)
		await page.keyboard.press("Backspace");
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	await frame.locator("#closeHint").waitFor({ state: "hidden" });
	assert.equal(state.recovery.at(-1), "clear");
	await remount();
	await editor.getByText("A separate observation belongs here.").waitFor();
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.messages, []);
	assert.deepEqual(state.calls, []);
});

test("an unavailable recovery copy never claims to protect the draft", async (t) => {
	const { page, editor, frame, click, state } = await mount(t, {
		job: async (params) =>
			params.arguments.request.kind === "check"
				? { state: "empty" }
				: { error: "LIMIT" },
	});
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" unsaved");
	await frame.getByText("Save or export before closing").waitFor();
	await click("More actions");
	await click("Copy draft");
	assert.equal(
		await frame.getByRole("textbox", { name: "Copy draft" }).inputValue(),
		source.replace("here.", "here. unsaved"),
	);
	assert.deepEqual(state.recovery, ["check", "write"]);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.messages, []);
	assert.deepEqual(state.calls, []);
});

test("an oversized replacement followed by reversion clears the earlier copy", async (t) => {
	const { frame, page, editor, type, state, remount, button } = await setup(t);
	await type(" acknowledged");
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText("a".repeat(1_048_577));
	await frame.getByText("Save or export before closing").waitFor();
	assert.deepEqual(state.recovery, ["check", "write"]);
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText(source);
	await frame.locator("#status").getByText("Saved", { exact: true }).waitFor();
	await frame.locator("#closeHint").waitFor({ state: "hidden" });
	assert.equal(state.recovery.at(-1), "clear");
	await remount();
	assert.equal(await button("Restore draft").isVisible(), false);
	await editor.getByText("A separate observation belongs here.").waitFor();
	assert.deepEqual(state.writes, []);
});

test("a lost cleanup reply warns until a later edit checks the stored version", async (t) => {
	const f = await fixture(t);
	const server = await connect(t, f, { PATH: f.home });
	const { frame, page, editor, click, state, remount } = await mount(t, {
		job: async ({ name, arguments: args }) => {
			const reply = await server.call(name, args);
			return args.request.kind === "clear" ? { error: "UNAVAILABLE" } : reply;
		},
	});
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" saved");
	await frame.getByText(/In memory · Save/).waitFor();
	await click("Save");
	await frame.getByText("Recovery cleanup unconfirmed").waitFor();
	assert.equal(state.disk, source.replace("here.", "here. saved"));
	await click("More actions");
	await click("Undo");
	await frame.getByText(/In memory · Save/).waitFor();
	assert.deepEqual(state.recovery.slice(-3), ["clear", "check", "write"]);
	await remount();
	await click("Restore draft");
	await editor.getByText("A separate observation belongs here.").waitFor();
	await frame.getByText("Unsaved", { exact: true }).waitFor();
	assert.equal(state.writes.length, 1);
});

test("after an interrupted recovery write, Save clears only this tab's copy", async (t) => {
	for (const failure of ["before write", "lost reply", "other tab restored"]) {
		const f = await fixture(t);
		const server = await connect(t, f, { PATH: f.home });
		const send = (request) => server.call("desk_recovery", { request });
		let writes = 0;
		let claimed;
		const { editor, page, frame, click, state } = await mount(t, {
			job: async ({ arguments: { request } }) => {
				if (request.kind !== "write" || ++writes !== 2) return send(request);
				if (failure !== "before write") {
					const stored = await send(request);
					if (failure === "other tab restored")
						claimed = await send({ kind: "restore", id: stored.id });
				}
				return { error: "UNAVAILABLE" };
			},
		});
		await editor.getByText("A separate observation belongs here.").click();
		await page.keyboard.press("End");
		await page.keyboard.insertText(" earlier");
		await frame.getByText(/In memory · Save/).waitFor();
		await page.keyboard.insertText(" later");
		await frame.getByText("Save or export before closing").waitFor();
		await click("Save");
		await frame
			.locator("#status")
			.getByText("Saved", { exact: true })
			.waitFor();
		await frame.locator("#closeHint").waitFor({ state: "hidden" });
		assert.equal(state.disk, source.replace("here.", "here. earlier later"));
		assert.equal(state.writes.length, 1);
		assert.deepEqual(
			await send({ kind: "check" }),
			claimed ? { state: "stored", id: claimed.id } : { state: "empty" },
			failure,
		);
		assert.deepEqual(state.messages, []);
	}
});
