import { useKeyboard } from "@opentui/react";
import { useCallback, useMemo, useState } from "react";
import { COMMANDS } from "./commands.ts";
import type { Command, CommandContext } from "./types.ts";

export interface UseCommandMenuOptions {
  commands?: Command[];
  context: CommandContext;
  onExecuted?: () => void;
}

export function useCommandMenu({
  commands = COMMANDS,
  context,
  onExecuted,
}: UseCommandMenuOptions) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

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

  const handleInputChange = useCallback((text: string) => {
    if (text.startsWith("/") && !/\s/.test(text)) {
      setIsOpen(true);
      setQuery(text.slice(1));
      setSelectedIndex(0);
    } else {
      setIsOpen(false);
      setQuery("");
      setSelectedIndex(0);
    }
  }, []);

  const executeCommand = useCallback(
    async (command: Command) => {
      close();
      onExecuted?.();
      await command.action?.(context);
    },
    [close, context, onExecuted],
  );

  const executeSelected = useCallback(() => {
    const selected = filteredCommands[selectedIndex];
    if (!selected) return false;
    void executeCommand(selected);
    return true;
  }, [executeCommand, filteredCommands, selectedIndex]);

  useKeyboard((key) => {
    if (!isOpen) return;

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
