import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/index.ts";

export interface UserMessageProps {
  content: string;
}

export function UserMessage({ content }: UserMessageProps) {
  const { colors } = useTheme();

  return (
    <box
      width="100%"
      backgroundColor={colors.surface}
      paddingX={2}
      paddingY={1}
      marginBottom={1}
      flexDirection="column"
    >
      <text fg={colors.textBright}>
        <span fg={colors.accent} attributes={TextAttributes.BOLD}>
          {"❯ "}
        </span>
        {content}
      </text>
    </box>
  );
}
