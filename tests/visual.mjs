import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mount, sentence } from "./browser.mjs";

const table = [
	"| Symbol | Parameter | Value |",
	"|:---|:-----:|---:|",
	"| E  | Event count |  10   |",
	"| P  | Predictors  |   5   |",
].join("\n");
const math = "$$\nN = \\frac{E \\times P}{f}\n$$";
const chunk = [
	"~~~~{r}",
	"#| label: fig-power",
	"#| echo: false",
	"print(50)",
	"~~~~",
].join("\n");
const intro = "See **an estimate** [@demo]. For $x$ see @fig-power.";
const yaml = "---\ntitle: 'Methods' # keep\nformat: html\n---";
const heading = "# Evidence {#sec-evidence .unnumbered}";
const article = [
	yaml,
	heading,
	intro,
	sentence,
	table,
	math,
	chunk,
	"Last words.",
].join("\n\n");
const status = (tab) => tab.tool("qmd_context", { scope: "status" });
const pressed = async (tab, name) =>
	assert.equal(
		await tab.button(name).getAttribute("aria-pressed"),
		"true",
		name,
	);
const action = async (tab, name) => {
	await tab.click("More actions");
	await tab.click(name);
};
const selected = (tab) => tab.editor.evaluate(() => String(getSelection()));
const save = async (tab, expected) => {
	await tab.click("Save");
	await tab.frame
		.locator("#status")
		.filter({ hasText: /^Saved$/ })
		.waitFor();
	assert.equal(tab.state.disk, expected);
};

