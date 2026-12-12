import { TextAttributes } from "@opentui/core";

export function Header() {
  return (
    <box
      width="100%"
      border
      borderStyle="single"
      borderColor="#3b82f6"
      paddingX={1}
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
    >
      <ascii-font font="tiny" text="FUJIN CODE" color="#60a5fa" />
      <text attributes={TextAttributes.DIM}>AI Coding CLI</text>
    </box>
  );
}
