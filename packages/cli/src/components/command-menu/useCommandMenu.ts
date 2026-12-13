import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useKeyboardLayer } from "../../providers/index.ts";
import { COMMANDS } from "./commands.ts";
import type { Command, CommandContext } from "./types.ts";

const COMMAND_MENU_LAYER_ID = "command-menu";

export interface UseCommandMenuOptions {
  commands?: Command[];
  context: CommandContext;
  disabled?: boolean;
  onExecuted?: () => void;
  onInsertText?: (text: string) => void;
}

export function useCommandMenu({
  commands = COMMANDS,
  context,
  disabled = false,
  onExecuted,
  onInsertText,
}: UseCommandMenuOptions) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const { push, pop, isTopLayer } = useKeyboardLayer();

  const filteredCommands = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return commands;
    return commands.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(normalized) ||
        cmd.value.toLowerCase().includes(normalized),
    );
  }, [commands, query]);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
    setSelectedIndex(0);
  }, []);

  useEffect(() => {
    if (disabled && isOpen) {
      close();
    }
  }, [disabled, isOpen, close]);

  const handleInputChange = useCallback(
    (text: string) => {
      if (!disabled && text.startsWith("/") && !/\s/.test(text)) {
        setIsOpen(true);
        setQuery(text.slice(1));
        setSelectedIndex(0);
      } else {
        setIsOpen(false);
        setQuery("");
        setSelectedIndex(0);
      }
    },
    [disabled],
  );

  const executeCommand = useCallback(
    async (command: Command) => {
      close();
      if (command.insertText !== undefined) {
        onInsertText?.(command.insertText);
        return;
      }
      onExecuted?.();
      await command.action?.(context);
    },
    [close, context, onExecuted, onInsertText],
  );

  const executeSelected = useCallback(() => {
    const selected = filteredCommands[selectedIndex];
    if (!selected) return false;
    void executeCommand(selected);
    return true;
  }, [executeCommand, filteredCommands, selectedIndex]);

  useEffect(() => {
    if (!isOpen) return;

    push(COMMAND_MENU_LAYER_ID, () => {
      close();
      return true;
    });

    return () => {
      pop(COMMAND_MENU_LAYER_ID);
    };
  }, [isOpen, push, pop, close]);

  useKeyboard((key) => {
    if (!isOpen || !isTopLayer(COMMAND_MENU_LAYER_ID)) return;

    if (key.name === "escape") {
      key.preventDefault();
      close();
      return;
    }

    if (filteredCommands.length === 0) return;

    if (key.name === "up") {
      key.preventDefault();
      setSelectedIndex((prev) =>
        prev <= 0 ? filteredCommands.length - 1 : prev - 1,
      );
      return;
    }

    if (key.name === "down") {
      key.preventDefault();
      setSelectedIndex((prev) =>
        prev >= filteredCommands.length - 1 ? 0 : prev + 1,
      );
    }
  });

  return {
    isOpen,
    query,
    selectedIndex,
    filteredCommands,
    handleInputChange,
    executeCommand,
    executeSelected,
    close,
  };
}
