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
import type { InstructionFile } from "../instructions/index.ts";
import {
  type BashPermissionPolicy,
  createBashPermissionPolicy,
} from "../permissions/index.ts";
import { type ResolveModelOptions, resolveModel } from "../providers/index.ts";
import type { Skill } from "../skills/index.ts";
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
  /** Skills (see `discoverSkills`) advertised to the model and loadable via `load_skill`. */
  readonly skills?: readonly Skill[];
  /** AGENTS.md files (see `discoverInstructions`) injected into the system prompt. */
  readonly instructionFiles?: readonly InstructionFile[];
  readonly maxSteps?: number;
  readonly bashPolicy?: BashPermissionPolicy;
  readonly toolsOptions?: Omit<CodingToolsOptions, "agent" | "bash">;
}

export interface CodingAgent {
  readonly mode: AgentId;
  readonly workspaceRoot: string;
  readonly maxSteps?: number;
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
  const rawMaxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxSteps = Number.isFinite(rawMaxSteps)
    ? Math.max(1, Math.floor(rawMaxSteps))
    : DEFAULT_MAX_STEPS;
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
    skills: options.skills ?? [],
    ...options.toolsOptions,
  }) as ToolSet;

  const instructions =
    options.instructions ??
    buildSystemPrompt({
      agent: mode,
      workspaceRoot: options.workspaceRoot,
      skills: options.skills ?? [],
      instructionFiles: options.instructionFiles ?? [],
    });

  const agent = new ToolLoopAgent<never, ToolSet>({
    model,
    instructions,
    allowSystemInMessages: true,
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
    maxSteps,
    bashPolicy,
    tools,
    agent,
  };
}

function mergeProviderMetadata(
  existing: Record<string, Record<string, unknown>> | undefined,
  incoming: Record<string, Record<string, unknown>> | undefined,
): Record<string, Record<string, unknown>> | undefined {
  if (!incoming) return existing;
  if (!existing) return { ...incoming };
  const merged: Record<string, Record<string, unknown>> = { ...existing };
  for (const [provider, values] of Object.entries(incoming)) {
    merged[provider] = { ...(merged[provider] ?? {}), ...values };
  }
  return merged;
}

type TrackedTextPart = Extract<MessagePart, { type: "text" | "reasoning" }>;

function blockKey(type: "text" | "reasoning", id: string | undefined): string {
  return `${type}:${id ?? "__default__"}`;
}

function startTrackedBlock(
  parts: MessagePart[],
  activeBlocks: Map<string, TrackedTextPart>,
  type: "text" | "reasoning",
  id: string | undefined,
  providerMetadata?: Record<string, Record<string, unknown>>,
): void {
  const key = blockKey(type, id);
  activeBlocks.delete(key);
  if (providerMetadata) {
    const part: TrackedTextPart = {
      type,
      text: "",
      providerMetadata,
    };
    parts.push(part);
    activeBlocks.set(key, part);
  }
}

function appendTrackedDelta(
  parts: MessagePart[],
  activeBlocks: Map<string, TrackedTextPart>,
  type: "text" | "reasoning",
  id: string | undefined,
  delta: string,
  providerMetadata?: Record<string, Record<string, unknown>>,
): void {
  const key = blockKey(type, id);
  const existing = activeBlocks.get(key);
  if (existing) {
    existing.text += delta;
    if (providerMetadata) {
      existing.providerMetadata = mergeProviderMetadata(
        existing.providerMetadata,
        providerMetadata,
      );
    }
  } else if (delta || providerMetadata) {
    const part: TrackedTextPart = {
      type,
      text: delta,
      ...(providerMetadata ? { providerMetadata } : {}),
    };
    parts.push(part);
    activeBlocks.set(key, part);
  }
}

