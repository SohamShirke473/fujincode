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
  exit: () => void;
};

export const CommandSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  value: z.string().startsWith("/"),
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
  action?: (ctx: CommandContext) => void | Promise<void>;
};
