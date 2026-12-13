import { z } from "zod";

export type CommandContext = {
  newConversation: () => void;
  cycleAgent: () => void;
  openHelp: () => void;
  openStatus: () => void;
  openTheme: () => void;
  openHistory: () => void;
  openModel: () => void;
  openSettings: () => void;
  compact: () => void;
  exit: () => void;
};

export const CommandSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  value: z.string().startsWith("/"),
  insertText: z.string().optional(),
  action: z
    .custom<(ctx: CommandContext) => void | Promise<void>>(
      (val) => val === undefined || typeof val === "function",
    )
    .optional(),
});

export type Command = {
  name: string;
  description: string;
  value: string;
  /** When set, selecting the command inserts this text into the input instead of running an action. */
  insertText?: string;
  action?: (ctx: CommandContext) => void | Promise<void>;
};
