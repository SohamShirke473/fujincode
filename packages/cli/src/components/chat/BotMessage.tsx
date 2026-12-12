import { TextAttributes } from "@opentui/core";
import type {
  AgentId,
  MessagePart,
  MessageStatus,
  TokenUsage,
} from "../../chat/types.ts";
import { useTheme } from "../../providers/index.ts";
import { extractShortToolError, ToolCallBlock } from "./ToolCallBlock.tsx";

export interface BotMessageProps {
  parts: MessagePart[];
  model?: string | null;
  provider?: string | null;
  agent?: AgentId | null;
  status?: MessageStatus;
  usage?: TokenUsage;
}

const MAX_REASONING_PREVIEW = 240;

function truncateInline(value: string, maxLength: number): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLength - 1).trimEnd()}…`;
}

function formatTokenUsage(usage?: TokenUsage): string {
  if (!usage) return "";
  const input = usage.inputTokens;
  const output = usage.outputTokens;
  if (input == null && output == null) return "";
  return `${input ?? 0}→${output ?? 0} tok`;
}

interface KeyedPart {
  key: string;
  part: MessagePart;
}

function buildKeyedParts(parts: MessagePart[]): KeyedPart[] {
  const counts = new Map<string, number>();
  return parts.map((part) => {
    const base =
      part.type === "tool-call"
        ? `tool-call:${part.toolCallId}`
        : part.type === "tool-result"
          ? `tool-result:${part.toolCallId}`
          : part.type === "file"
            ? `file:${part.url}`
            : part.type;
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    return {
      key: count === 1 ? base : `${base}:${count}`,
      part,
    };
  });
}

export function BotMessage({
  parts,
  model,
  provider,
  agent,
  status = "complete",
  usage,
}: BotMessageProps) {
  const { colors, syntaxStyle } = useTheme();

  const toolResultsByCallId = new Map<
    string,
    Extract<MessagePart, { type: "tool-result" }>
  >();
  const toolCallIds = new Set<string>();

  for (const part of parts) {
    if (part.type === "tool-call") {
      toolCallIds.add(part.toolCallId);
    } else if (part.type === "tool-result") {
      toolResultsByCallId.set(part.toolCallId, part);
    }
  }

  const keyedParts = buildKeyedParts(parts);
  const hasText = parts.some(
    (part) => part.type === "text" && part.text.length > 0,
  );
  const modelLabel =
    provider && model ? `${provider}/${model}` : (model ?? provider ?? "");
  const usageLabel = formatTokenUsage(usage);
  const metaLabel = [modelLabel, usageLabel].filter(Boolean).join(" · ");

  return (
    <box
      width="100%"
      paddingX={1}
      paddingBottom={1}
      marginBottom={1}
      flexDirection="column"
      gap={0}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={colors.primary} attributes={TextAttributes.BOLD}>
          fujin
          {agent ? (
            <span fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {` · ${agent}`}
            </span>
          ) : null}
          {status === "aborted" ? (
            <span fg={colors.errorAccent} attributes={TextAttributes.DIM}>
              {" (aborted)"}
            </span>
          ) : null}
          {status === "error" ? (
            <span fg={colors.errorAccent} attributes={TextAttributes.DIM}>
              {" (error)"}
            </span>
          ) : null}
        </text>
        {metaLabel ? (
          <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
            {metaLabel}
          </text>
        ) : null}
      </box>

      {keyedParts.map(({ key, part }) => {
        switch (part.type) {
          case "reasoning": {
            const preview = truncateInline(part.text, MAX_REASONING_PREVIEW);
            if (!preview) return null;
            return (
              <text
                key={key}
                fg={colors.textMuted}
                attributes={TextAttributes.DIM}
              >
                {`thinking: ${preview}`}
              </text>
            );
          }

          case "tool-call":
            return (
              <ToolCallBlock
                key={key}
                call={part}
                result={toolResultsByCallId.get(part.toolCallId)}
              />
            );

          case "tool-result": {
            if (toolCallIds.has(part.toolCallId)) {
              return null;
            }
            const errorDetail = part.isError
              ? extractShortToolError(part.output)
              : "";
            return (
              <text key={key}>
                <span fg={colors.accentMuted}>{"› "}</span>
                <span fg={colors.textMuted}>{part.toolName}</span>{" "}
                {part.isError ? (
                  <span fg={colors.error}>
                    {errorDetail ? `✕ ${errorDetail}` : "✕"}
                  </span>
                ) : (
                  <span fg={colors.success}>{"✓"}</span>
                )}
              </text>
            );
          }

          case "text": {
            if (!part.text) return null;
            return (
              <markdown
                key={key}
                width="100%"
                content={part.text}
                syntaxStyle={syntaxStyle}
                streaming={status === "streaming"}
                conceal
              />
            );
          }

          case "error": {
            return (
              <text key={key} fg={colors.error}>
                {part.message}
              </text>
            );
          }

          case "file": {
            return (
              <text
                key={key}
                fg={colors.textMuted}
                attributes={TextAttributes.DIM}
              >
                {`[file: ${part.filename ?? part.url}]`}
              </text>
            );
          }

          default:
            return null;
        }
      })}

      {status === "streaming" && !hasText ? (
        <text fg={colors.accentMuted} attributes={TextAttributes.DIM}>
          {"▍"}
        </text>
      ) : null}
    </box>
  );
}
