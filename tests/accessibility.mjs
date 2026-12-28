// Scan only the packaged editor. Desktop owns the surrounding application.
// Record inconclusive rules separately for manual inspection.
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import axe from "axe-core";
import { mount } from "./browser.mjs";

const source = await readFile("tests/fixtures/visual.qmd", "utf8");

for (const theme of ["light", "dark"]) {
	test(`accessibility in ${theme} mode at full and sidebar widths`, async (t) => {
		const tab = await mount(t, {
			source,
			theme,
			browser: { viewport: { width: 1163, height: 840 } },
		});
		const { editor, page, click, frame, button, state } = tab;
		const app = page.frames().find((f) => f.url().endsWith("/ui"));
		assert(app);
		await app.addScriptTag({ content: axe.source });
		const manual = new Set();
		async function audit(label) {
			const { violations, incomplete } = await app.evaluate(async () => {
				const report = await window.axe.run(document, {
					iframes: false,
					runOnly: {
						type: "tag",
						values: [
							"wcag2a",
							"wcag2aa",
							"wcag21a",
							"wcag21aa",
							"wcag22aa",
							"best-practice",
						],
					},
				});
				return {
					violations: report.violations.map((v) => ({
						id: v.id,
						nodes: v.nodes.map((n) => [n.target, n.failureSummary]),
					})),
					incomplete: report.incomplete.map((item) => item.id),
				};
			});
			for (const id of incomplete) manual.add(id);
			assert.deepEqual(violations, [], `${theme} ${label}`);
		}
		await audit("source");
		await click("Visual");
		await editor.locator(".v-equation math").waitFor();
		await audit("visual");
		assert(await button("Edit equation in Source").isVisible());
		assert(await button("Text formatting").isVisible());
		await page.setViewportSize({ width: 300, height: 610 });
		await audit("compact");
		await editor.locator(".v-cell").nth(5).focus();
		await page.keyboard.press("Enter");
		const value = frame.getByRole("textbox", { name: "Cell text" });
		assert.equal(await value.inputValue(), "10");
		assert(await value.evaluate((n) => n === document.activeElement));
		await audit("cell");
		await click("Cancel");
		await button("More actions").focus();
		await page.keyboard.press("Enter");
		await audit("more");
		await click("Ask Codex");
		await audit("share");
		await page.keyboard.press("Escape");
		await click("More actions");
		await click("Hide toolbar now");
		await audit("focus");
		assert(await button("Show toolbar").isVisible());
		await page.keyboard.press("Escape");
		assert(await button("Source").isVisible());
		assert.deepEqual([state.calls, state.writes, state.messages], [[], [], []]);
		if (manual.size)
			t.diagnostic(`Needs manual review · ${[...manual].sort().join(", ")}`);
	});
}
