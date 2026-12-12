import type { TextareaRenderable } from "@opentui/core";
import { useRef } from "react";
import { useDialog, useTheme } from "../../providers/index.ts";
import {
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
  const textareaRef = useRef<TextareaRenderable>(null);

  const commandMenu = useCommandMenu({
    context: commandContext,
    disabled,
    onExecuted: () => {
      textareaRef.current?.setText("");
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
