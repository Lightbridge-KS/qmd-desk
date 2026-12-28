// Test the built HTML in a real browser against a synthetic MCP App host.
// No Desktop APIs, real project documents or external network are used here.
import { strict as assert } from "node:assert";
import { mkdir, readFile } from "node:fs/promises";
import { after, before } from "node:test";
import { chromium } from "playwright";

const html = await readFile("plugins/qmd-desk/dist/editor.html", "utf8");
export const source = await readFile("tests/fixtures/article.qmd", "utf8");
export const sentence = "We used a value of 10 events per predictor.";
let browser;
before(async () => {
	browser = await chromium.launch({ channel: "chromium" });
	await mkdir("test-results", { recursive: true });
});
after(() => browser?.close());

export async function mount(t, options = {}) {
	const file = {
		name: options.fileName ?? "article.qmd",
		resourceUri: "host-resource://synthetic",
	};
	const context = await browser.newContext({
		viewport: { width: 870, height: 775 },
		...options.browser,
	});
	const page = await context.newPage();
	page.setDefaultTimeout(4500);
	const state = {
		disk: options.source ?? source,
		etag: "v1",
		writes: [],
		events: [],
		messages: [],
		downloads: [],
		calls: [],
		recovery: [],
		links: [],
		errors: [],
	};
	t.after(async () => {
		if (!t.passed)
			console.log({
				events: state.events,
				errors: state.errors,
				screen: await frame
					.locator("body")
					.innerText({ timeout: 600 })
					.catch(() => "..."),
			});
		await context.close();
		assert.deepEqual(state.errors, []);
	});
	page.on("pageerror", (e) => state.errors.push(e.message));
	const frame = page.frameLocator("iframe");
	const editor = frame.locator(".cm-content");
	const button = (name) => frame.getByRole("button", { name, exact: true });
	const click = async (name) => button(name).click();
	await page.route("**/*", async (route) => {
		const url = route.request().url();
		if (url === "https://editor.test/")
			return route.fulfill({
				contentType: "text/html",
				body: "<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:none}</style><iframe title='Test app' src='/ui'></iframe>",
			});
		if (url === "https://editor.test/ui")
			return route.fulfill({ contentType: "text/html", body: html });
		state.errors.push("Unexpected browser request");
		await route.abort();
	});
	await page.exposeFunction("invokeHost", async ({ method, params, id }) => {
		state.events.push(method);
		switch (method) {
			case "ui/initialize":
				return {
					protocolVersion: params.protocolVersion,
					hostInfo: { name: "qmd_fixture", version: "0.1.0" },
					hostContext: {
						displayMode: "fullscreen",
						theme: options.theme ?? "dark",
					},
					hostCapabilities: {
						serverTools: {},
						serverResources: {},
						message: { text: {} },
						openLinks: {},
						...(options.download ? { downloadFile: {} } : {}),
						experimental: {
							"openai/resource": {},
							...(options.message === false ? {} : { "openai/message": {} }),
						},
					},
				};
			case "resources/read":
				return {
					contents: [
						{
							uri: file.resourceUri,
							blob: Buffer.from(state.disk).toString("base64"),
							_meta: {
								"openai/resource": {
									writable: true,
									...(options.noEtag ? {} : { etag: state.etag }),
								},
							},
						},
					],
				};
			case "resources/subscribe":
			case "resources/unsubscribe":
				return {};
			case "openai/resources/write": {
				state.writes.push(params);
				await options.beforeWrite?.();
				if (options.sizeLimit) return { outcome: "too-large", maxBytes: 60 };
				if (params.ifMatch !== state.etag)
					return { outcome: "conflict", etag: state.etag };
				state.disk = Buffer.from(params.blob, "base64").toString("utf8");
				state.etag = `v${state.writes.length + 1}`;
				return { outcome: "saved", etag: state.etag };
			}
			case "ui/open-link":
				state.links.push(params.url);
				return {};
			case "ui/message":
				state.messages.push(params);
				return {};
			case "ui/download-file":
				state.downloads.push(params);
				return options.download === "deny" ? { isError: true } : {};
			case "tools/call": {
				if (params.name === "desk_recovery")
					state.recovery.push(params.arguments.request.kind);
				else state.calls.push(params);
				const result = (await options.job?.(params)) ?? { error: "NO_BINDING" };
				return { content: [], structuredContent: result };
			}
			default:
				if (id !== undefined) state.errors.push(method);
				return {};
		}
	});
	await page.addInitScript(
		({ file, disableTools }) => {
			if (window === window.parent) {
				window.addEventListener("message", async (e) => {
					if (e.data.jsonrpc !== "2.0" || !e.data.method) return;
					const { method, id } = e.data;
					const result = await window.invokeHost(e.data);
					const reply = (packet) =>
						e.source.postMessage({ jsonrpc: "2.0", ...packet }, e.origin);
					if (id !== undefined) reply({ id, result });
					if (method === "ui/notifications/initialized")
						reply({
							method: "ui/notifications/tool-input",
							params: { arguments: { file } },
						});
				});
			} else {
				window.tools = new Map();
				const modelContext = disableTools
					? undefined
					: {
							registerTool: (tool) => window.tools.set(tool.name, tool),
							unregisterTool: (key) => window.tools.delete(key),
						};
				for (const target of [document, navigator])
					Object.defineProperty(target, "modelContext", {
						value: modelContext,
						configurable: true,
					});
			}
		},
		{ file, disableTools: options.disableTools },
	);
	await page.goto("https://editor.test/");
	await editor.waitFor({ state: "visible" });
	for (const id of ["conflict", "jobs", "review"])
		assert.equal(
			await frame.locator(`#${id}`).isVisible(),
			false,
			`${id} should start hidden`,
		);
	const tool = (name, args) =>
		editor.evaluate(
			async (_node, { name, args }) =>
				JSON.parse(await window.tools.get(name).execute(args)),
			{ name, args },
		);
	const update = () =>
		page.evaluate(
			(uri) =>
				document.querySelector("iframe").contentWindow.postMessage(
					{
						jsonrpc: "2.0",
						method: "notifications/resources/updated",
						params: { uri },
					},
					location.origin,
				),
			file.resourceUri,
		);
	const select = async () => {
		await editor.getByText(sentence, { exact: true }).last().click();
		await page.keyboard.press("Home");
		await page.keyboard.press("Shift+End");
	};
	const teardown = () =>
		page.evaluate(
			() =>
				new Promise((resolve, reject) => {
					const tab = document.querySelector("iframe").contentWindow;
					function finished(event) {
						if (event.source !== tab || event.data?.id !== "end-test") return;
						window.removeEventListener("message", finished);
						if (event.data.error) reject(Error(event.data.error.message));
						else resolve();
					}
					window.addEventListener("message", finished);
					tab.postMessage(
						{
							jsonrpc: "2.0",
							id: "end-test",
							method: "ui/resource-teardown",
							params: {},
						},
						location.origin,
					);
				}),
		);
	// A file tab can disappear without a teardown request or beforeunload.
	// Reuse only the host and disk, never the old document or WebMCP tools.
	const remount = async () => {
		await page.locator("iframe").evaluate((old) => {
			old.replaceWith(old.cloneNode(false));
		});
		await editor.or(button("Restore draft")).waitFor({ state: "visible" });
	};
	return {
		page,
		state,
		editor,
		frame,
		button,
		click,
		tool,
		update,
		select,
		teardown,
		remount,
	};
}
