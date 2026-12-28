// Capture the packaged editor with the synthetic Desktop fixture.
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { mount } from "../tests/browser.mjs";

const source = await readFile("tests/fixtures/visual.qmd", "utf8");

for (const theme of ["dark", "light"]) {
	test(`Visual sample in ${theme} mode`, async (t) => {
		const { editor, click, page } = await mount(t, {
			source,
			theme,
			fileName: "visual.qmd",
			browser: {
				viewport: { width: 1024, height: 800 },
				deviceScaleFactor: 2,
				reducedMotion: "reduce",
			},
		});
		await click("Visual");
		await editor.locator(".v-equation math").waitFor();
		await editor.locator(".v-chunk .tok-number").first().waitFor();
		await editor.blur();
		await editor.evaluate((node) =>
			node.ownerDocument.fonts.ready.then(() => {}),
		);
		await page.screenshot({
			path: `test-results/visual-${theme}.png`,
			animations: "disabled",
			caret: "hide",
		});
	});
}
