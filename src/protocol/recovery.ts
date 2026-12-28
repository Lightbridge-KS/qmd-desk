import { z } from "zod";

// Bound the browser payload as well as the retained copies. Never truncate.
const text = z.string().max(1_048_576);
export const recoveryCopy = z.strictObject({ base: text, source: text });
export type RecoveryCopy = z.infer<typeof recoveryCopy>;
const id = z.uuid();
const request = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("check") }),
	z.strictObject({
		kind: z.literal("write"),
		id: id.nullable(),
		nextId: id,
		draft: recoveryCopy,
	}),
	z.strictObject({ kind: z.literal("restore"), id }),
	z.strictObject({ kind: z.literal("clear"), id }),
]);
export const recoveryRequest = z.strictObject({ request });
export type RecoveryRequest = z.infer<typeof request>;
export const recoveryReply = z.union([
	z.strictObject({ state: z.literal("empty") }),
	z.strictObject({ state: z.literal("stored"), id }),
	z.strictObject({ state: z.literal("restored"), id, draft: recoveryCopy }),
	z.strictObject({
		error: z.enum(["NO_BINDING", "STALE_COPY", "LIMIT", "UNAVAILABLE"]),
	}),
]);
export type RecoveryReply = z.infer<typeof recoveryReply>;
