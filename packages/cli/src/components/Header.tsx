import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/index.ts";

export function Header() {
  const { colors } = useTheme();

  return (
    <box
      width="100%"
      border
      borderStyle="single"
      borderColor={colors.border}
      paddingX={1}
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
    >
      <ascii-font font="tiny" text="FUJIN CODE" color={colors.accent} />
      <text attributes={TextAttributes.DIM}>AI Coding CLI</text>
    </box>
  );
}
