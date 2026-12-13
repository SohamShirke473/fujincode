import {
  type AgentTurnEvent,
  type AgentTurnResult,
  type ApprovalDecision,
  type BashPermissionPolicy,
  type CreateCodingAgentOptions,
  createCodingAgent,
  discoverInstructions,
  discoverSkills,
  MissingApiKeyError,
  type PendingApproval,
  runAgentTurn,
  toModelMessages,
} from "@fujincode/core";
import type {
  AgentId,
  Message,
  MessagePart,
  ProvidersConfig,
} from "@fujincode/shared";

export {
  AGENTS,
  type AgentId,
  DEFAULT_AGENT,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  type FinishReason,
  getNextAgent,
  type Message,
  type MessagePart,
  type MessageRole,
  type MessageStatus,
  type TokenUsage,
} from "@fujincode/shared";

export type LanguageModel = NonNullable<CreateCodingAgentOptions["model"]>;

export interface SessionLocationState {
  message?: string;
  agent?: AgentId;
}

export interface StreamResponderParams {
  sessionId: string;
  messages: Message[];
  agent: AgentId;
  providerId: string;
  modelId: string;
  workspaceRoot: string;
  providersConfig: ProvidersConfig;
  env: Record<string, string | undefined>;
  bashPolicy: BashPermissionPolicy;
  signal: AbortSignal;
  onEvent: (event: AgentTurnEvent) => void;
  onApprovalRequest: (request: PendingApproval) => Promise<ApprovalDecision>;
  modelOverride?: LanguageModel;
}

export type StreamResponder = (
  params: StreamResponderParams,
) => Promise<AgentTurnResult>;

export const MAX_SESSION_TITLE_LENGTH = 60;

export function deriveSessionTitle(message?: string): string {
  const firstLine = message
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (!firstLine) {
    return "New Session";
  }

  if (firstLine.length <= MAX_SESSION_TITLE_LENGTH) {
    return firstLine;
  }

  return `${firstLine.slice(0, MAX_SESSION_TITLE_LENGTH - 1).trimEnd()}…`;
}

export function applyTurnEventToParts(
  parts: MessagePart[],
  event: AgentTurnEvent,
): MessagePart[] {
  switch (event.type) {
    case "text-delta": {
      if (!event.text) return parts;
      const last = parts.at(-1);
      if (last && last.type === "text") {
        return [
          ...parts.slice(0, -1),
          { type: "text", text: `${last.text}${event.text}` },
        ];
      }
      return [...parts, { type: "text", text: event.text }];
    }

    case "reasoning-delta": {
      if (!event.text) return parts;
      const last = parts.at(-1);
      if (last && last.type === "reasoning") {
        return [
          ...parts.slice(0, -1),
          { type: "reasoning", text: `${last.text}${event.text}` },
        ];
      }
      return [...parts, { type: "reasoning", text: event.text }];
    }

    case "tool-call": {
      return [
        ...parts,
        {
          type: "tool-call",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          state: "input-available",
          input: event.input,
        },
      ];
    }

    case "tool-result": {
      const nextState: "output-error" | "output-available" = event.isError
        ? "output-error"
        : "output-available";
      const updated: MessagePart[] = parts.map((part) =>
        part.type === "tool-call" && part.toolCallId === event.toolCallId
          ? { ...part, state: nextState }
          : part,
      );
      return [
        ...updated,
        {
          type: "tool-result",
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          output: event.output,
          ...(event.isError ? { isError: true } : {}),
        },
      ];
    }

    case "error": {
      return [...parts, { type: "error", message: event.message }];
    }

    default:
      return parts;
  }
}

export const defaultStreamResponder: StreamResponder = async ({
  messages,
  agent,
  providerId,
  modelId,
  workspaceRoot,
  providersConfig,
  env,
  bashPolicy,
  signal,
  onEvent,
  onApprovalRequest,
  modelOverride,
}) => {
  const skills = await discoverSkills({ workspaceRoot }).catch(() => []);
  const instructionFiles = await discoverInstructions({ workspaceRoot }).catch(
    () => [],
  );
  let codingAgent: ReturnType<typeof createCodingAgent>;
  try {
    codingAgent = createCodingAgent({
      workspaceRoot,
      agent,
      bashPolicy,
      skills,
      instructionFiles,
      ...(modelOverride
        ? { model: modelOverride }
        : {
            provider: {
              providerId,
              modelId,
              config: providersConfig,
              env,
            },
          }),
    });
  } catch (error) {
    if (error instanceof MissingApiKeyError) {
      const targetProvider = error.providerId ?? providerId;
      const envHint =
        error.envVars.length > 0
          ? ` or set ${error.envVars.join(" / ")} in your environment`
          : "";
      throw new Error(
        `Missing API key for provider "${targetProvider}". Open /settings to add a key${envHint}.`,
      );
    }
    throw error;
  }

  return runAgentTurn({
    codingAgent,
    messages: toModelMessages(messages),
    abortSignal: signal,
    onEvent,
    onApprovalRequest,
  });
};
