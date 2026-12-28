import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { mount, sentence, source } from "./browser.mjs";

const article =
	source +
	"\n" +
	Array.from(
		{ length: 88 },
		(_, i) => `Line ${i + 1}. The change is visible in this sentence.\n`,
	).join("\n");
const layout = async (frame, state) =>
	frame.locator(`#panel[data-toolbar="${state}"]`).waitFor();
async function scroll(tab, pixels) {
	const { page, frame } = tab;
	const box = await frame.locator(".cm-scroller").boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, pixels);
}
test("one row at desktop and sidebar widths in both modes", async (t) => {
	const { click, frame, page, editor, button, select, tool, state } =
		await mount(t);
	await editor.focus();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" ");
	await select();
	await click("Ask Codex");
	await click("Share selection");
	const ctx = await tool("qmd_context", { scope: "selection" });
	assert.equal(ctx.source, sentence);
	const widths = [
		300, 312, 313, 320, 350, 351, 352, 360, 385, 402, 403, 420, 485, 486, 555,
		556, 630, 631, 640, 780, 820, 821, 870, 1024, 1163, 1600,
	];
	for (const mode of ["Source", "Visual"]) {
		await click(mode);
		const visual = mode === "Visual";
		assert.equal(
			await frame.locator(".visual .cm-content").isVisible(),
			visual,
		);
		assert.equal(await frame.locator(".cm-gutters").isVisible(), !visual);
		for (const width of widths) {
			await page.setViewportSize({ width, height: 636 });
			const heights = await frame.locator("#panel").evaluate((root) => {
				const row = root.querySelector("#toolbar"),
					foot = root.querySelector("footer");
				const controls = [
					"source",
					"visual",
					"save",
					"render",
					"targets",
					"preview",
					"more",
					"shared",
					"status",
					"closeHint",
				];
				return [
					row.offsetHeight,
					foot.offsetHeight,
					root.querySelector("#workspace").offsetHeight,
					row.scrollWidth <= row.clientWidth + 1,
					foot.scrollWidth <= foot.clientWidth + 1,
					controls.every((id) => {
						const box = document.getElementById(id).getBoundingClientRect();
						return (
							box.width > 0 && box.left >= 0 && box.right <= innerWidth + 1
						);
					}),
				];
			});
			assert.deepEqual(
				heights,
				[44, 26, 566, true, true, true],
				`${mode} ${width} ${JSON.stringify(heights)}`,
			);
		}
		await click("Hide toolbar");
		assert.equal(
			await frame.locator("#workspace").evaluate((n) => n.offsetHeight),
			610,
		);
		assert(await button("Show toolbar").isVisible());
		assert.deepEqual(await tool("qmd_context", { scope: "selection" }), ctx);
		await click("Show toolbar");
	}
	assert.equal(state.writes.length, 0);
	assert.equal(state.calls.length, 0);
	await click("More actions");
	await click("Undo");
	assert.equal((await tool("qmd_context", { scope: "status" })).dirty, false);
});
test("only deliberate scrolling hides the toolbar, peeking floats across menus", async (t) => {
	const tab = await mount(t, { source: article });
	const { page, frame, editor, click, button, tool } = tab;
	await editor.focus();
	await page.keyboard.press("End");
	await page.keyboard.insertText(" ");
	const status = await tool("qmd_context", { scope: "status" });
	const scroller = frame.locator(".cm-scroller");
	const top = () => scroller.evaluate((e) => e.scrollTop);
	await scroll(tab, 125);
	await page.waitForTimeout(240);
	assert(await button("Hide toolbar").isVisible());
	await click("More actions");
	await click("Hide toolbar on scroll");
	await scroll(tab, 18);
	await page.waitForTimeout(200);
	assert(await button("Hide toolbar").isVisible());
	const y = await top();
	await scroll(tab, 120);
	await layout(frame, "scroll");
	await page.waitForTimeout(180);
	const hiddenTop = await top();
	assert(
		Math.abs(hiddenTop - y - 120 + 44) < 2,
		JSON.stringify({ hiddenTop, y }),
	);
	await page.mouse.move(82, 8);
	await layout(frame, "peek");
	await click("More actions");
	await button("Copy draft").hover();
	await page.waitForTimeout(290);
	assert(await button("Hide toolbar on scroll").isVisible());
	assert.equal(await top(), hiddenTop);
	await page.mouse.move(200, 512);
	await layout(frame, "scroll");
	assert.equal(await top(), hiddenTop);
	assert(!(await button("Copy draft").isVisible()));
	await page.mouse.move(48, 10);
	await layout(frame, "peek");
	await page.mouse.move(44, 270);
	await page.waitForTimeout(60);
	await page.mouse.move(75, 20);
	await page.waitForTimeout(220);
	assert(await button("Hide toolbar").isVisible());
	await page.mouse.move(200, 500);
	await layout(frame, "scroll");
	await scroll(tab, -38);
	await layout(frame, "pinned");
	assert(Math.abs((await top()) - hiddenTop + 38 - 44) < 2);
	assert.deepEqual(await tool("qmd_context", { scope: "status" }), status);
	await click("Hide toolbar");
	await scroll(tab, 120);
	await page.mouse.move(90, 6);
	await page.waitForTimeout(300);
	await layout(frame, "focus");
	await page.keyboard.press("Escape");
	await layout(frame, "pinned");
	await scroll(tab, 115);
	await layout(frame, "scroll");
	await page.mouse.move(48, 10);
	await layout(frame, "peek");
	await click("More actions");
	await click("Hide toolbar on scroll");
	await layout(frame, "pinned");
	await scroll(tab, 140);
	await page.waitForTimeout(230);
	assert(await button("Hide toolbar").isVisible());
	assert.deepEqual(await tool("qmd_context", { scope: "status" }), status);
});
test("manual Focus and pull tab support touch, keyboard and a narrow drawer", async (t) => {
	const { page, button, frame, click, select, tool } = await mount(t, {
		browser: {
			viewport: { width: 300, height: 660 },
			hasTouch: true,
			reducedMotion: "reduce",
		},
		theme: "light",
	});
	await click("More actions");
	await click("Toggle outline");
	assert(await frame.getByRole("navigation").isVisible());
	await page.keyboard.press("Escape");
	assert(!(await frame.getByRole("navigation").isVisible()));
	await click("More actions");
	await click("Hide toolbar now");
	const pull = button("Show toolbar");
	const bounds = await pull.boundingBox();
	assert.deepEqual(
		[bounds.x, bounds.y, bounds.width, bounds.height],
		[102, 0, 96, 24],
	);
	assert.equal(
		await frame
			.locator(".lip")
			.evaluate((node) => getComputedStyle(node).transitionDuration),
		"0s",
	);
	await pull.tap();
	await layout(frame, "pinned");
	await click("More actions");
	await click("Hide toolbar now");
	await pull.focus();
	await page.keyboard.press("Enter");
	await layout(frame, "pinned");
	await page.setViewportSize({ width: 710, height: 650 });
	await click("Hide toolbar");
	await select();
	await button("Ask Codex").waitFor();
	await page.keyboard.press("Escape");
	assert(!(await button("Ask Codex").isVisible()));
	assert.equal(
		(await tool("qmd_context", { scope: "selection" })).error,
		"SHARE_REQUIRED",
	);
	await page.keyboard.press("Escape");
	await layout(frame, "pinned");
	await click("More actions");
	await click("Ask Codex");
	assert.equal(await frame.locator("#dialog pre").innerText(), sentence);
});
test("source folds YAML and chunks, highlights all languages and preserves exact bytes", async (t) => {
	const body = [
		"---",
		"title: Sample",
		"---",
		"",
		"## Heading",
		"",
		"````{r}",
		"#| label: fig-metric",
		"sample_size <- 50",
		"````",
		"",
		"```{python}",
		"import sys",
		"print(33)",
		"```",
		"",
	].join("\r\n");
	const { frame, button, page, editor, tool, click, state } = await mount(t, {
		source: `\ufeff${body}`,
		download: true,
	});
	const tokens = await editor.evaluate((node) =>
		Object.fromEntries(
			Array.from(node.querySelectorAll("span"), (s) => [
				s.textContent,
				getComputedStyle(s).color,
			]),
		),
	);
	const colors = await editor.evaluate(() =>
		Object.fromEntries(
			["blue", "violet", "jade", "muted"].map((name) => {
				const child = document.createElement("div");
				child.style.color = `var(--${name})`;
				document.body.append(child);
				const color = getComputedStyle(child).color;
				child.remove();
				return [name, color];
			}),
		),
	);
	assert.equal(tokens.title, colors.blue);
	assert.equal(tokens["50"], colors.jade);
	assert.equal(tokens["33"], colors.jade);
	assert.equal(tokens.import, colors.violet);
	assert.equal(
		await editor
			.locator(".heading")
			.first()
			.evaluate((n) => getComputedStyle(n).color),
		colors.blue,
	);
	const gutter = frame.locator(".cm-foldGutter");
	await gutter.locator('[title="Fold line"]').first().click();
	await editor.locator(".cm-foldPlaceholder").first().waitFor();
	assert(!(await editor.getByText(/Sample/).isVisible()));
	await click("More actions");
	await click("Document settings");
	await editor.getByText(/Sample/).waitFor();
	await editor.getByText("sample_size", { exact: false }).first().click();
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press(
		process.platform === "darwin" ? "Meta+Alt+[" : "Control+Shift+[",
	);
	await editor.locator(".cm-foldPlaceholder").first().waitFor();
	assert(
		!(await editor.getByText("sample_size", { exact: false }).isVisible()),
	);
	await click("Visual");
	await click("Source");
	assert.equal((await tool("qmd_context", { scope: "status" })).revision, 1);
	assert(!(await button("Save").isEnabled()));
	await click("More actions");
	await click("Export draft");
	await frame.getByText(/Draft exported/).waitFor();
	assert.equal(
		Buffer.from(
			state.downloads[0].contents[0].resource.blob,
			"base64",
		).toString(),
		`\ufeff${body}`,
	);
	assert.deepEqual(state.writes, []);
	assert.deepEqual(state.calls, []);
});

