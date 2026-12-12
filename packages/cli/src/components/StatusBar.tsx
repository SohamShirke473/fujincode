import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/index.ts";

const MODEL_NAME = "claude-sonnet-4";
const MODE = "build";

export function StatusBar() {
  const { theme, colors } = useTheme();

  return (
    <box
      width="100%"
      paddingX={1}
      flexDirection="row"
      justifyContent="flex-start"
      gap={2}
      alignItems="center"
    >
      <text attributes={TextAttributes.DIM}>
        {"mode: "}
        <span attributes={TextAttributes.BOLD} fg={colors.accent}>
          {MODE}
        </span>
      </text>
      <text attributes={TextAttributes.DIM}>
        {"model: "}
        <span attributes={TextAttributes.BOLD} fg={colors.text}>
          {MODEL_NAME}
        </span>
      </text>
      <text attributes={TextAttributes.DIM}>
        {"theme: "}
        <span attributes={TextAttributes.BOLD} fg={colors.accentMuted}>
          {theme.name}
        </span>
      </text>
    </box>
  );
}
