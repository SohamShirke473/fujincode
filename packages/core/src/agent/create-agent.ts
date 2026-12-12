import {
  type AgentId,
  DEFAULT_AGENT,
  type FinishReason,
  type MessagePart,
  type MessageStatus,
  type TokenUsage,
} from "@fujincode/shared";
import {
  isStepCount,
  type LanguageModel,
  type ModelMessage,
  type StoppedBy,
  type ToolApprovalResponse,
  ToolLoopAgent,
  type ToolSet,
} from "ai";
import {
  type BashPermissionPolicy,
  createBashPermissionPolicy,
} from "../permissions/index.ts";
import { type ResolveModelOptions, resolveModel } from "../providers/index.ts";
import { type CodingToolsOptions, createCodingTools } from "../tools/index.ts";
import {
  addTokenUsage,
  normalizeFinishReason,
  toTokenUsage,
} from "./messages.ts";
import { buildSystemPrompt } from "./prompts.ts";

const DEFAULT_MAX_STEPS = 25;

export interface CreateCodingAgentOptions {
  readonly workspaceRoot: string;
  readonly agent?: AgentId;
  readonly model?: LanguageModel;
  readonly provider?: ResolveModelOptions;
  readonly instructions?: string;
  readonly maxSteps?: number;
  readonly bashPolicy?: BashPermissionPolicy;
  readonly toolsOptions?: Omit<CodingToolsOptions, "agent" | "bash">;
}

export interface CodingAgent {
  readonly mode: AgentId;
  readonly workspaceRoot: string;
  readonly bashPolicy: BashPermissionPolicy;
  readonly tools: ToolSet;
  readonly agent: ToolLoopAgent<never, ToolSet>;
}

export interface PendingApproval {
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly reason?: string;
}

export interface ApprovalDecision {
  readonly approved: boolean;
  readonly reason?: string;
  /** Optional command or prefix to remember for the rest of the session when approved. */
  readonly allowForSession?: string;
}

export type AgentTurnEvent =
  | { readonly type: "text-delta"; readonly text: string }
  | { readonly type: "reasoning-delta"; readonly text: string }
  | {
      readonly type: "tool-call";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: unknown;
    }
  | {
      readonly type: "tool-result";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly output: unknown;
      readonly isError: boolean;
    }
  | {
      readonly type: "tool-approval-request";
      readonly request: PendingApproval;
    }
  | {
      readonly type: "step-finish";
      readonly finishReason: FinishReason;
      readonly usage: TokenUsage;
    }
  | {
      readonly type: "finish";
      readonly status: MessageStatus;
      readonly finishReason: FinishReason;
      readonly stoppedBy?: StoppedBy;
      readonly usage: TokenUsage;
    }
  | { readonly type: "error"; readonly message: string };

export interface RunAgentTurnOptions {
  readonly codingAgent: CodingAgent;
  readonly messages?: readonly ModelMessage[];
  readonly prompt?: string;
  readonly abortSignal?: AbortSignal;
  readonly onEvent?: (event: AgentTurnEvent) => void;
  readonly onApprovalRequest?: (
    request: PendingApproval,
  ) => Promise<ApprovalDecision> | ApprovalDecision;
}

export interface AgentTurnResult {
  readonly text: string;
  readonly parts: MessagePart[];
  readonly status: MessageStatus;
  readonly finishReason: FinishReason;
  readonly stoppedBy?: StoppedBy;
  readonly usage: TokenUsage;
  readonly pendingApprovals: PendingApproval[];
  readonly responseMessages: ModelMessage[];
}

export function createCodingAgent(
  options: CreateCodingAgentOptions,
): CodingAgent {
  const mode: AgentId = options.agent ?? DEFAULT_AGENT;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const bashPolicy = options.bashPolicy ?? createBashPermissionPolicy();

  const model =
    options.model ??
    (options.provider ? resolveModel(options.provider).model : undefined);

  if (!model) {
    throw new Error(
      "createCodingAgent requires either a resolved `model` or `provider` options.",
    );
  }

  const tools = createCodingTools(options.workspaceRoot, {
    agent: mode,
    bash: { policy: bashPolicy },
    ...options.toolsOptions,
  }) as ToolSet;

  const instructions =
    options.instructions ??
    buildSystemPrompt({ agent: mode, workspaceRoot: options.workspaceRoot });

  const agent = new ToolLoopAgent<never, ToolSet>({
    model,
    instructions,
    tools,
    toolApproval:
      mode === "build"
        ? ({ toolCall }) => {
            if (toolCall.toolName !== "bash") {
              return undefined;
            }
            const input = toolCall.input as { command?: string } | undefined;
            return bashPolicy.evaluate(input?.command ?? "");
          }
        : undefined,
    stopWhen: isStepCount(maxSteps),
  });

  return {
    mode,
    workspaceRoot: options.workspaceRoot,
    bashPolicy,
    tools,
    agent,
  };
}

