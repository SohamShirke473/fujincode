import { TextAttributes } from "@opentui/core";

const MODEL_NAME = "claude-sonnet-4";
const MODE = "build";

export function StatusBar() {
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
        <span attributes={TextAttributes.BOLD} fg="#60a5fa">
          {MODE}
        </span>
      </text>
      <text attributes={TextAttributes.DIM}>
        {"model: "}
        <span attributes={TextAttributes.BOLD} fg="#e5e7eb">
          {MODEL_NAME}
        </span>
      </text>
    </box>
  );
}
