import type {
  FinishReason,
  Message,
  MessagePart,
  TokenUsage,
} from "@fujincode/shared";
import type {
  AssistantModelMessage,
  LanguageModelUsage,
  ModelMessage,
} from "ai";
import {
  getCompactionSummary,
  isCompactionMessage,
  messagesSinceCompaction,
} from "./compact.ts";

type AssistantContentPart = Exclude<
  AssistantModelMessage["content"],
  string
>[number];
type PartProviderOptions = Extract<
  AssistantContentPart,
  { type: "tool-call" }
>["providerOptions"];

const VALID_FINISH_REASONS = new Set<FinishReason>([
  "stop",
  "length",
  "content-filter",
  "tool-calls",
  "error",
  "other",
  "unknown",
]);

export function normalizeFinishReason(
  reason: string | undefined,
): FinishReason {
  if (reason && VALID_FINISH_REASONS.has(reason as FinishReason)) {
    return reason as FinishReason;
  }
  return "unknown";
}

export function toTokenUsage(
  usage: LanguageModelUsage | undefined,
): TokenUsage {
  if (!usage) {
    return {};
  }

  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? null,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
  };
}

export function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  const sum = (
    x: number | null | undefined,
    y: number | null | undefined,
  ): number | null => {
    if (x == null && y == null) return null;
    return (x ?? 0) + (y ?? 0);
  };

  return {
    inputTokens: sum(a.inputTokens, b.inputTokens),
    outputTokens: sum(a.outputTokens, b.outputTokens),
    reasoningTokens: sum(a.reasoningTokens, b.reasoningTokens),
    cachedInputTokens: sum(a.cachedInputTokens, b.cachedInputTokens),
  };
}

function toJsonSafe(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

/**
 * Converts persisted `@fujincode/shared` messages into AI SDK `ModelMessage[]`.
 */
export function toModelMessages(
  messages: readonly Pick<Message, "role" | "parts">[],
): ModelMessage[] {
  const result: ModelMessage[] = [];

  for (const message of messagesSinceCompaction(messages)) {
    if (message.role === "error") continue;

    if (isCompactionMessage(message)) {
      result.push({
        role: "user",
        content: `Summary of the earlier conversation (older messages were compacted):\n\n${getCompactionSummary(message)}`,
      });
      continue;
    }

    if (message.role === "system") {
      const text = message.parts
        .filter(
          (p): p is Extract<MessagePart, { type: "text" }> => p.type === "text",
        )
        .map((p) => p.text)
        .join("\n");
      if (text) {
        result.push({ role: "system", content: text });
      }
      continue;
    }

    if (message.role === "user") {
      const text = message.parts
        .filter(
          (p): p is Extract<MessagePart, { type: "text" }> => p.type === "text",
        )
        .map((p) => p.text)
        .join("\n");
      if (text) {
        result.push({ role: "user", content: text });
      }
      continue;
    }

    // Assistant message: split interleaved assistant parts and tool results into valid ModelMessage turns
    type AssistantPart =
      | { type: "text"; text: string; providerOptions?: PartProviderOptions }
      | {
          type: "reasoning";
          text: string;
          providerOptions?: PartProviderOptions;
        }
      | {
          type: "tool-call";
          toolCallId: string;
          toolName: string;
          input: unknown;
          providerOptions?: PartProviderOptions;
        };

    type ToolPart = {
      type: "tool-result";
      toolCallId: string;
      toolName: string;
      output:
        | { type: "text"; value: string }
        | { type: "error-text"; value: string };
    };

    const resolvedToolCallIds = new Set<string>();
    for (const part of message.parts) {
      if (part.type === "tool-result") {
        resolvedToolCallIds.add(part.toolCallId);
      }
    }

    let assistantParts: AssistantPart[] = [];
    let toolParts: ToolPart[] = [];
    let pendingToolCalls: Array<{ toolCallId: string; toolName: string }> = [];

    const flushAssistant = () => {
      if (assistantParts.length > 0) {
        result.push({ role: "assistant", content: assistantParts });
        assistantParts = [];
      }
      if (pendingToolCalls.length > 0) {
        for (const tc of pendingToolCalls) {
          if (!resolvedToolCallIds.has(tc.toolCallId)) {
            resolvedToolCallIds.add(tc.toolCallId);
            toolParts.push({
              type: "tool-result",
              toolCallId: tc.toolCallId,
              toolName: tc.toolName,
              output: {
                type: "error-text",
                value: "Tool execution was aborted or did not complete.",
              },
            });
          }
        }
        pendingToolCalls = [];
      }
    };

    const flushTools = () => {
      if (toolParts.length > 0) {
        result.push({ role: "tool", content: toolParts });
        toolParts = [];
      }
    };

    for (const part of message.parts) {
      if (part.type === "text" && (part.text || part.providerMetadata)) {
        flushTools();
        assistantParts.push({
          type: "text",
          text: part.text,
          ...(part.providerMetadata
            ? { providerOptions: part.providerMetadata as PartProviderOptions }
            : {}),
        });
      } else if (
        part.type === "reasoning" &&
        (part.text || part.providerMetadata)
      ) {
        flushTools();
        assistantParts.push({
          type: "reasoning",
          text: part.text,
          ...(part.providerMetadata
            ? { providerOptions: part.providerMetadata as PartProviderOptions }
            : {}),
        });
      } else if (part.type === "tool-call") {
        flushTools();
        pendingToolCalls.push({
          toolCallId: part.toolCallId,
          toolName: part.toolName,
        });
        assistantParts.push({
          type: "tool-call",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          input: part.input,
          ...(part.providerMetadata
            ? { providerOptions: part.providerMetadata as PartProviderOptions }
            : {}),
        });
      } else if (part.type === "tool-result") {
        flushAssistant();
        toolParts.push({
          type: "tool-result",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          output: part.isError
            ? { type: "error-text", value: toJsonSafe(part.output) }
            : { type: "text", value: toJsonSafe(part.output) },
        });
      }
    }

    flushAssistant();
    flushTools();
  }

  return result;
}