function appendTextPart(
  parts: MessagePart[],
  type: "text" | "reasoning",
  delta: string,
): void {
  if (!delta) return;
  const last = parts.at(-1);
  if (last && last.type === type) {
    last.text += delta;
  } else {
    parts.push({ type, text: delta });
  }
}

function markToolCallState(
  parts: MessagePart[],
  toolCallId: string,
  state: "output-available" | "output-error",
): void {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part?.type === "tool-call" && part.toolCallId === toolCallId) {
      part.state = state;
      return;
    }
  }
}

/**
 * Runs a single streaming agent turn using AI SDK v7 `ToolLoopAgent`.
 * If `onApprovalRequest` is provided, pauses on bash approval requests, invokes
 * the handler, and resumes the loop automatically. Otherwise returns with
 * `stoppedBy: "approval"` and `pendingApprovals` for manual continuation.
 */
export async function runAgentTurn(
  options: RunAgentTurnOptions,
): Promise<AgentTurnResult> {
  const { codingAgent, abortSignal, onEvent, onApprovalRequest } = options;

  const conversation: ModelMessage[] = [
    ...(options.messages ?? []),
    ...(options.prompt !== undefined
      ? [{ role: "user" as const, content: options.prompt }]
      : []),
  ];

  const parts: MessagePart[] = [];
  const generatedMessages: ModelMessage[] = [];
  let totalUsage: TokenUsage = {};
  let finalText = "";
  let finalReason: FinishReason = "unknown";
  let finalStoppedBy: StoppedBy | undefined;

  while (true) {
    if (abortSignal?.aborted) {
      onEvent?.({
        type: "finish",
        status: "aborted",
        finishReason: "other",
        usage: totalUsage,
      });
      return {
        text: finalText,
        parts,
        status: "aborted",
        finishReason: "other",
        usage: totalUsage,
        pendingApprovals: [],
        responseMessages: generatedMessages,
      };
    }

    const pendingApprovals: PendingApproval[] = [];
    let streamError: string | undefined;

    const streamResult = await codingAgent.agent.stream({
      messages: conversation,
      abortSignal,
    });

    for await (const chunk of streamResult.stream) {
      switch (chunk.type) {
        case "text-delta": {
          finalText += chunk.text;
          appendTextPart(parts, "text", chunk.text);
          onEvent?.({ type: "text-delta", text: chunk.text });
          break;
        }
        case "reasoning-delta": {
          appendTextPart(parts, "reasoning", chunk.text);
          onEvent?.({ type: "reasoning-delta", text: chunk.text });
          break;
        }
        case "tool-call": {
          parts.push({
            type: "tool-call",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            state: "input-available",
            input: chunk.input,
          });
          onEvent?.({
            type: "tool-call",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            input: chunk.input,
          });
          break;
        }
        case "tool-result": {
          const isError =
            typeof chunk.output === "object" &&
            chunk.output !== null &&
            "error" in chunk.output;
          markToolCallState(
            parts,
            chunk.toolCallId,
            isError ? "output-error" : "output-available",
          );
          parts.push({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: chunk.output,
            ...(isError ? { isError: true } : {}),
          });
          onEvent?.({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: chunk.output,
            isError,
          });
          break;
        }
        case "tool-error": {
          const errorMessage =
            chunk.error instanceof Error
              ? chunk.error.message
              : String(chunk.error);
          markToolCallState(parts, chunk.toolCallId, "output-error");
          parts.push({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: { error: errorMessage },
            isError: true,
          });
          onEvent?.({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: { error: errorMessage },
            isError: true,
          });
          break;
        }
        case "tool-output-denied": {
          markToolCallState(parts, chunk.toolCallId, "output-error");
          parts.push({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: { denied: true },
            isError: true,
          });
          onEvent?.({
            type: "tool-result",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            output: { denied: true },
            isError: true,
          });
          break;
        }
        case "tool-approval-request": {
          if (!chunk.isAutomatic) {
            const request: PendingApproval = {
              approvalId: chunk.approvalId,
              toolCallId: chunk.toolCall.toolCallId,
              toolName: chunk.toolCall.toolName,
              input: chunk.toolCall.input,
              reason: chunk.reason,
            };
            pendingApprovals.push(request);
            onEvent?.({ type: "tool-approval-request", request });
          }
          break;
        }
        case "finish-step": {
          onEvent?.({
            type: "step-finish",
            finishReason: normalizeFinishReason(chunk.finishReason),
            usage: toTokenUsage(chunk.usage),
          });
          break;
        }
        case "abort": {
          onEvent?.({
            type: "finish",
            status: "aborted",
            finishReason: "other",
            usage: totalUsage,
          });
          return {
            text: finalText,
            parts,
            status: "aborted",
            finishReason: "other",
            usage: totalUsage,
            pendingApprovals: [],
            responseMessages: generatedMessages,
          };
        }
        case "error": {
          streamError =
            chunk.error instanceof Error
              ? chunk.error.message
              : String(chunk.error);
          parts.push({ type: "error", message: streamError });
          onEvent?.({ type: "error", message: streamError });
          break;
        }
        default:
          break;
      }
    }

    if (abortSignal?.aborted) {
      onEvent?.({
        type: "finish",
        status: "aborted",
        finishReason: "other",
        usage: totalUsage,
      });
      return {
        text: finalText,
        parts,
        status: "aborted",
        finishReason: "other",
        usage: totalUsage,
        pendingApprovals: [],
        responseMessages: generatedMessages,
      };
    }

    if (streamError) {
      onEvent?.({
        type: "finish",
        status: "error",
        finishReason: "error",
        usage: totalUsage,
      });
      return {
        text: finalText,
        parts,
        status: "error",
        finishReason: "error",
        usage: totalUsage,
        pendingApprovals: [],
        responseMessages: generatedMessages,
      };
    }

    const [usage, finishReason, stoppedBy, responseMessages] =
      await Promise.all([
        streamResult.usage,
        streamResult.finishReason,
        streamResult.stoppedBy,
        streamResult.responseMessages,
      ]);

    totalUsage = addTokenUsage(totalUsage, toTokenUsage(usage));
    finalReason = normalizeFinishReason(finishReason);
    finalStoppedBy = stoppedBy;

    const stepMessages = responseMessages as ModelMessage[];
    conversation.push(...stepMessages);
    generatedMessages.push(...stepMessages);

    if (stoppedBy === "approval" && pendingApprovals.length > 0) {
      if (!onApprovalRequest) {
        onEvent?.({
          type: "finish",
          status: "complete",
          finishReason: finalReason,
          stoppedBy,
          usage: totalUsage,
        });
        return {
          text: finalText,
          parts,
          status: "complete",
          finishReason: finalReason,
          stoppedBy,
          usage: totalUsage,
          pendingApprovals,
          responseMessages: generatedMessages,
        };
      }

      const approvalResponses: ToolApprovalResponse[] = [];
      for (const req of pendingApprovals) {
        if (abortSignal?.aborted) break;
        const decision = await onApprovalRequest(req);
        if (decision.approved && decision.allowForSession) {
          codingAgent.bashPolicy.allowForSession(decision.allowForSession);
        }
        approvalResponses.push({
          type: "tool-approval-response",
          approvalId: req.approvalId,
          approved: decision.approved,
          reason: decision.reason,
        });
      }

      if (abortSignal?.aborted) {
        onEvent?.({
          type: "finish",
          status: "aborted",
          finishReason: "other",
          usage: totalUsage,
        });
        return {
          text: finalText,
          parts,
          status: "aborted",
          finishReason: "other",
          usage: totalUsage,
          pendingApprovals: [],
          responseMessages: generatedMessages,
        };
      }

      const approvalMessage: ModelMessage = {
        role: "tool",
        content: approvalResponses,
      };
      conversation.push(approvalMessage);
      generatedMessages.push(approvalMessage);
      continue;
    }

    onEvent?.({
      type: "finish",
      status: "complete",
      finishReason: finalReason,
      stoppedBy: finalStoppedBy,
      usage: totalUsage,
    });

    return {
      text: finalText,
      parts,
      status: "complete",
      finishReason: finalReason,
      stoppedBy: finalStoppedBy,
      usage: totalUsage,
      pendingApprovals: [],
      responseMessages: generatedMessages,
    };
  }
}
