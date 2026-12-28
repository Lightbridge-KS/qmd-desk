import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
	getResourcePath,
	OpenAIFileEntrypointInputSchema,
	OpenAIUiToolMetadataSchema,
} from "@openai/mcp-extensions/server";
import { jobRequest, scopeRequest, startRequest } from "../protocol/jobs.ts";
import { recoveryRequest } from "../protocol/recovery.ts";
import { JobCoordinator } from "./jobs.ts";
import { RecoveryStore } from "./recovery.ts";
import { supervise } from "./worker.ts";

declare const QMD_VERSION: string;

function main(): void {
	const jobs = new JobCoordinator(__filename);
	const recovery = new RecoveryStore();
	const server = new McpServer({ name: "qmd-desk", version: QMD_VERSION });
	const resourceUri = "ui://qmd-desk/editor-v1";
	const mimeType = "text/html;profile=mcp-app";
	const html = readFileSync(join(__dirname, "editor.html"), "utf8");
	const appOnly = { ui: { visibility: ["app"] } };
	const readOnly = {
		readOnlyHint: true,
		destructiveHint: false,
		openWorldHint: false,
	};
	const pathOf = (meta: unknown): string | undefined => {
		try {
			return getResourcePath(meta);
		} catch {
			return;
		}
	};
	const response = (data: Record<string, unknown>) => ({
		content: [],
		structuredContent: data,
	});
	server.registerTool(
		"qmd_open",
		{
			title: "QMD Desk",
			description: "Open a local Quarto article in the file tab.",
			inputSchema: OpenAIFileEntrypointInputSchema,
			annotations: readOnly,
			_meta: {
				ui: { ...appOnly.ui, resourceUri },
				"openai/ui": OpenAIUiToolMetadataSchema.parse({
					entrypoints: [{ type: "file", extensions: [".qmd"] }],
				}),
			},
		},
		({ file }) => response({ file }),
	);
	server.registerResource(
		"qmd_editor",
		resourceUri,
		{ mimeType },
		async () => ({
			contents: [
				{
					uri: resourceUri,
					mimeType,
					text: html,
					_meta: { "openai/ui": { availableDisplayModes: ["fullscreen"] } },
				},
			],
		}),
	);
	server.registerTool(
		"desk_recovery",
		{
			title: "Recover local edits",
			description:
				"Keep or recover an unsaved copy in this session for the bound file.",
			inputSchema: recoveryRequest,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				openWorldHint: false,
			},
			_meta: appOnly,
		},
		({ request }, ctx) =>
			response(recovery.handle(request, pathOf(ctx.mcpReq._meta))),
	);
	server.registerTool(
		"desk_scope",
		{
			title: "Check local article",
			description:
				"Identify the project bound to the file tab without running Quarto.",
			inputSchema: scopeRequest,
			annotations: readOnly,
			_meta: appOnly,
		},
		async ({ owner }, ctx) =>
			response(await jobs.scope(owner, pathOf(ctx.mcpReq._meta))),
	);
	server.registerTool(
		"desk_start",
		{
			title: "Run trusted Quarto job",
			description:
				"Inspect, render or preview the author-approved saved article.",
			inputSchema: startRequest,
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				openWorldHint: true,
			},
			_meta: appOnly,
		},
		async (request, ctx) =>
			response(await jobs.start(request, pathOf(ctx.mcpReq._meta))),
	);
	server.registerTool(
		"desk_job",
		{
			title: "Check or stop this tab’s job",
			description: "Poll for a result or stop the tab's own Quarto process.",
			inputSchema: jobRequest,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				openWorldHint: false,
			},
			_meta: appOnly,
		},
		async (request, ctx) =>
			response(await jobs.control(request, pathOf(ctx.mcpReq._meta))),
	);
	server.server.onclose = () => jobs.close();
	const shutdown = () => {
		jobs.close();
		void server.close();
	};
	process.once("SIGINT", shutdown);
	process.once("SIGTERM", shutdown);
	process.stdin.once("end", () => jobs.close());
	void server.connect(new StdioServerTransport());
}
if (process.argv[2] === "--worker") supervise();
else main();
