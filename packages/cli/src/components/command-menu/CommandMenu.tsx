import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useEffect, useRef } from "react";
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
      borderColor="#3b82f6"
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
                backgroundColor={isSelected ? "#1e3a8a" : "transparent"}
              >
                <text
                  fg={isSelected ? "#ffffff" : "#e5e7eb"}
                  attributes={
                    isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                  }
                >
                  {`${isSelected ? "▶" : " "} ${cmd.value.padEnd(maxCommandWidth)}`}
                </text>
                <text fg={isSelected ? "#93c5fd" : "#6b7280"}>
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