test("Visual uses the source buffer and preserves the exact input across modes, folding and export", async (t) => {
	const source =
		"\uFEFF" +
		article
			.split("\n")
			.map((s, i) => (i ? ["\r\n", "\n", "\r"][i % 3] + s : s))
			.join("");
	const tab = await mount(t, { source, download: true });
	const { editor, click, state, frame } = tab;
	const before = await status(tab);
	for (let i = 0; i < 3; i++) {
		await click("Visual");
		await pressed(tab, "Visual");
		assert.equal(await editor.locator(".v-h1").innerText(), "Evidence");
		assert.equal(await editor.locator(".v-bold").innerText(), "an estimate");
		assert.deepEqual(await editor.locator(".v-cite").allInnerTexts(), [
			"[@demo]",
			"@fig-power",
		]);
		assert.equal(await editor.locator("math").count(), 2);
		assert.equal(await editor.locator(".v-grid tr").count(), 3);
		assert(!/format:|#sec-evidence/.test(await editor.innerText()));
		assert.equal(
			await editor.locator(".v-chunk .tok-number").innerText(),
			"50",
		);
		await click("Fold R chunk");
		assert(!(await editor.locator(".v-chunk pre").isVisible()));
		await click("Expand R chunk");
		assert(
			(await editor.locator(".v-chunk pre").innerText()).includes(
				"#| echo: false",
			),
		);
		await click("Source");
		assert.equal(
			await editor
				.innerText()
				.then((s) => s.includes("title: 'Methods' # keep")),
			true,
		);
	}
	assert.deepEqual(await status(tab), before);
	await click("Visual");
	await action(tab, "Document settings");
	await pressed(tab, "Source");
	await frame.getByText(/Ln 1 +Col 1/).waitFor();
	await action(tab, "Export draft");
	await frame
		.getByText("Draft exported. The original file is unchanged.")
		.waitFor();
	assert.equal(
		Buffer.from(
			state.downloads[0].contents[0].resource.blob,
			"base64",
		).toString(),
		source,
	);
	assert.deepEqual(
		[state.calls, state.writes, state.links, state.messages],
		[[], [], [], []],
	);
});

test("table editing is local to one cell, reversible and rejects a changed document", async (t) => {
	const tab = await mount(t, { source: article });
	const { page, editor, frame, click, button, state, update } = tab;
	await click("Visual");
	const cell = editor.locator(".v-grid td").nth(2);
	assert.equal(
		await cell.evaluate((el) => getComputedStyle(el).textAlign),
		"right",
	);
	await cell.getByRole("button").click();
	const input = frame.getByRole("textbox", { name: "Cell text" });
	assert.equal(await input.inputValue(), "10");
	await input.fill("new|column");
	await click("Apply");
	assert(await input.isVisible());
	await input.fill("10 * 2");
	await click("Apply");
	assert(await input.isVisible());
	await click("Cancel");
	assert.equal((await status(tab)).dirty, false);
	await cell.getByRole("button").focus();
	await page.keyboard.press("Enter");
	await input.fill("24");
	await page.keyboard.press("Enter");
	await cell.getByText("24").waitFor();
	await action(tab, "Undo");
	await cell.getByText("10").waitFor();
	assert.equal((await status(tab)).dirty, false);
	await action(tab, "Redo");
	await save(tab, article.replace("  10   |", "  24   |"));
	await cell.getByRole("button").click();
	await input.fill("61");
	state.disk = article.replace("Event count", "Observations");
	state.etag = "changed";
	await update();
	await editor.getByText("Observations").waitFor();
	await click("Apply");
	await frame.getByText(/table is unavailable/).waitFor();
	assert.equal((await status(tab)).dirty, false);
	assert(await button("Save").isDisabled());
	assert.equal(state.writes.length, 1);
});

test("math, citations, references, code and literal blocks have exact Source escapes", async (t) => {
	const raw = '<script>throw Error("untrusted")</script>';
	const tab = await mount(t, {
		source: `${article}\n\nSee @smith/study.\n\n${raw}\n\n$\\unknown{3}$`,
	});
	const { editor, click, state } = tab;
	for (const [selector, expected] of [
		[".v-cite", "[@demo]"],
		['.v-cite:has-text("@fig-power")', "@fig-power"],
		['.v-cite:has-text("@smith/study")', "@smith/study"],
		[".v-math", "$x$"],
		[".v-equation", math],
		[".source-action", raw],
		[".v-math.unparsed", "$\\unknown{3}$"],
	]) {
		await click("Visual");
		await editor.locator(selector).first().click();
		await pressed(tab, "Source");
		assert.equal(await selected(tab), expected);
	}
	await click("Visual");
	await click("Edit chunk in Source");
	await pressed(tab, "Source");
	const start = article.slice(0, article.indexOf(chunk)).split("\n").length;
	assert.match(
		await tab.frame.locator("#position").innerText(),
		new RegExp(`Ln ${start} +Col 1`),
	);
	assert.equal((await status(tab)).revision, 1);
	assert.deepEqual([state.links, state.calls], [[], []]);
});

test("Aa and selection actions change only their source marks in the same undo history", async (t) => {
	const tab = await mount(t, { source: article });
	const { page, editor, click, select } = tab;
	await click("Visual");
	await select();
	for (const [label, style] of [
		["Bold", "bold"],
		["Italic", "italic"],
		["Inline code", "inline"],
	]) {
		await click(label);
		assert.equal(
			await editor.locator(`.v-${style}`).last().innerText(),
			sentence,
		);
		assert.equal(await selected(tab), sentence);
		await click(label);
		assert.equal((await status(tab)).dirty, false);
	}
	await page.keyboard.press("ArrowRight");
	await editor.getByText("Last words.").click();
	await click("Text formatting");
	await click("Heading 2");
	assert.equal(await editor.locator(".v-h2").innerText(), "Last words.");
	await click("Source");
	await action(tab, "Undo");
	assert.equal((await status(tab)).dirty, false);
	await click("Visual");
	await action(tab, "Redo");
	await save(tab, article.replace("Last words.", "## Last words."));
	await page.setViewportSize({ width: 336, height: 560 });
	await editor.locator(".v-h2").click();
	await action(tab, "Text formatting");
	await click("Paragraph");
	await save(tab, article);
});

test("ordinary edits keep heading IDs and link destinations and cannot delete protected markup", async (t) => {
	const source =
		"\uFEFF# Evidence {#sec-evidence}\r\n\r\nSee [methods](https://example.org/).\n\n- Assumption\n\nA **bold** sentence.";
	const tab = await mount(t, { source });
	const { editor, click, page, frame } = tab;
	await click("Visual");
	const insert = async (locator, where, text) => {
		await locator.click();
		await page.keyboard.press(where);
		await page.keyboard.insertText(text);
		await pressed(tab, "Visual");
	};
	await insert(editor.locator(".v-h1"), "End", " today");
	await editor.locator(".v-link").dblclick();
	assert.equal(await selected(tab), "methods");
	await page.keyboard.insertText("findings");
	await insert(editor.locator(".v-list"), "End", " 1");
	await save(
		tab,
		source
			.replace("Evidence", "Evidence today")
			.replace("methods", "findings")
			.replace("Assumption", "Assumption 1"),
	);
	const before = await status(tab);
	await editor.locator(".v-bold").click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	await page.keyboard.press("Backspace");
	await frame.getByText(/edit crosses protected/).waitFor();
	await pressed(tab, "Source");
	assert.deepEqual(await status(tab), before);
	assert((await editor.innerText()).includes("A **bold** sentence."));
});

test("Visual typing, review and undo share one document and stale targets expire across modes", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, page, click, tool, select, state } = tab;
	await click("Visual");
	await editor.getByText("Last words.").click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" ตัวอย่าง");
	await select();
	await click("Ask Codex");
	await click("Share selection");
	const grant = await tool("qmd_context", { scope: "selection" });
	assert.equal(grant.source, sentence);
	const req = {
		target: grant.target,
		revision: grant.revision,
		replacement: sentence.replace("a value of ", ""),
		reason: "Shorten",
	};
	assert((await tool("qmd_propose", req)).id);
	await click("Source");
	await click("Visual");
	await click("Accept");
	assert((await editor.innerText()).includes(req.replacement));
	await action(tab, "Undo");
	assert.equal((await tool("qmd_propose", req)).error, "STALE_REVISION");
	assert.deepEqual(state.writes, []);
	await save(tab, `${article} ตัวอย่าง`);
});

