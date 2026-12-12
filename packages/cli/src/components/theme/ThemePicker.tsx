import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import {
  useDialog,
  useKeyboardLayer,
  useTheme,
  useToast,
} from "../../providers/index.ts";
import type { ThemeId } from "../../theme/index.ts";
import { DIALOG_LAYER_ID } from "../dialog/index.ts";

const MAX_VISIBLE_THEMES = 10;

export interface ThemePickerProps {
  initialThemeId: ThemeId;
  onConfirm: () => void;
}

export function ThemePicker({ initialThemeId, onConfirm }: ThemePickerProps) {
  const { themes, colors, setTheme, previewTheme } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const dialog = useDialog();
  const toast = useToast();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);

  const initialIndex = Math.max(
    0,
    themes.findIndex((t) => t.id === initialThemeId),
  );
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);

  useEffect(() => {
    const scrollbox = scrollboxRef.current;
    if (!scrollbox) return;

    const viewportTop = scrollbox.scrollTop;
    const viewportBottom = viewportTop + MAX_VISIBLE_THEMES - 1;

    if (selectedIndex < viewportTop) {
      scrollbox.scrollTo({ x: 0, y: selectedIndex });
    } else if (selectedIndex > viewportBottom) {
      scrollbox.scrollTo({
        x: 0,
        y: selectedIndex - MAX_VISIBLE_THEMES + 1,
      });
    }
  }, [selectedIndex]);

  useKeyboard((key) => {
    if (!isTopLayer(DIALOG_LAYER_ID)) return;

    if (key.name === "up") {
      key.preventDefault();
      setSelectedIndex((prev) => {
        const next = prev <= 0 ? themes.length - 1 : prev - 1;
        const target = themes[next];
        if (target) previewTheme(target.id);
        return next;
      });
      return;
    }

    if (key.name === "down") {
      key.preventDefault();
      setSelectedIndex((prev) => {
        const next = prev >= themes.length - 1 ? 0 : prev + 1;
        const target = themes[next];
        if (target) previewTheme(target.id);
        return next;
      });
      return;
    }

    if (key.name === "return") {
      key.preventDefault();
      const selected = themes[selectedIndex];
      if (!selected) return;

      onConfirm();
      void setTheme(selected.id)
        .then(() => {
          toast.show({
            message: `Theme set to ${selected.name}`,
            variant: "success",
          });
        })
        .catch(() => {
          toast.show({
            message: "Failed to save theme preference",
            variant: "error",
          });
        });
      dialog.close();
    }
  });

  const maxNameWidth = themes.reduce(
    (max, item) => Math.max(max, item.name.length),
    0,
  );
  const visibleRows = Math.min(MAX_VISIBLE_THEMES, themes.length);
  const selectedTheme = themes[selectedIndex];

  return (
    <box flexDirection="column" gap={1}>
      <scrollbox ref={scrollboxRef} width="100%" height={visibleRows} scrollY>
        {themes.map((item, index) => {
          const isSelected = index === selectedIndex;
          const isSaved = item.id === initialThemeId;
          return (
            <box
              key={item.id}
              width="100%"
              height={1}
              flexDirection="row"
              justifyContent="space-between"
              paddingX={1}
              backgroundColor={isSelected ? colors.selectionBg : "transparent"}
            >
              <text
                fg={isSelected ? colors.selectionFg : colors.text}
                attributes={
                  isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                }
              >
                {`${isSelected ? "▶" : " "} ${item.name.padEnd(maxNameWidth)}${isSaved ? " *" : "  "}`}
              </text>
              <text>
                <span fg={item.colors.primary}>{"●"}</span>{" "}
                <span fg={item.colors.accent}>{"●"}</span>{" "}
                <span fg={item.colors.success}>{"●"}</span>{" "}
                <span fg={item.colors.error}>{"●"}</span>
              </text>
            </box>
          );
        })}
      </scrollbox>
      {selectedTheme ? (
        <text fg={colors.textMuted}>{selectedTheme.description}</text>
      ) : null}
      <text attributes={TextAttributes.DIM}>
        {"↑/↓ preview  •  Enter save  •  Esc cancel"}
      </text>
    </box>
  );
}
