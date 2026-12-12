import type { ReactNode } from "react";
import { z } from "zod";

export const DialogConfigSchema = z.object({
  title: z.string().min(1),
  children: z.custom<ReactNode>(),
  maxWidth: z.number().int().positive().optional(),
  onClose: z
    .custom<() => void>((val) => val === undefined || typeof val === "function")
    .optional(),
});

export type DialogConfig = z.infer<typeof DialogConfigSchema>;