test("a reviewed sentence with hidden syntax requires a separate acceptance in Source", async (t) => {
	const tab = await mount(t, { source: article });
	const { click, editor, page, tool, state } = tab;
	await click("Visual");
	await editor.locator(".v-bold").click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	await click("Ask Codex");
	await click("Share selection");
	const ctx = await tool("qmd_context", { scope: "selection" });
	assert.equal(ctx.source, intro);
	const result = await tool("qmd_propose", {
		target: ctx.target,
		revision: ctx.revision,
		replacement: intro.replace("See", "Check"),
		reason: "Check",
	});
	assert(result.id, JSON.stringify(result));
	await pressed(tab, "Visual");
	const target = ctx.references[0].target;
	assert.equal(
		(await tool("qmd_reveal", { target, revision: ctx.revision })).revealed,
		target,
	);
	await pressed(tab, "Source");
	assert(!(await tab.button("Accept").isVisible()));
	await click("Review in Source");
	await pressed(tab, "Source");
	assert.equal((await status(tab)).revision, ctx.revision);
	assert.equal((await status(tab)).pending, result.id);
	assert.equal(
		(await editor.locator(".target-text").allTextContents()).join(""),
		intro,
	);
	await click("Visual");
	await click("Source");
	await click("Review in Source");
	assert.deepEqual(state.writes, []);
	await click("Accept");
	await save(tab, article.replace("See", "Check"));
});

test("Thai composition keeps the active mode and cannot be shared until it commits", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, page, click, button, tool, state } = tab;
	await click("Visual");
	await editor.getByText("Last words.").click();
	await page.keyboard.press("End");
	const input = await page.context().newCDPSession(page);
	for (const text of [" ท", " ทดสอบ"]) {
		await input.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
		await editor.getByText(`Last words.${text}`, { exact: true }).waitFor();
		assert.equal(
			(await tool("qmd_context", { scope: "selection" })).error,
			"BUSY",
		);
		// A real pointer-down would ask the OS to commit first. Exercise
		// the mode command directly while the composition is still live.
		await button("Source").evaluate((node) => node.click());
		await pressed(tab, "Visual");
	}
	await input.send("Input.insertText", { text: " ทดสอบ" });
	await input.detach();
	await editor.getByText("Last words. ทดสอบ", { exact: true }).waitFor();
	assert.deepEqual(state.writes, []);
	await click("Source");
	await pressed(tab, "Source");
	await save(tab, `${article} ทดสอบ`);
});

