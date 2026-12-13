import { TextAttributes } from "@opentui/core";
import type { Message, MessagePart } from "../../chat/types.ts";
import { useTheme } from "../../providers/index.ts";
import { BotMessage } from "./BotMessage.tsx";
import { ErrorMessage } from "./ErrorMessage.tsx";
import { UserMessage } from "./UserMessage.tsx";

export interface ChatAreaProps {
  messages: Message[];
  sessionId?: string;
}

function extractText(parts: MessagePart[]): string {
  return parts
    .filter(
      (part): part is Extract<MessagePart, { type: "text" }> =>
        part.type === "text",
    )
    .map((part) => part.text)
    .join("\n");
}

function extractErrorText(parts: MessagePart[]): string {
  const errors = parts
    .filter(
      (part): part is Extract<MessagePart, { type: "error" }> =>
        part.type === "error",
    )
    .map((part) => part.message);
  if (errors.length > 0) {
    return errors.join("\n");
  }
  const fallback = extractText(parts);
  return fallback || "An unexpected error occurred";
}

export function ChatArea({ messages, sessionId }: ChatAreaProps) {
  const { colors } = useTheme();

  return (
    <scrollbox
      key={sessionId}
      flexGrow={1}
      flexBasis={0}
      minHeight={0}
      width="100%"
      scrollY
      stickyScroll
      stickyStart="bottom"
    >
      <box flexDirection="column" width="100%" paddingX={2} paddingY={1}>
        {messages.length === 0 ? (
          <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
            Ready. Type a prompt or /help to begin.
          </text>
        ) : (
          messages.map((msg) => {
            switch (msg.role) {
              case "user":
                return (
                  <UserMessage key={msg.id} content={extractText(msg.parts)} />
                );
              case "assistant": {
                if (
                  msg.status === "error" &&
                  msg.parts.length > 0 &&
                  msg.parts.every((part) => part.type === "error")
                ) {
                  return (
                    <ErrorMessage
                      key={msg.id}
                      message={extractErrorText(msg.parts)}
                    />
                  );
                }

                return (
                  <BotMessage
                    key={msg.id}
                    parts={msg.parts}
                    model={msg.model}
                    provider={msg.provider}
                    agent={msg.agent}
                    status={msg.status}
                    usage={{
                      inputTokens: msg.inputTokens,
                      outputTokens: msg.outputTokens,
                      reasoningTokens: msg.reasoningTokens,
                      cachedInputTokens: msg.cachedInputTokens,
                    }}
                  />
                );
              }
              case "error":
                return (
                  <ErrorMessage
                    key={msg.id}
                    message={extractErrorText(msg.parts)}
                  />
                );
              case "system":
                return (
                  <box key={msg.id} width="100%" paddingX={2} marginBottom={1}>
                    <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
                      {
                        "✂ Conversation compacted — earlier messages were summarized"
                      }
                    </text>
                  </box>
                );
              default:
                return null;
            }
          })
        )}
      </box>
    </scrollbox>
  );
}
