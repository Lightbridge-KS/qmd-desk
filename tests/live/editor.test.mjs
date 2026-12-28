// Simulate only Desktop's iframe bridge and its trusted file binding.
// Use the packaged UI and server, real Quarto and an active Chromium preview.
import { strict as assert } from "node:assert";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { mount, source } from "../browser.mjs";
import { connect, fixture } from "../client.ts";

test("format menu, verified output and teardown with a connected preview browser", {
	timeout: 80000,
}, async (t) => {
	const f = await fixture(t);
	const local = await connect(t, f);
	const { page, frame, click, button, state, teardown, editor } = await mount(
		t,
		{
			job: (params) => local.call(params.name, params.arguments),
		},
	);
	page.setDefaultTimeout(20000);
	await click("Render formats");
	const dialog = frame.getByRole("dialog");
	await dialog.getByText("Trust this project?").waitFor();
	assert((await dialog.innerText()).includes(f.dir));
	await click("Cancel");
	assert.deepEqual(
		state.calls.map((x) => x.name),
		["desk_scope"],
	);
	await click("Render formats");
	await click("Trust and continue");
	await button("Word · docx").waitFor();
	assert(await button("PDF · pdf").isVisible());
	await click("HTML · html");
	await frame.getByText("Created article.html").waitFor();
	const path = join(f.dir, "article.html");
	assert((await readFile(path, "utf8")).includes("Field notes"));
	await click("Open output");
	assert.equal(
		await frame.getByRole("textbox", { name: "Open manually" }).inputValue(),
		path,
	);
	await click("Close dialog");
	await click("Web Preview");
	await button("Open preview").waitFor();
	await click("Open preview");
	await frame.getByText("Web preview is running").waitFor();
	for (let i = 0; i < 30 && !state.links.length; i++) await wait(50);
	assert.equal(state.links.length, 1);
	const [url] = state.links;
	await click("Show URL");
	assert.equal(
		await frame.getByRole("textbox", { name: "Preview URL" }).inputValue(),
		url,
	);
	await click("Close dialog");
	const origin = new URL(url).origin;
	assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
	const client = await page.context().newPage();
	await client.route("**/*", (route) =>
		new URL(route.request().url()).origin === origin
			? route.continue()
			: route.abort(),
	);
	await client.goto(url, { waitUntil: "domcontentloaded" });
	await client.getByRole("heading", { name: "Field notes" }).waitFor();
	await editor.getByText("A separate observation belongs here.").click();
	await page.keyboard.insertText("edited");
	await frame.getByText("Out of date").waitFor();
	assert(await button("Open preview").isDisabled());
	assert(await button("Show URL").isDisabled());
	await click("Refresh preview");
	await button("Save & Preview").waitFor();
	await click("Cancel");
	assert.deepEqual(state.writes, []);
	assert(await button("Stop").isEnabled());
	await click("More actions");
	await click("Undo");
	await click("Refresh preview");
	await frame.getByText("Web preview is running").waitFor();
	await button("Open preview").waitFor();
	await click("Open preview");
	for (let i = 0; i < 30 && state.links.length < 2; i++) await wait(50);
	assert.equal(state.links.length, 2);
	const current = state.links[1];
	const currentOrigin = new URL(current).origin;
	assert.match(currentOrigin, /^http:\/\/127\.0\.0\.1:\d+$/);
	await client.unroute("**/*");
	await client.route("**/*", (route) =>
		new URL(route.request().url()).origin === currentOrigin
			? route.continue()
			: route.abort(),
	);
	await client.goto(current, { waitUntil: "domcontentloaded" });
	await client.getByRole("heading", { name: "Field notes" }).waitFor();
	await teardown();
	assert(state.events.includes("resources/unsubscribe"));
	assert.equal(await readFile(f.path, "utf8"), source);
	assert.deepEqual(
		state.calls
			.filter((x) => x.name === "desk_start")
			.map((x) => x.arguments.kind),
		["inspect", "render", "preview", "preview"],
	);
	const locks = join(f.home, ".qmd-desk-locks");
	for (let i = 0; i < 60 && (await readdir(locks)).length; i++) await wait(150);
	assert.deepEqual(await readdir(locks), []);
	await assert.rejects(fetch(current, { signal: AbortSignal.timeout(1200) }));
});
