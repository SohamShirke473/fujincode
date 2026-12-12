export const AGENTS = [
  { id: "build", label: "build" },
  { id: "plan", label: "plan" },
] as const;

export type AgentId = (typeof AGENTS)[number]["id"];

export const DEFAULT_AGENT: AgentId = "build";
export const DEFAULT_MODEL = "claude-sonnet-4";

export type ChatMessage =
  | {
      id: string;
      role: "user";
      content: string;
      createdAt: number;
    }
  | {
      id: string;
      role: "assistant";
      content: string;
      model: string;
      agent: AgentId;
      createdAt: number;
    }
  | {
      id: string;
      role: "error";
      message: string;
      createdAt: number;
    };

export interface SessionLocationState {
  message?: string;
  agent?: AgentId;
}

export interface ResponderParams {
  sessionId: string;
  message: string;
  agent: AgentId;
  model: string;
  signal: AbortSignal;
}

export type MessageResponder = (params: ResponderParams) => Promise<string>;

export function getNextAgent(current: AgentId): AgentId {
  const index = AGENTS.findIndex((agent) => agent.id === current);
  const next = AGENTS[(index + 1) % AGENTS.length];
  return next ? next.id : DEFAULT_AGENT;
}

export const defaultMessageResponder: MessageResponder = async ({
  message,
  agent,
  signal,
}) => {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 450);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Generation cancelled", "AbortError"));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });

  return `[${agent}] Received: "${message}"`;
};