test("a selection keeps its keyboard actions, review and conflict controls in Focus", async (t) => {
	const { frame, page, editor, state, click, button, tool, select, update } =
		await mount(t);
	await click("Hide toolbar");
	await select();
	await button("Ask Codex").waitFor();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Shift+Tab");
	assert(
		await button("Ask Codex").evaluate((b) => b === document.activeElement),
	);
	await page.keyboard.press("Enter");
	await click("Share selection");
	const { target, revision } = await tool("qmd_context", {
		scope: "selection",
	});
	const replacement = sentence.replace("a value of ", "");
	const reply = await tool("qmd_propose", {
		target,
		revision,
		replacement,
		reason: "Shorter",
	});
	assert(reply.id);
	assert(await button("Reject").isVisible());
	await click("Accept");
	assert.equal(await editor.getByText(replacement, { exact: true }).count(), 1);
	await layout(frame, "focus");
	state.etag = "v-other";
	state.disk = "Another version";
	await update();
	await button("Compare").waitFor();
	await click("Compare");
	await frame.getByText("Another version").waitFor();
	await page.keyboard.press("Escape");
	await layout(frame, "focus");
	assert(await button("Check again").isEnabled());
	assert(await button("Export draft").isEnabled());
	assert.equal(state.writes.length, 0);
});

