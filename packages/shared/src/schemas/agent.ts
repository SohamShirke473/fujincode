import { z } from "zod";

export const AGENTS = [
  { id: "build", label: "build" },
  { id: "plan", label: "plan" },
] as const;

export const AGENT_IDS = ["build", "plan"] as const;
export const AgentIdSchema = z.enum(AGENT_IDS);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const DEFAULT_AGENT: AgentId = "build";

export function getNextAgent(current: AgentId): AgentId {
  const index = AGENTS.findIndex((agent) => agent.id === current);
  const next = AGENTS[(index + 1) % AGENTS.length];
  return next ? next.id : DEFAULT_AGENT;
}