test("a plain paste is undoable and a paste spanning a token switches to Source without a change", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, click, page, frame, select } = tab;
	const paste = (text) =>
		editor.evaluate((el, value) => {
			const data = new DataTransfer();
			data.setData("text/plain", value);
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				}),
			);
		}, text);
	await click("Visual");
	await select();
	await paste("Two lines.\nข้อความ");
	await editor.getByText("ข้อความ", { exact: true }).waitFor();
	await action(tab, "Undo");
	assert.equal((await status(tab)).dirty, false);
	await page.keyboard.press("Escape");
	await editor.locator(".v-bold").click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	const before = await status(tab);
	await paste("cannot replace hidden tokens");
	await frame.getByText(/edit crosses protected/).waitFor();
	await pressed(tab, "Source");
	assert.deepEqual(await status(tab), before);
	assert((await editor.innerText()).includes(intro));
});

test("Visual navigation and read-only widgets do not create an edit", async (t) => {
	const tab = await mount(t, { source: article, noEtag: true });
	const { editor, button, click, frame, state } = tab;
	await click("Visual");
	assert(await editor.locator(".v-cell").first().isDisabled());
	assert(!(await frame.getByRole("dialog").isVisible()));
	await click("Text formatting");
	assert(await button("Heading 1").isDisabled());
	await tab.page.keyboard.press("Escape");
	await editor.locator(".v-math").click();
	await pressed(tab, "Source");
	assert.deepEqual(await status(tab), {
		revision: 1,
		dirty: false,
		readOnly: true,
		shared: false,
		sharedScope: null,
		pending: null,
	});
	assert.deepEqual(state.writes, []);
});

test("YAML-only input has a body caret and history can restore a hidden Source edit", async (t) => {
	const source = `${yaml.replaceAll("\n", "\r\n")}\r\n`;
	const tab = await mount(t, { source });
	const { editor, click, page } = tab;
	await click("Visual");
	await page.keyboard.insertText("First sentence.");
	await editor.getByText("First sentence.").waitFor();
	await pressed(tab, "Visual");
	await save(tab, `${source}First sentence.`);
	await click("Source");
	await editor.getByText(/title: 'Methods'/).click();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" draft");
	await click("Visual");
	await action(tab, "Undo");
	assert.equal((await status(tab)).dirty, false);
	await action(tab, "Redo");
	await pressed(tab, "Visual");
	await click("Source");
	await save(tab, `${source.replace("# keep", "# keep draft")}First sentence.`);
});

test("long equations, plain cells and literal source scroll locally at 300 pixels", async (t) => {
	const width = 300;
	const expression = `${"a+b+".repeat(40)}x`;
	const literal = '<span title="data\n\n$$not_math$$\n\n">Text</span>';
	const code = "~~~{python}\n#| label: count\nprint(5)\n~~~";
	const source = [
		table,
		`Compute $${expression}$ now.`,
		`$$${expression}$$`,
		literal,
		code,
	].join("\n\n");
	const tab = await mount(t, {
		source,
		browser: { viewport: { width, height: 760 } },
	});
	const { editor, frame, click, state } = tab;
	await click("Visual");
	await editor.locator(".v-chunk").waitFor();
	assert.equal(await editor.locator("math").count(), 2);
	assert.equal(await editor.locator(".source-action").count(), 1);
	assert.equal(await editor.locator(".v-source pre").innerText(), literal);
	assert.equal(
		await frame.locator(".cm-scroller").evaluate((n) => n.scrollWidth),
		width,
	);
	for (const selector of [".v-math", ".v-equation"]) {
		assert(
			await editor
				.locator(selector)
				.evaluate((n) => n.scrollWidth > n.clientWidth),
		);
	}
	await click("Fold Python chunk");
	await click("Expand Python chunk");
	await click("Edit in Source");
	await pressed(tab, "Source");
	assert.equal(await selected(tab), literal);
	assert.deepEqual([state.links, state.calls, state.writes], [[], [], []]);
});

