import { TextAttributes } from "@opentui/core";
import type { AgentId } from "../../chat/types.ts";
import { useTheme } from "../../providers/index.ts";

export interface BotMessageProps {
  content: string;
  model: string;
  agent?: AgentId;
}

export function BotMessage({ content, model, agent }: BotMessageProps) {
  const { colors } = useTheme();

  return (
    <box
      width="100%"
      border={["left"]}
      borderStyle="single"
      borderColor={colors.border}
      paddingX={2}
      paddingY={1}
      marginBottom={1}
      flexDirection="column"
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={colors.primary} attributes={TextAttributes.BOLD}>
          fujin
          {agent ? (
            <span fg={colors.textMuted} attributes={TextAttributes.DIM}>
              {` · ${agent}`}
            </span>
          ) : null}
        </text>
        <text fg={colors.accentMuted} attributes={TextAttributes.DIM}>
          {model}
        </text>
      </box>
      <text fg={colors.text}>{content}</text>
    </box>
  );
}
