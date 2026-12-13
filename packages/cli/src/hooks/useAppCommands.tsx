import { TextAttributes } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import type { AgentId } from "../chat/types.ts";
import {
  COMMANDS,
  type CommandContext,
} from "../components/command-menu/index.ts";
import { SessionPicker } from "../components/history/index.ts";
import {
  ModelPicker,
  ProviderSettings,
} from "../components/providers/index.ts";
import { ThemePicker } from "../components/theme/index.ts";
import { useApp, useDialog, useTheme, useToast } from "../providers/index.ts";

export interface UseAppCommandsOptions {
  sessionId?: string;
  messageCount: number;
  agent: AgentId;
  model: string;
  onCycleAgent: () => void;
  onNewConversation?: () => void;
  onCompact?: () => void;
}

export function useAppCommands({
  sessionId,
  messageCount,
  agent,
  model,
  onCycleAgent,
  onNewConversation,
  onCompact,
}: UseAppCommandsOptions): CommandContext {
  const renderer = useRenderer();
  const navigate = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const { workspaceRoot, providerId } = useApp();
  const { theme, themeId, colors, previewTheme } = useTheme();

  return useMemo<CommandContext>(
    () => ({
      newConversation: () => {
        onNewConversation?.();
        navigate("/");
        toast.show({
          message: "Started a new conversation",
          variant: "success",
        });
      },
      cycleAgent: () => {
        onCycleAgent();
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
                  {"Tab          Switch agent (build / plan)"}
                </text>
                <text fg={colors.text}>
                  {"↑ / ↓        Navigate command menu"}
                </text>
                <text fg={colors.text}>
                  {"Esc          Close menu, dialog, or cancel"}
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
              {sessionId ? (
                <text fg={colors.text}>{`Session:   ${sessionId}`}</text>
              ) : null}
              <text fg={colors.text}>{`Workspace: ${workspaceRoot}`}</text>
              <text fg={colors.text}>{`Messages:  ${messageCount}`}</text>
              <text fg={colors.text}>{`Agent:     ${agent}`}</text>
              <text
                fg={colors.text}
              >{`Model:     ${providerId}/${model}`}</text>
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
      openHistory: () => {
        dialog.open({
          title: "Session History",
          maxWidth: 68,
          children: <SessionPicker currentSessionId={sessionId} />,
        });
      },
      openModel: () => {
        dialog.open({
          title: "Select Model",
          maxWidth: 64,
          children: <ModelPicker />,
        });
      },
      openSettings: () => {
        dialog.open({
          title: "Providers & API Keys (BYOK)",
          maxWidth: 68,
          children: <ProviderSettings />,
        });
      },
      compact: () => {
        if (onCompact) {
          onCompact();
        } else {
          toast.show({ message: "Nothing to compact yet", variant: "info" });
        }
      },
      exit: () => renderer.destroy(),
    }),
    [
      renderer,
      navigate,
      toast,
      dialog,
      workspaceRoot,
      providerId,
      colors,
      theme.name,
      themeId,
      previewTheme,
      sessionId,
      messageCount,
      agent,
      model,
      onCycleAgent,
      onNewConversation,
      onCompact,
    ],
  );
}