test("selection and programmatic navigation do not count as reading scroll", async (t) => {
	const tab = await mount(t, { source: article });
	const { frame, page, editor, button, click, select, tool } = tab;
	await click("More actions");
	await click("Hide toolbar on scroll");
	await select();
	await click("Ask Codex");
	await click("Share selection");
	const ctx = await tool("qmd_context", { scope: "selection" });
	await scroll(tab, 360);
	await page.waitForTimeout(120);
	assert(await button("Hide toolbar").isVisible());
	await tool("qmd_reveal", { target: ctx.target, revision: ctx.revision });
	await editor.focus();
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("Control+End");
	await page.waitForTimeout(160);
	assert(await button("Hide toolbar").isVisible());
	await click("More actions");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await frame.locator(".cm-line").first().waitFor();
	assert(await button("Hide toolbar").isVisible());
	assert.equal((await tool("qmd_context", { scope: "status" })).revision, 1);
});

test("the format menu stays open across the top edge in Visual and dismisses with the temporary toolbar", async (t) => {
	const permit = randomUUID();
	const tab = await mount(t, {
		source: article,
		job: async ({ name, arguments: args }) => {
			if (name === "desk_scope")
				return { permit, file: "article.qmd", directory: "/synthetic" };
			if (name === "desk_start" && args.kind === "inspect")
				return {
					jobId: randomUUID(),
					phase: "done",
					formats: [
						{ key: "journal-docx", base: "docx" },
						{ key: "html", base: "html" },
					],
				};
			return { error: "UNSUPPORTED" };
		},
	});
	const { frame, page, button, click, editor, tool, state } = tab;
	await click("Visual");
	await click("Render formats");
	await click("Trust and continue");
	const format = frame.getByRole("button", { name: /journal-docx/ });
	await format.waitFor();
	assert(
		await frame.locator("#menu").evaluate((n) => n === document.activeElement),
	);
	await page.keyboard.press("Enter");
	assert(await format.isVisible());
	await page.keyboard.press("ArrowDown");
	assert(await format.evaluate((n) => n === document.activeElement));
	await page.keyboard.press("Escape");
	await click("More actions");
	await click("Hide toolbar on scroll");
	await editor.focus();
	await scroll(tab, 265);
	await layout(frame, "scroll");
	const workspace = frame.locator("#workspace");
	const top = () =>
		frame.locator(".cm-scroller").evaluate((node) => node.scrollTop);
	const y = await top();
	const height = await workspace.evaluate((node) => node.offsetHeight);
	await page.mouse.move(40, 6);
	await layout(frame, "peek");
	await click("Render formats");
	await format.hover();
	await page.waitForTimeout(250);
	assert(await button("Hide toolbar").isVisible());
	assert(await format.isVisible());
	assert.equal(y, await top());
	assert.equal(height, await workspace.evaluate((node) => node.offsetHeight));
	await page.mouse.move(135, 500);
	await layout(frame, "scroll");
	assert(!(await format.isVisible()));
	assert.equal(y, await top());
	assert.equal((await tool("qmd_context", { scope: "status" })).revision, 1);
	assert.deepEqual(
		state.calls
			.filter((c) => c.name === "desk_start")
			.map((c) => c.arguments.kind),
		["inspect", "inspect"],
	);
	await page.keyboard.press("Escape");
	await layout(frame, "pinned");
});

