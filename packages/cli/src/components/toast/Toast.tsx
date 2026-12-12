import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useTheme } from "../../providers/ThemeProvider.tsx";
import type { ActiveToast, ToastVariant } from "./types.ts";

interface VariantStyle {
  borderColor: string;
  accentColor: string;
  icon: string;
}

const MAX_TOAST_WIDTH = 52;
const HORIZONTAL_MARGIN = 4;

export interface ToastProps {
  toast: ActiveToast | null;
}

export function Toast({ toast }: ToastProps) {
  const { width } = useTerminalDimensions();
  const { colors } = useTheme();

  if (!toast) {
    return null;
  }

  const variantStyles: Record<ToastVariant, VariantStyle> = {
    info: {
      borderColor: colors.info,
      accentColor: colors.infoAccent,
      icon: "ℹ",
    },
    success: {
      borderColor: colors.success,
      accentColor: colors.successAccent,
      icon: "✓",
    },
    error: {
      borderColor: colors.error,
      accentColor: colors.errorAccent,
      icon: "✕",
    },
  };

  const style = variantStyles[toast.variant];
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
      backgroundColor={colors.surface}
      paddingX={1}
      flexDirection="column"
    >
      {toast.title ? (
        <text fg={style.accentColor} attributes={TextAttributes.BOLD}>
          {`${style.icon} ${toast.title}`}
        </text>
      ) : null}
      <text fg={colors.text} wrapMode="word">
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
