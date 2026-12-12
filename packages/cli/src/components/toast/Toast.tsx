import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import type { ActiveToast, ToastVariant } from "./types.ts";

interface VariantStyle {
  borderColor: string;
  accentColor: string;
  icon: string;
}

const VARIANT_STYLES: Record<ToastVariant, VariantStyle> = {
  info: {
    borderColor: "#3b82f6",
    accentColor: "#60a5fa",
    icon: "ℹ",
  },
  success: {
    borderColor: "#22c55e",
    accentColor: "#4ade80",
    icon: "✓",
  },
  error: {
    borderColor: "#ef4444",
    accentColor: "#f87171",
    icon: "✕",
  },
};

const SURFACE_BG = "#111827";
const MESSAGE_FG = "#e5e7eb";
const MAX_TOAST_WIDTH = 52;
const HORIZONTAL_MARGIN = 4;

export interface ToastProps {
  toast: ActiveToast | null;
}

export function Toast({ toast }: ToastProps) {
  const { width } = useTerminalDimensions();

  if (!toast) {
    return null;
  }

  const style = VARIANT_STYLES[toast.variant];
  const maxWidth = Math.max(
    16,
    Math.min(MAX_TOAST_WIDTH, width - HORIZONTAL_MARGIN),
  );

  return (
    <box
      position="absolute"
      top={1}
      right={2}
      zIndex={100}
      maxWidth={maxWidth}
      border
      borderStyle="single"
      borderColor={style.borderColor}
      backgroundColor={SURFACE_BG}
      paddingX={1}
      flexDirection="column"
    >
      {toast.title ? (
        <text fg={style.accentColor} attributes={TextAttributes.BOLD}>
          {`${style.icon} ${toast.title}`}
        </text>
      ) : null}
      <text fg={MESSAGE_FG} wrapMode="word">
        {toast.title ? (
          toast.message
        ) : (
          <>
            <span fg={style.accentColor} attributes={TextAttributes.BOLD}>
              {`${style.icon} `}
            </span>
            {toast.message}
          </>
        )}
      </text>
    </box>
  );
}
