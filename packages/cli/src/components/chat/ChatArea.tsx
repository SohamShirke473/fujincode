import { TextAttributes } from "@opentui/core";
import type { ChatMessage } from "../../chat/types.ts";
import { useTheme } from "../../providers/index.ts";
import { BotMessage } from "./BotMessage.tsx";
import { ErrorMessage } from "./ErrorMessage.tsx";
import { UserMessage } from "./UserMessage.tsx";

export interface ChatAreaProps {
  messages: ChatMessage[];
}

export function ChatArea({ messages }: ChatAreaProps) {
  const { colors } = useTheme();

  return (
    <scrollbox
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
                return <UserMessage key={msg.id} content={msg.content} />;
              case "assistant":
                return (
                  <BotMessage
                    key={msg.id}
                    content={msg.content}
                    model={msg.model}
                    agent={msg.agent}
                  />
                );
              case "error":
                return <ErrorMessage key={msg.id} message={msg.message} />;
              default:
                return null;
            }
          })
        )}
      </box>
    </scrollbox>
  );
}