test("the pull tab stays a safe target over a narrow drawer and through pointer or keyboard hover", async (t) => {
	const tab = await mount(t, {
		source: article,
		browser: { viewport: { width: 336, height: 660 } },
	});
	const { page, click, frame, editor, button, state } = tab;
	await click("More actions");
	await click("Toggle outline");
	await click("Hide toolbar");
	assert(await frame.getByRole("navigation").isVisible());
	await click("Show toolbar");
	await page.keyboard.press("Escape");
	await click("More actions");
	await click("Hide toolbar on scroll");
	await editor.focus();
	await page.keyboard.insertText("draft");
	await scroll(tab, 225);
	await layout(frame, "scroll");
	await page.mouse.move(168, 9);
	await page.waitForTimeout(290);
	await layout(frame, "scroll");
	await page.mouse.click(168, 9);
	await layout(frame, "pinned");
	assert.deepEqual(state.writes, []);
	await scroll(tab, 165);
	await layout(frame, "scroll");
	await page.keyboard.press("Shift+Tab");
	await page.mouse.move(58, 5);
	await page.waitForTimeout(290);
	assert(
		await button("Show toolbar").evaluate((n) => document.activeElement === n),
	);
	await page.keyboard.press("Enter");
	await layout(frame, "pinned");
	assert.deepEqual(state.writes, []);
});

test("late inspection results cannot redirect a pending keyboard action to Quarto", async (t) => {
	const started = Promise.withResolvers(),
		finish = Promise.withResolvers();
	const { frame, click, page, state, button } = await mount(t, {
		job: async ({ name, arguments: args }) => {
			if (name === "desk_scope")
				return {
					permit: randomUUID(),
					file: "article.qmd",
					directory: "/synthetic",
				};
			if (name === "desk_start" && args.kind === "inspect") {
				started.resolve();
				await finish.promise;
				return {
					jobId: randomUUID(),
					phase: "done",
					formats: [{ key: "html", base: "html" }],
				};
			}
			return { error: "UNSUPPORTED" };
		},
	});
	await click("Render formats");
	await click("Trust and continue");
	await started.promise;
	await click("More actions");
	await page.keyboard.press("ArrowDown");
	finish.resolve();
	await frame.getByText(/Focus changed/).waitFor();
	assert(
		await button("Document settings").evaluate(
			(b) => b === document.activeElement,
		),
	);
	await page.keyboard.press("Enter");
	await frame.locator(".cm-focused").waitFor();
	assert.deepEqual(
		state.calls
			.filter((c) => c.name === "desk_start")
			.map((c) => c.arguments.kind),
		["inspect"],
	);
});
