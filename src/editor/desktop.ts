import { App } from "@modelcontextprotocol/ext-apps";
import {
	OpenAIExtensions,
	type OpenAIFileEntrypointInput,
	OpenAIFileEntrypointInputSchema,
} from "@openai/mcp-extensions/app";
import type { HostFiles, Snapshot, WriteResult } from "../core/session.ts";
import {
	type JobReply,
	jobReply,
	type Scope,
	type Start,
	scopeReply,
} from "../protocol/jobs.ts";
import {
	type RecoveryReply,
	type RecoveryRequest,
	recoveryReply,
} from "../protocol/recovery.ts";

declare const QMD_VERSION: string;

export function binary(source: string): string {
	const bytes = new TextEncoder().encode(source);
	let raw = "";
	for (let i = 0; i < bytes.length; i += 16384)
		raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
	return btoa(raw);
}
export async function digest(source: string): Promise<string> {
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(source),
	);
	return Array.from(new Uint8Array(hash), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}
type FileInput = OpenAIFileEntrypointInput["file"];
type DraftResult = "draft" | "copy" | "cancelled";
type ExportResult = "download" | "copy" | "cancelled";

export class DesktopAdapter implements HostFiles {
	readonly app = new App(
		{ name: "QMD Desk", version: QMD_VERSION },
		{},
		{ autoResize: false },
	);
	readonly extensions = new OpenAIExtensions(this.app);
	readonly owner = crypto.randomUUID();
	file?: FileInput;
	subscribed = false;
	private unwatch?: () => void;
	private connected = false;

