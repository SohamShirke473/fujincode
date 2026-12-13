import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useEffect, useRef } from "react";
import { useTheme } from "../../providers/index.ts";
import type { Command } from "./types.ts";

const MAX_VISIBLE_COMMANDS = 8;

export interface CommandMenuProps {
  isOpen: boolean;
  commands: Command[];
  selectedIndex: number;
}

export function CommandMenu({
  isOpen,
  commands,
  selectedIndex,
}: CommandMenuProps) {
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  const { colors } = useTheme();

  useEffect(() => {
    const scrollbox = scrollboxRef.current;
    if (!isOpen || !scrollbox) return;

    const viewportTop = scrollbox.scrollTop;
    const viewportBottom = viewportTop + MAX_VISIBLE_COMMANDS - 1;

    if (selectedIndex < viewportTop) {
      scrollbox.scrollTo({ x: 0, y: selectedIndex });
    } else if (selectedIndex > viewportBottom) {
      scrollbox.scrollTo({
        x: 0,
        y: selectedIndex - MAX_VISIBLE_COMMANDS + 1,
      });
    }
  }, [isOpen, selectedIndex]);

  if (!isOpen) return null;

  const maxCommandWidth = commands.reduce(
    (max, cmd) => Math.max(max, cmd.value.length),
    0,
  );
  const visibleRows = Math.min(MAX_VISIBLE_COMMANDS, commands.length);

  return (
    <box
      width="100%"
      border
      borderStyle="single"
      borderColor={colors.border}
      flexDirection="column"
    >
      {commands.length === 0 ? (
        <box paddingX={1}>
          <text attributes={TextAttributes.DIM}>No matching commands</text>
        </box>
      ) : (
        <scrollbox ref={scrollboxRef} width="100%" height={visibleRows} scrollY>
          {commands.map((cmd, index) => {
            const isSelected = index === selectedIndex;
            return (
              <box
                key={cmd.value}
                width="100%"
                height={1}
                flexDirection="row"
                gap={2}
                paddingX={1}
                backgroundColor={
                  isSelected ? colors.selectionBg : "transparent"
                }
              >
                <text
                  flexShrink={0}
                  fg={isSelected ? colors.selectionFg : colors.text}
                  attributes={
                    isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                  }
                >
                  {`${isSelected ? "▶" : " "} ${cmd.value.padEnd(maxCommandWidth)}`}
                </text>
                <text
                  flexShrink={1}
                  wrapMode="none"
                  fg={isSelected ? colors.accentMuted : colors.textMuted}
                >
                  {cmd.description}
                </text>
              </box>
            );
          })}
        </scrollbox>
      )}
    </box>
  );
}
