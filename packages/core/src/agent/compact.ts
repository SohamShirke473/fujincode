import type { Message, MessagePart } from "@fujincode/shared";
import { generateText, type LanguageModel } from "ai";

/** Prefix that marks a `system` message as a compaction summary. */
export const COMPACTION_MARKER = "[conversation-summary]";

export const DEFAULT_COMPACTION_THRESHOLD = 0.8;
const DEFAULT_CONTEXT_WINDOW = 128_000;
const SYSTEM_PROMPT_OVERHEAD_TOKENS = 4_000;
const COMPACTION_TIMEOUT_MS = 120_000;
const MAX_TRANSCRIPT_CHARS = 400_000;
const MAX_TOOL_OUTPUT_CHARS = 600;

type MessageLike = Pick<Message, "role" | "parts">;

function textOf(parts: readonly MessagePart[]): string {
  return parts
    .filter(
      (p): p is Extract<MessagePart, { type: "text" }> => p.type === "text",
    )
    .map((p) => p.text)
    .join("\n");
}

export function isCompactionMessage(message: MessageLike): boolean {
  return (
    message.role === "system" &&
    textOf(message.parts).startsWith(COMPACTION_MARKER)
  );
}

export function getCompactionSummary(message: MessageLike): string {
  return textOf(message.parts).slice(COMPACTION_MARKER.length).trim();
}

/** Returns the messages from the latest compaction summary onward (inclusive). */
export function messagesSinceCompaction<T extends MessageLike>(
  messages: readonly T[],
): T[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message && isCompactionMessage(message)) return messages.slice(i);
  }
  return [...messages];
}

/** Best-effort context window sizes by model id; falls back to 128k. */
export function getContextWindow(modelId: string): number {
  const id = modelId.toLowerCase();
  if (id.includes("gemini")) return 1_000_000;
  if (id.includes("claude")) return 200_000;
  if (/gpt-4\.1|gpt-5/.test(id)) return 400_000;
  if (/\bo[134]\b|o[134]-/.test(id)) return 200_000;
  return DEFAULT_CONTEXT_WINDOW;
}

function estimateTokens(messages: readonly MessageLike[]): number {
  let chars = 0;
  for (const m of messages) chars += JSON.stringify(m.parts).length;
  return Math.ceil(chars / 4) + SYSTEM_PROMPT_OVERHEAD_TOKENS;
}

export interface ShouldCompactOptions {
  readonly messages: readonly MessageLike[];
  readonly modelId: string;
  readonly contextWindow?: number;
  readonly threshold?: number;
}

/** True when the live (post-summary) history is near the context window. */
export function shouldCompact(options: ShouldCompactOptions): boolean {
  const window = options.contextWindow ?? getContextWindow(options.modelId);
  const threshold = options.threshold ?? DEFAULT_COMPACTION_THRESHOLD;
  const live = messagesSinceCompaction(options.messages);
  if (live.length < 4) return false;
  return estimateTokens(live) >= window * threshold;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… [truncated]`;
}

function buildTranscript(messages: readonly MessageLike[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role === "error") continue;
    if (isCompactionMessage(message)) {
      lines.push(`PREVIOUS SUMMARY:\n${getCompactionSummary(message)}`);
      continue;
    }
    const label = message.role.toUpperCase();
    for (const part of message.parts) {
      if (part.type === "text") lines.push(`${label}: ${part.text}`);
      else if (part.type === "tool-call") {
        lines.push(
          `TOOL CALL ${part.toolName}: ${truncate(JSON.stringify(part.input ?? null), MAX_TOOL_OUTPUT_CHARS)}`,
        );
      } else if (part.type === "tool-result") {
        const out =
          typeof part.output === "string"
            ? part.output
            : JSON.stringify(part.output ?? null);
        lines.push(
          `TOOL RESULT ${part.toolName}: ${truncate(out, MAX_TOOL_OUTPUT_CHARS)}`,
        );
      }
    }
  }
  const transcript = lines.join("\n\n");
  return transcript.length > MAX_TRANSCRIPT_CHARS
    ? transcript.slice(-MAX_TRANSCRIPT_CHARS)
    : transcript;
}

const COMPACTION_SYSTEM = [
  "You compress a coding-assistant conversation into a summary that lets the assistant continue seamlessly.",
  "Write concise markdown with these sections: Goal, Key decisions, Files read/changed (with paths), Current state, Open TODOs / next steps, User preferences & constraints.",
  "Preserve exact file paths, commands, identifiers and error messages that matter. Do not invent details. Do not restate AGENTS.md or skill listings; they are re-supplied in the system prompt every turn. Output only the summary.",
].join("\n");

export interface CompactConversationOptions {
  readonly model: LanguageModel;
  readonly messages: readonly MessageLike[];
  /** Optional user guidance on what to retain, e.g. from `/compact <focus>`. */
  readonly focus?: string;
  readonly abortSignal?: AbortSignal;
}

/** Summarizes the live history. Returns the summary text (with marker) or `null`. */
export async function compactConversation(
  options: CompactConversationOptions,
): Promise<string | null> {
  const transcript = buildTranscript(messagesSinceCompaction(options.messages));
  if (!transcript.trim()) return null;

  const timeout = AbortSignal.timeout(COMPACTION_TIMEOUT_MS);
  const abortSignal = options.abortSignal
    ? AbortSignal.any([options.abortSignal, timeout])
    : timeout;

  const focus = options.focus?.trim();
  const result = await generateText({
    model: options.model,
    system: COMPACTION_SYSTEM,
    prompt: `${focus ? `Focus especially on: ${focus}\n\n` : ""}<conversation>\n${transcript}\n</conversation>\n\nWrite the summary now.`,
    abortSignal,
  });

  const summary = result.text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  return summary ? `${COMPACTION_MARKER}\n${summary}` : null;
}
