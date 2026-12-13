import { discoverSkills } from "@fujincode/core";
import type { TextareaRenderable } from "@opentui/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp, useDialog, useTheme } from "../../providers/index.ts";
import {
  COMMANDS,
  type Command,
  type CommandContext,
  CommandMenu,
  useCommandMenu,
} from "../command-menu/index.ts";

export interface InputBarProps {
  commandContext: CommandContext;
  onSubmitMessage: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function InputBar({
  commandContext,
  onSubmitMessage,
  disabled = false,
  placeholder = "Ask Fujin Code...",
}: InputBarProps) {
  const dialog = useDialog();
  const { colors } = useTheme();
  const { workspaceRoot } = useApp();
  const textareaRef = useRef<TextareaRenderable>(null);
  const [skillCommands, setSkillCommands] = useState<Command[]>([]);

  useEffect(() => {
    let cancelled = false;
    discoverSkills({ workspaceRoot })
      .then((skills) => {
        if (cancelled) return;
        const taken = new Set(COMMANDS.map((c) => c.value));
        setSkillCommands(
          skills
            .filter((s) => !taken.has(`/${s.name}`))
            .map((s) => ({
              name: s.name,
              description: `skill · ${s.description}`,
              value: `/${s.name}`,
              insertText: `Use the ${s.name} skill: `,
            })),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  const commands = useMemo(
    () => [...COMMANDS, ...skillCommands],
    [skillCommands],
  );

  const commandMenu = useCommandMenu({
    commands,
    context: commandContext,
    disabled,
    onExecuted: () => {
      textareaRef.current?.setText("");
    },
    onInsertText: (text) => {
      textareaRef.current?.setText(text);
      textareaRef.current?.gotoBufferEnd();
    },
  });

  const handleSubmit = () => {
    if (disabled) return;

    if (commandMenu.isOpen && commandMenu.executeSelected()) {
      return;
    }

    const value = textareaRef.current?.plainText.trim();
    if (!value) return;

    textareaRef.current?.setText("");
    commandMenu.close();
    onSubmitMessage(value);
  };

  return (
    <>
      <CommandMenu
        isOpen={!disabled && commandMenu.isOpen}
        commands={commandMenu.filteredCommands}
        selectedIndex={commandMenu.selectedIndex}
      />
      <box
        width="100%"
        border
        borderStyle="single"
        borderColor={disabled ? colors.textMuted : colors.border}
        paddingX={1}
      >
        <textarea
          ref={textareaRef}
          width="100%"
          height={4}
          focused={!dialog.isOpen && !disabled}
          placeholder={
            disabled ? "Generating response... (Esc to cancel)" : placeholder
          }
          placeholderColor={colors.textMuted}
          textColor={disabled ? colors.textMuted : colors.textBright}
          cursorColor={colors.accent}
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "return", shift: true, action: "newline" },
          ]}
          onContentChange={() => {
            if (disabled) return;
            commandMenu.handleInputChange(textareaRef.current?.plainText ?? "");
          }}
          onSubmit={handleSubmit}
        />
      </box>
    </>
  );
}
