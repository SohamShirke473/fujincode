import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/index.ts";

export interface ErrorMessageProps {
  message: string;
}

export function ErrorMessage({ message }: ErrorMessageProps) {
  const { colors } = useTheme();

  return (
    <box
      width="100%"
      border={["left"]}
      borderStyle="heavy"
      borderColor={colors.errorAccent}
      backgroundColor={colors.surface}
      paddingX={2}
      paddingY={1}
      marginBottom={1}
      flexDirection="column"
    >
      <text fg={colors.errorAccent} attributes={TextAttributes.BOLD}>
        error
      </text>
      <text fg={colors.error}>{message}</text>
    </box>
  );
}