function endTrackedBlock(
  parts: MessagePart[],
  activeBlocks: Map<string, TrackedTextPart>,
  type: "text" | "reasoning",
  id: string | undefined,
  providerMetadata?: Record<string, Record<string, unknown>>,
): void {
  const key = blockKey(type, id);
  const existing = activeBlocks.get(key);
  if (providerMetadata) {
    if (existing) {
      existing.providerMetadata = mergeProviderMetadata(
        existing.providerMetadata,
        providerMetadata,
      );
    } else {
      parts.push({
        type,
        text: "",
        providerMetadata,
      });
    }
  }
  activeBlocks.delete(key);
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

  const maxSteps = codingAgent.maxSteps ?? DEFAULT_MAX_STEPS;
  const parts: MessagePart[] = [];
  const generatedMessages: ModelMessage[] = [];
  let totalUsage: TokenUsage = {};
  let totalSteps = 0;
  let finalText = "";
  let finalReason: FinishReason = "unknown";
  let finalStoppedBy: StoppedBy | undefined;

  const finishTurn = (
    status: MessageStatus,
    finishReason: FinishReason,
    usage: TokenUsage,
    stoppedBy?: StoppedBy,
    pendingApprovals: PendingApproval[] = [],
  ): AgentTurnResult => {
    onEvent?.({
      type: "finish",
      status,
      finishReason,
      ...(stoppedBy !== undefined ? { stoppedBy } : {}),
      usage,
    });
    return {
      text: finalText,
      parts,
      status,
      finishReason,
      ...(stoppedBy !== undefined ? { stoppedBy } : {}),
      usage,
      pendingApprovals,
      responseMessages: generatedMessages,
    };
  };

  while (true) {
    if (abortSignal?.aborted) {
      return finishTurn("aborted", "other", totalUsage);
    }

    const activeBlocks = new Map<string, TrackedTextPart>();
    const pendingApprovals: PendingApproval[] = [];
    let streamStepUsage: TokenUsage = {};
    let streamError: string | undefined;

    const streamResult = await codingAgent.agent.stream({
      messages: conversation,
      abortSignal,
    });

    for await (const chunk of streamResult.stream) {
      switch (chunk.type) {
        case "text-start": {
          startTrackedBlock(
            parts,
            activeBlocks,
            "text",
            chunk.id,
            chunk.providerMetadata,
          );
          break;
        }
        case "text-delta": {
          finalText += chunk.text;
          appendTrackedDelta(
            parts,
            activeBlocks,
            "text",
            chunk.id,
            chunk.text,
            chunk.providerMetadata,
          );
          onEvent?.({ type: "text-delta", text: chunk.text });
          break;
        }
        case "text-end": {
          endTrackedBlock(
            parts,
            activeBlocks,
            "text",
            chunk.id,
            chunk.providerMetadata,
          );
          break;
        }
        case "reasoning-start": {
          startTrackedBlock(
            parts,
            activeBlocks,
            "reasoning",
            chunk.id,
            chunk.providerMetadata,
          );
          break;
        }
        case "reasoning-delta": {
          appendTrackedDelta(
            parts,
            activeBlocks,
            "reasoning",
            chunk.id,
            chunk.text,
            chunk.providerMetadata,
          );
          onEvent?.({ type: "reasoning-delta", text: chunk.text });
          break;
        }
        case "reasoning-end": {
          endTrackedBlock(
            parts,
            activeBlocks,
            "reasoning",
            chunk.id,
            chunk.providerMetadata,
          );
          break;
        }
        case "tool-call": {
          parts.push({
            type: "tool-call",
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            state: "input-available",
            input: chunk.input,
            ...(chunk.providerMetadata
              ? { providerMetadata: chunk.providerMetadata }
              : {}),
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
          totalSteps += 1;
          const stepUsage = toTokenUsage(chunk.usage);
          streamStepUsage = addTokenUsage(streamStepUsage, stepUsage);
          onEvent?.({
            type: "step-finish",
            finishReason: normalizeFinishReason(chunk.finishReason),
            usage: stepUsage,
          });
          break;
        }
        case "abort": {
          return finishTurn(
            "aborted",
            "other",
            addTokenUsage(totalUsage, streamStepUsage),
          );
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
      return finishTurn(
        "aborted",
        "other",
        addTokenUsage(totalUsage, streamStepUsage),
      );
    }

    if (streamError) {
      return finishTurn(
        "error",
        "error",
        addTokenUsage(totalUsage, streamStepUsage),
      );
    }

    let usage: Awaited<typeof streamResult.usage>;
    let finishReason: Awaited<typeof streamResult.finishReason>;
    let stoppedBy: Awaited<typeof streamResult.stoppedBy>;
    let responseMessages: Awaited<typeof streamResult.responseMessages>;
    try {
      [usage, finishReason, stoppedBy, responseMessages] = await Promise.all([
        streamResult.usage,
        streamResult.finishReason,
        streamResult.stoppedBy,
        streamResult.responseMessages,
      ]);
    } catch (error) {
      if (
        abortSignal?.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        return finishTurn(
          "aborted",
          "other",
          addTokenUsage(totalUsage, streamStepUsage),
        );
      }
      throw error;
    }

    totalUsage = addTokenUsage(totalUsage, toTokenUsage(usage));
    finalReason = normalizeFinishReason(finishReason);
    finalStoppedBy = stoppedBy;

    const stepMessages = responseMessages as ModelMessage[];
    conversation.push(...stepMessages);
    generatedMessages.push(...stepMessages);

    if (stoppedBy === "approval" && pendingApprovals.length > 0) {
      if (!onApprovalRequest) {
        return finishTurn(
          "complete",
          finalReason,
          totalUsage,
          stoppedBy,
          pendingApprovals,
        );
      }

      const approvalResponses: ToolApprovalResponse[] = [];
      for (const req of pendingApprovals) {
        if (abortSignal?.aborted) break;
        let decision: ApprovalDecision | undefined;
        if (req.toolName === "bash") {
          const input = req.input as { command?: string } | undefined;
          const policyDecision = codingAgent.bashPolicy.evaluate(
            input?.command ?? "",
          );
          if (policyDecision.type === "approved") {
            decision = { approved: true, reason: policyDecision.reason };
          } else if (policyDecision.type === "denied") {
            decision = { approved: false, reason: policyDecision.reason };
          }
        }
        decision ??= await onApprovalRequest(req);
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
        return finishTurn("aborted", "other", totalUsage);
      }

      const approvalMessage: ModelMessage = {
        role: "tool",
        content: approvalResponses,
      };
      conversation.push(approvalMessage);
      generatedMessages.push(approvalMessage);

      if (totalSteps >= maxSteps) {
        return finishTurn(
          "complete",
          finalReason,
          totalUsage,
          "stop-condition",
        );
      }
      continue;
    }

    return finishTurn("complete", finalReason, totalUsage, finalStoppedBy);
  }
}
