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
    action: (ctx) => {
      ctx.openHelp();
    },
  },
  {
    name: "compact",
    description: "Summarize the conversation to free up context",
    value: "/compact",
    action: (ctx) => {
      ctx.compact();
    },
  },
  {
    name: "model",
    description: "Switch the active AI model",
    value: "/model",
    action: (ctx) => {
      ctx.openModel();
    },
  },
  {
    name: "mode",
    description: "Switch between build and plan modes",
    value: "/mode",
    action: (ctx) => {
      ctx.cycleAgent();
    },
  },
  {
    name: "status",
    description: "Show session and workspace status",
    value: "/status",
    action: (ctx) => {
      ctx.openStatus();
    },
  },
  {
    name: "history",
    description: "Browse previous conversations",
    value: "/history",
    action: (ctx) => {
      ctx.openHistory();
    },
  },
  {
    name: "settings",
    description: "Configure BYOK API keys and custom providers",
    value: "/settings",
    action: (ctx) => {
      ctx.openSettings();
    },
  },
  {
    name: "theme",
    description: "Change the terminal color theme",
    value: "/theme",
    action: (ctx) => {
      ctx.openTheme();
    },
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