	async connect(actions: {
		open: (file: FileInput) => void;
		dispose: () => Promise<void>;
		failed: () => void;
	}): Promise<void> {
		const theme = () => {
			const context = this.app.getHostContext();
			document.documentElement.dataset.theme =
				context?.theme ??
				(matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
			const bottom = (this.extensions.occludingRects ?? [])
				.filter(
					(r) => r.y + r.height >= innerHeight - 4 && r.y > innerHeight / 2,
				)
				.map((r) => innerHeight - r.y);
			document.documentElement.style.setProperty(
				"--bottom",
				`${Math.max(0, ...bottom)}px`,
			);
		};
		let opened = false;
		const ready = () => {
			if (this.connected && this.file && !opened) {
				opened = true;
				actions.open(this.file);
			}
		};
		const input = (raw: unknown) => {
			const parsed = OpenAIFileEntrypointInputSchema.safeParse(raw);
			if (
				!parsed.success ||
				!parsed.data.file.name.endsWith(".qmd") ||
				!parsed.data.file.resourceUri
			)
				return;
			if (this.file && this.file.resourceUri !== parsed.data.file.resourceUri) {
				actions.failed();
				return;
			}
			this.file = parsed.data.file;
			ready();
		};
		this.app.ontoolinput = (params) => input(params.arguments);
		this.app.ontoolresult = (result) => input(result.structuredContent);
		this.app.onhostcontextchanged = theme;
		this.app.onteardown = async () => {
			await actions.dispose();
			return {};
		};
		this.app.onclose = () => {
			if (this.connected) actions.failed();
		};
		await this.app.connect();
		this.connected = true;
		theme();
		ready();
	}
	async subscribe(notify: () => void): Promise<void> {
		const api = this.extensions.resources;
		if (!api || !this.file) throw Error("No host resource");
		const uri = this.file.resourceUri;
		this.unwatch = api.addUpdateHandler((n) => {
			if (n.params.uri === uri) notify();
		});
		try {
			await api.subscribe({ uri }, { timeout: 5000 });
			this.subscribed = true;
		} catch {
			this.subscribed = false;
		}
	}
	async read(): Promise<Snapshot> {
		const api = this.extensions.resources;
		if (!api || !this.file) throw Error("Unavailable resource");
		const uri = this.file.resourceUri;
		const result = await api.read(
			{ uri, representation: "blob" },
			{ timeout: 12000 },
		);
		const item = result.contents.find((entry) => entry.uri === uri);
		if (!item || !("blob" in item) || typeof item.blob !== "string")
			throw Error("Expected file bytes");
		const bytes = Uint8Array.from(atob(item.blob), (c) => c.charCodeAt(0));
		const source = new TextDecoder("utf-8", {
			fatal: true,
			ignoreBOM: true,
		}).decode(bytes);
		if (source.includes("\0")) throw Error("Binary file");
		return {
			source,
			etag: item.openaiMetadata?.etag,
			writable: item.openaiMetadata?.writable === true,
		};
	}
	async write(source: string, ifMatch: string): Promise<WriteResult> {
		const api = this.extensions.resources;
		if (!api || !this.file || !ifMatch.trim())
			throw Error("No conditional write");
		return api.write(
			this.file.resourceUri,
			{ blob: binary(source), ifMatch },
			{ timeout: 15000 },
		);
	}
	async draft(text: string): Promise<DraftResult> {
		if (!this.extensions.message) return "copy";
		try {
			const result = await this.extensions.message.send(
				{
					role: "user",
					content: [{ type: "text", text }],
					_meta: { "openai/message": { target: "active", send: false } },
				},
				{ timeout: 8000 },
			);
			return result.isError ? "cancelled" : "draft";
		} catch {
			return "copy";
		}
	}
	async download(source: string): Promise<ExportResult> {
		if (!this.app.getHostCapabilities()?.downloadFile) return "copy";
		try {
			const filename = encodeURIComponent(this.file?.name ?? "draft.qmd");
			const result = await this.app.downloadFile({
				contents: [
					{
						type: "resource",
						resource: {
							uri: `file:///draft-${filename}`,
							mimeType: "text/plain",
							blob: binary(source),
						},
					},
				],
			});
			return result.isError ? "cancelled" : "download";
		} catch {
			return "copy";
		}
	}
	async recovery(request: RecoveryRequest): Promise<RecoveryReply> {
		try {
			return recoveryReply.parse(await this.tool("desk_recovery", { request }));
		} catch {
			return { error: "UNAVAILABLE" };
		}
	}
	async scope(): Promise<Scope> {
		return scopeReply.parse(
			await this.tool("desk_scope", { owner: this.owner }),
		);
	}
	async start(data: Omit<Start, "owner" | "trusted">): Promise<JobReply> {
		return jobReply.parse(
			await this.tool("desk_start", {
				...data,
				owner: this.owner,
				trusted: true,
			}),
		);
	}
	async control(jobId: string, action: "status" | "stop"): Promise<JobReply> {
		return jobReply.parse(
			await this.tool("desk_job", { jobId, action, owner: this.owner }),
		);
	}
	async open(value: string, preview: boolean): Promise<boolean> {
		try {
			if (preview) {
				const u = new URL(value);
				if (
					u.protocol !== "http:" ||
					u.hostname !== "127.0.0.1" ||
					!u.port ||
					u.username ||
					u.password
				)
					return false;
				return !(await this.app.openLink({ url: u.href })).isError;
			}
			if (!this.extensions.files) return false;
			await this.extensions.files.open(value);
			return true;
		} catch {
			return false;
		}
	}
	async close(): Promise<void> {
		this.connected = false;
		this.unwatch?.();
		if (this.file && this.subscribed)
			await this.extensions.resources
				?.unsubscribe({ uri: this.file.resourceUri }, { timeout: 1500 })
				.catch(() => undefined);
	}
	private async tool(
		name: string,
		args: Record<string, unknown>,
	): Promise<unknown> {
		const result = await this.app.callServerTool(
			{ name, arguments: args },
			{ timeout: 15000 },
		);
		if (result.isError) throw Error("App tool unavailable");
		return result.structuredContent;
	}
}
