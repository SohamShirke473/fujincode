import { z } from "zod";

export const SessionSchema = z.object({
  id: z.string().min(1),
  workspacePath: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable(),
  parentSessionId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Session = z.infer<typeof SessionSchema>;
