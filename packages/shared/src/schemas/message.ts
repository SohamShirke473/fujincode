import { z } from "zod";
import { AgentIdSchema } from "./agent.ts";

export const MessageRoleSchema = z.enum([
  "user",
  "assistant",
  "system",
  "error",
]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const MessageStatusSchema = z.enum([
  "streaming",
  "complete",
  "aborted",
  "error",
]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const FinishReasonSchema = z.enum([
  "stop",
  "length",
  "content-filter",
  "tool-calls",
  "error",
  "other",
  "unknown",
]);
export type FinishReason = z.infer<typeof FinishReasonSchema>;

export const ToolStateSchema = z.enum([
  "input-streaming",
  "input-available",
  "output-available",
  "output-error",
]);
export type ToolState = z.infer<typeof ToolStateSchema>;

export const ProviderMetadataSchema = z.record(
  z.string(),
  z.record(z.string(), z.unknown()),
);
export type MessageProviderMetadata = z.infer<typeof ProviderMetadataSchema>;

export const TextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
  providerMetadata: ProviderMetadataSchema.optional(),
});

export const ReasoningPartSchema = z.object({
  type: z.literal("reasoning"),
  text: z.string(),
  providerMetadata: ProviderMetadataSchema.optional(),
});

export const ToolCallPartSchema = z.object({
  type: z.literal("tool-call"),
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  state: ToolStateSchema.default("input-available"),
  input: z.unknown(),
  providerMetadata: ProviderMetadataSchema.optional(),
});

export const ToolResultPartSchema = z.object({
  type: z.literal("tool-result"),
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  output: z.unknown(),
  isError: z.boolean().optional(),
});

export const FilePartSchema = z.object({
  type: z.literal("file"),
  mediaType: z.string().min(1),
  url: z.string().min(1),
  filename: z.string().optional(),
});

export const ErrorPartSchema = z.object({
  type: z.literal("error"),
  message: z.string(),
});

export const MessagePartSchema = z.discriminatedUnion("type", [
  TextPartSchema,
  ReasoningPartSchema,
  ToolCallPartSchema,
  ToolResultPartSchema,
  FilePartSchema,
  ErrorPartSchema,
]);
export type MessagePart = z.infer<typeof MessagePartSchema>;

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().nullable().optional(),
  outputTokens: z.number().int().nonnegative().nullable().optional(),
  reasoningTokens: z.number().int().nonnegative().nullable().optional(),
  cachedInputTokens: z.number().int().nonnegative().nullable().optional(),
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export const MessageSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  role: MessageRoleSchema,
  parts: z.array(MessagePartSchema),
  agent: AgentIdSchema.nullable(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: MessageStatusSchema,
  finishReason: FinishReasonSchema.nullable(),
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  reasoningTokens: z.number().int().nonnegative().nullable(),
  cachedInputTokens: z.number().int().nonnegative().nullable(),
  createdAt: z.date(),
});
export type Message = z.infer<typeof MessageSchema>;
