import { z } from "zod";

export const scopeRequest = z.strictObject({ owner: z.uuid() });
export const formatKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,99}$/);
export const startRequest = scopeRequest.extend({
	permit: z.uuid(),
	trusted: z.literal(true),
	digest: z.string().regex(/^[0-9a-f]{64}$/),
	kind: z.enum(["inspect", "render", "preview"]),
	format: formatKey.optional(),
});
export const jobRequest = scopeRequest.extend({
	jobId: z.uuid(),
	action: z.enum(["status", "stop"]),
});
export const errorCode = z.enum([
	"NO_BINDING",
	"TRUST_REQUIRED",
	"BUSY",
	"UNSUPPORTED",
	"STALE_INPUT",
	"OUTPUT_UNVERIFIED",
	"QUARTO_FAILED",
	"STOPPED",
	"EXPIRED",
	"NO_JOB",
	"CLEANUP_FAILED",
]);
export const target = z.strictObject({
	key: formatKey,
	base: z.enum(["html", "pdf", "docx"]),
	configured: z.boolean().default(true),
});
export const unavailable = z.strictObject({
	configured: z.boolean(),
	key: z.string().max(100),
	reason: z.enum(["project", "format", "destination"]),
});
export type Unavailable = z.infer<typeof unavailable>;
export const failure = z.strictObject({
	error: errorCode,
	log: z.string().max(8192).optional(),
});
export const scopeReply = z.union([
	failure,
	z.strictObject({ permit: z.uuid(), directory: z.string(), file: z.string() }),
]);
export const jobState = z.strictObject({
	jobId: z.uuid(),
	phase: z.enum(["starting", "running", "ready", "done", "failed", "stopped"]),
	logTruncated: z.boolean().optional(),
	log: z.string().max(8192).optional(),
	error: errorCode.optional(),
	formats: z.array(target).optional(),
	unavailable: z.array(unavailable).optional(),
	output: z.string().optional(),
	url: z.url({ protocol: /^http$/, hostname: /^127\.0\.0\.1$/ }).optional(),
});
export const jobReply = z.union([failure, jobState]);
export type Scope = z.infer<typeof scopeReply>;
export type Start = z.infer<typeof startRequest>;
export type JobCommand = z.infer<typeof jobRequest>;
export type State = z.infer<typeof jobState>;
export type JobReply = z.infer<typeof jobReply>;
export type Failure = z.infer<typeof errorCode>;
export type Target = z.infer<typeof target>;

export function terminal(phase: State["phase"]): boolean {
	return phase === "done" || phase === "failed" || phase === "stopped";
}
