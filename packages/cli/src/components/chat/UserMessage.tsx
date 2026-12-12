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
      border={["left"]}
      borderStyle="heavy"
      borderColor={colors.accent}
      backgroundColor={colors.surface}
      paddingX={2}
      paddingY={1}
      marginBottom={1}
      flexDirection="column"
    >
      <text fg={colors.accent} attributes={TextAttributes.BOLD}>
        you
      </text>
      <text fg={colors.textBright}>{content}</text>
    </box>
  );
}
