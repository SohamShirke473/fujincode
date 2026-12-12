import { TextAttributes } from "@opentui/core";
import { useEffect, useState } from "react";
import { useTheme } from "../../providers/index.ts";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export interface SpinnerProps {
  active: boolean;
  label?: string;
}

export function Spinner({ active, label = "Thinking..." }: SpinnerProps) {
  const { colors } = useTheme();
  const [frameIndex, setFrameIndex] = useState(0);

  useEffect(() => {
    if (!active) {
      setFrameIndex(0);
      return;
    }

    const timer = setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % FRAMES.length);
    }, 80);

    return () => {
      clearInterval(timer);
    };
  }, [active]);

  if (!active) return null;

  return (
    <text fg={colors.accent}>
      <span attributes={TextAttributes.BOLD}>{FRAMES[frameIndex]}</span>
      <span fg={colors.textMuted}>{` ${label}`}</span>
    </text>
  );
}
