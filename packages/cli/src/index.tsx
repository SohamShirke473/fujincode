import {
  createCliRenderer,
  TextAttributes,
  type TextareaRenderable,
} from "@opentui/core";
import { createRoot, useRenderer } from "@opentui/react";
import { useMemo, useRef, useState } from "react";
import {
  COMMANDS,
  type CommandContext,
  CommandMenu,
  useCommandMenu,
} from "./components/command-menu/index.ts";
import { Header } from "./components/Header.tsx";
import { StatusBar } from "./components/StatusBar.tsx";
import { ThemePicker } from "./components/theme/index.ts";
import { Providers, useDialog, useTheme, useToast } from "./providers/index.ts";

interface Message {
  id: string;
  text: string;
}

function App() {
  const renderer = useRenderer();
  const toast = useToast();
  const dialog = useDialog();
  const { theme, themeId, colors, previewTheme } = useTheme();
  const textareaRef = useRef<TextareaRenderable>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const commandContext = useMemo<CommandContext>(
    () => ({
      newConversation: () => {
        setMessages([]);
        toast.show({
          message: "Started a new conversation",
          variant: "success",
        });
      },
      openHelp: () => {
        dialog.open({
          title: "Help & Shortcuts",
          children: (
            <box flexDirection="column" gap={1}>
              <box flexDirection="column">
                <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
                  Shortcuts
                </text>
                <text fg={colors.text}>
                  {"Enter        Send prompt / run command"}
                </text>
                <text fg={colors.text}>{"Shift+Enter  Insert newline"}</text>
                <text fg={colors.text}>
                  {"↑ / ↓        Navigate command menu"}
                </text>
                <text fg={colors.text}>
                  {"Esc          Close menu or dialog"}
                </text>
                <text fg={colors.text}>
                  {"Ctrl+C       Dismiss active layer / exit"}
                </text>
              </box>
              <box flexDirection="column">
                <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
                  Commands
                </text>
                {COMMANDS.map((cmd) => (
                  <text key={cmd.value} fg={colors.text}>
                    {`${cmd.value.padEnd(10)} ${cmd.description}`}
                  </text>
                ))}
              </box>
            </box>
          ),
        });
      },
      openStatus: () => {
        dialog.open({
          title: "Session Status",
          children: (
            <box flexDirection="column">
              <text fg={colors.text}>{`Workspace: ${process.cwd()}`}</text>
              <text fg={colors.text}>{`Messages:  ${messages.length}`}</text>
              <text fg={colors.text}>{"Mode:      build"}</text>
              <text fg={colors.text}>{"Model:     claude-sonnet-4"}</text>
              <text fg={colors.text}>{`Theme:     ${theme.name}`}</text>
            </box>
          ),
        });
      },
      openTheme: () => {
        const previousThemeId = themeId;
        let confirmed = false;

        dialog.open({
          title: "Select Theme",
          maxWidth: 50,
          onClose: () => {
            if (!confirmed) {
              previewTheme(previousThemeId);
            }
          },
          children: (
            <ThemePicker
              initialThemeId={previousThemeId}
              onConfirm={() => {
                confirmed = true;
              }}
            />
          ),
        });
      },
      exit: () => renderer.destroy(),
    }),
    [
      renderer,
      toast,
      dialog,
      colors,
      theme.name,
      themeId,
      previewTheme,
      messages.length,
    ],
  );

  const commandMenu = useCommandMenu({
    context: commandContext,
    onExecuted: () => {
      textareaRef.current?.setText("");
    },
  });

  const handleSubmit = () => {
    if (commandMenu.isOpen && commandMenu.executeSelected()) {
      return;
    }

    const value = textareaRef.current?.plainText.trim();
    if (!value) return;
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), text: value }]);
    textareaRef.current?.setText("");
  };

  return (
    <box flexDirection="column" width="100%" height="100%">
      <scrollbox
        flexGrow={1}
        flexBasis={0}
        minHeight={0}
        width="100%"
        scrollY
        stickyScroll
        stickyStart="bottom"
      >
        <Header />
        <box flexDirection="column" paddingX={1} paddingY={1}>
          {messages.length === 0 ? (
            <text attributes={TextAttributes.DIM}>Ready.</text>
          ) : (
            messages.map((msg) => (
              <text key={msg.id} fg={colors.text}>
                {`> ${msg.text}`}
              </text>
            ))
          )}
        </box>
      </scrollbox>
      <CommandMenu
        isOpen={commandMenu.isOpen}
        commands={commandMenu.filteredCommands}
        selectedIndex={commandMenu.selectedIndex}
      />
      <box
        width="100%"
        border
        borderStyle="single"
        borderColor={colors.border}
        paddingX={1}
      >
        <textarea
          ref={textareaRef}
          width="100%"
          height={4}
          focused={!dialog.isOpen}
          placeholder="Ask Fujin Code..."
          placeholderColor={colors.textMuted}
          textColor={colors.textBright}
          cursorColor={colors.accent}
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "return", shift: true, action: "newline" },
          ]}
          onContentChange={() => {
            commandMenu.handleInputChange(textareaRef.current?.plainText ?? "");
          }}
          onSubmit={handleSubmit}
        />
      </box>
      <StatusBar />
    </box>
  );
}

const renderer = await createCliRenderer({ exitOnCtrlC: false });
createRoot(renderer).render(
  <Providers>
    <App />
  </Providers>,
);