test("Visual source escape for a multirow selection never consumes a pending proposal", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, click, tool, select, button } = tab;
	await click("Visual");
	await select();
	await click("Ask Codex");
	await click("Share selection");
	const ctx = await tool("qmd_context", { scope: "selection" });
	const result = await tool("qmd_propose", {
		target: ctx.target,
		revision: ctx.revision,
		replacement: sentence.replace("a value of ", ""),
		reason: "Shorten",
	});
	assert(result.id);
	await editor.locator(".v-equation").click();
	await pressed(tab, "Source");
	assert.equal(await selected(tab), math);
	assert.equal((await status(tab)).pending, null);
	assert.equal((await status(tab)).shared, false);
	assert.equal((await status(tab)).dirty, false);
	assert(!(await button("Accept").isVisible()));
});

test("a grant inside a formatted line survives a mode switch and keeps the source boundaries", async (t) => {
	const tab = await mount(t, { source: article });
	const { page, editor, click, tool } = tab;
	await editor.getByText(/See \*\*an estimate/).click();
	await page.keyboard.press("Home");
	for (let n = 0; n < intro.indexOf("an estimate"); n++)
		await page.keyboard.press("ArrowRight");
	for (const _ of "an estimate") await page.keyboard.press("Shift+ArrowRight");
	assert.equal(await selected(tab), "an estimate");
	await click("Ask Codex");
	await click("Share selection");
	const grant = await tool("qmd_context", { scope: "selection" });
	assert.equal(grant.source, "an estimate");
	await click("Visual");
	assert.deepEqual(await tool("qmd_context", { scope: "selection" }), grant);
	const req = {
		target: grant.target,
		revision: grant.revision,
		replacement: "the estimate",
		reason: "Specify the estimate",
	};
	assert((await tool("qmd_propose", req)).id);
	await click("Accept");
	assert.equal(await editor.locator(".v-bold").innerText(), "the estimate");
	await save(tab, article.replace("**an estimate**", "**the estimate**"));
});

test("a mode round trip restores the exact hidden caret until movement or typing", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, click, page, frame } = tab;
	const position = () => frame.locator("#position").textContent();
	for (const marker of [/title: 'Methods'/, /# Evidence/]) {
		await editor.getByText(marker).click();
		await page.keyboard.press("End");
		for (let n = 0; n < 4; n++) await page.keyboard.press("ArrowLeft");
		const before = await position();
		await click("Visual");
		assert.notEqual(await position(), before);
		await click("Source");
		assert.equal(await position(), before);
	}
	await click("Visual");
	await page.keyboard.press("ArrowLeft");
	const moved = await position();
	await click("Source");
	assert.equal(await position(), moved);
	await page.keyboard.press("End");
	await click("Visual");
	await page.keyboard.insertText(" today");
	const edited = await position();
	await click("Source");
	assert.equal(await position(), edited);
	await save(tab, article.replace("# Evidence ", "# Evidence today "));
});

test("committing Thai composition across hidden emphasis reveals Source without replacing it", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, page, click, frame, state } = tab;
	await click("Visual");
	await editor.locator(".v-bold").click();
	await page.keyboard.press("Home");
	await page.keyboard.press("Shift+End");
	const before = await status(tab);
	const input = await page.context().newCDPSession(page);
	for (const text of ["ท", "ทดสอบ"]) {
		await input.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
		await pressed(tab, "Visual");
	}
	await input.send("Input.insertText", { text: "ทดสอบ" });
	await input.detach();
	await frame.locator('#source[aria-pressed="true"]').waitFor();
	assert((await editor.innerText()).includes(intro));
	assert.deepEqual(await status(tab), before);
	assert.deepEqual(state.writes, []);
});

test("sharing then revoking an outline keeps the projected heading caret on the title side", async (t) => {
	const tab = await mount(t, { source: article });
	const { editor, click, page, frame } = tab;
	const position = () => frame.locator("#position").textContent();
	await editor.getByText(/# Evidence/).click();
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowLeft");
	const hidden = await position();
	await click("Visual");
	const visible = await position();
	assert.notEqual(visible, hidden);
	await action(tab, "Ask Codex");
	await frame.getByLabel("Share from").selectOption("outline");
	await click("Share outline");
	await click("Shared");
	await click("Stop sharing");
	await click("Source");
	assert.equal(await position(), visible);
	await page.keyboard.insertText(" today");
	await save(tab, article.replace("# Evidence ", "# Evidence today "));
});
