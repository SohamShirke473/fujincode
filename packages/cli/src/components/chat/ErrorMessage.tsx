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
      backgroundColor={colors.surface}
      paddingX={2}
      paddingY={1}
      marginBottom={1}
      flexDirection="column"
    >
      <text fg={colors.error}>
        <span fg={colors.errorAccent} attributes={TextAttributes.BOLD}>
          {"✕ error: "}
        </span>
        {message}
      </text>
    </box>
  );
}
