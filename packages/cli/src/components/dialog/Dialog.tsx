import { RGBA, TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useKeyboardLayer } from "../../providers/KeyboardLayerProvider.tsx";
import { useTheme } from "../../providers/ThemeProvider.tsx";
import type { DialogConfig } from "./types.ts";

const BACKDROP_BG = RGBA.fromInts(0, 0, 0, 150);
const DEFAULT_MAX_WIDTH = 60;
const HORIZONTAL_MARGIN = 4;

export const DIALOG_LAYER_ID = "dialog";

export interface DialogProps {
  dialog: DialogConfig | null;
  onClose: () => void;
}

export function Dialog({ dialog, onClose }: DialogProps) {
  const { isTopLayer } = useKeyboardLayer();
  const { colors } = useTheme();
  const dimensions = useTerminalDimensions();

  useKeyboard((key) => {
    if (!dialog || !isTopLayer(DIALOG_LAYER_ID)) return;

    if (key.name === "escape") {
      key.preventDefault();
      onClose();
    }
  });

  if (!dialog) {
    return null;
  }

  const maxWidth = dialog.maxWidth ?? DEFAULT_MAX_WIDTH;
  const dialogWidth = Math.max(
    20,
    Math.min(maxWidth, dimensions.width - HORIZONTAL_MARGIN),
  );
  const maxHeight = Math.max(6, dimensions.height - 2);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI <box> has no ARIA role prop
    <box
      position="absolute"
      left={0}
      top={0}
      width={dimensions.width}
      height={dimensions.height}
      justifyContent="center"
      alignItems="center"
      backgroundColor={BACKDROP_BG}
      zIndex={50}
      onMouseDown={() => onClose()}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI <box> has no ARIA role prop */}
      <box
        width={dialogWidth}
        maxHeight={maxHeight}
        overflow="hidden"
        border
        borderStyle="single"
        borderColor={colors.border}
        backgroundColor={colors.surface}
        paddingX={2}
        paddingY={1}
        flexDirection="column"
        gap={1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <box
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
        >
          <text fg={colors.accent} attributes={TextAttributes.BOLD}>
            {dialog.title}
          </text>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: OpenTUI <text> has no ARIA role prop */}
          <text attributes={TextAttributes.DIM} onMouseDown={() => onClose()}>
            esc
          </text>
        </box>
        <box flexDirection="column">{dialog.children}</box>
      </box>
    </box>
  );
}
