import type { Command } from "./types.ts";

export const COMMANDS: Command[] = [
  {
    name: "new",
    description: "Start a new conversation",
    value: "/new",
    action: (ctx) => {
      ctx.newConversation();
    },
  },
  {
    name: "clear",
    description: "Clear the current conversation",
    value: "/clear",
    action: (ctx) => {
      ctx.newConversation();
    },
  },
  {
    name: "help",
    description: "Show available commands and shortcuts",
    value: "/help",
  },
  {
    name: "model",
    description: "Switch the active AI model",
    value: "/model",
  },
  {
    name: "mode",
    description: "Switch between build and plan modes",
    value: "/mode",
  },
  {
    name: "compact",
    description: "Summarize conversation to free context",
    value: "/compact",
  },
  {
    name: "status",
    description: "Show session and workspace status",
    value: "/status",
  },
  {
    name: "history",
    description: "Browse previous conversations",
    value: "/history",
  },
  {
    name: "settings",
    description: "Open CLI configuration settings",
    value: "/settings",
  },
  {
    name: "theme",
    description: "Change the terminal color theme",
    value: "/theme",
  },
  {
    name: "version",
    description: "Show Fujin Code CLI version",
    value: "/version",
  },
  {
    name: "exit",
    description: "Quit the application",
    value: "/exit",
    action: (ctx) => {
      ctx.exit();
    },
  },
];
