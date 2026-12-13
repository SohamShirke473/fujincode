import {
  type AgentTurnEvent,
  type ApprovalDecision,
  type BashPermissionPolicy,
  compactConversation,
  createBashPermissionPolicy,
  generateSessionTitle,
  messagesSinceCompaction,
  type PendingApproval,
  resolveModel,
  shouldCompact,
} from "@fujincode/core";
import {
  addMessage,
  createSession,
  getSessionById,
  listMessagesBySession,
  updateMessage,
  updateSession,
} from "@fujincode/db";
import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import {
  applyTurnEventToParts,
  DEFAULT_AGENT,
  defaultStreamResponder,
  deriveSessionTitle,
  type LanguageModel,
  type Message,
  type MessagePart,
  type MessageStatus,
  type SessionLocationState,
  type StreamResponder,
} from "../chat/types.ts";
import { ChatArea, InputBar } from "../components/chat/index.ts";
import { BashApprovalDialog } from "../components/dialog/index.ts";
import { StatusBar } from "../components/StatusBar.tsx";
import { useAgentSwitch } from "../hooks/useAgentSwitch.ts";
import { useAppCommands } from "../hooks/useAppCommands.tsx";
import {
  useApp,
  useDialog,
  useKeyboardLayer,
  useToast,
} from "../providers/index.ts";

const GENERATION_LAYER_ID = "generation";

export interface SessionScreenProps {
  respond?: StreamResponder;
  modelOverride?: LanguageModel;
}

function getActivityForEvent(event: AgentTurnEvent): string | undefined {
  switch (event.type) {
    case "tool-call":
      return `Running ${event.toolName}...`;
    case "tool-approval-request":
      return `Awaiting approval: ${event.request.toolName}...`;
    case "tool-result":
      return "Thinking...";
    case "reasoning-delta":
      return "Reasoning...";
    case "text-delta":
      return "Responding...";
    default:
      return undefined;
  }
}

export function SessionScreen({
  respond = defaultStreamResponder,
  modelOverride,
}: SessionScreenProps) {
  const { id = "unknown" } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const locationState = location.state as SessionLocationState | null;
  const { db, workspaceRoot, env, providersConfig, providerId, modelId } =
    useApp();
  const dialog = useDialog();
  const toast = useToast();

  const { agent, cycleAgent } = useAgentSwitch(
    locationState?.agent ?? DEFAULT_AGENT,
  );

  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activity, setActivity] = useState<string | undefined>(undefined);

  const messagesRef = useRef<Message[]>([]);
  const activeSessionIdRef = useRef<string>(id);
  const abortControllerRef = useRef<AbortController | null>(null);
  const abortFinalizeRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);
  const handledInitialRef = useRef<string | null>(null);
  const bashPolicyRef = useRef<BashPermissionPolicy>(
    createBashPermissionPolicy({ mode: "ask" }),
  );
  const { push, pop, isTopLayer } = useKeyboardLayer();

  const cancelGeneration = useCallback(() => {
    const controller = abortControllerRef.current;
    if (!controller) return false;
    controller.abort();
    abortControllerRef.current = null;
    abortFinalizeRef.current?.();
    abortFinalizeRef.current = null;
    setIsLoading(false);
    setActivity(undefined);
    return true;
  }, []);

  // Load persisted messages and reset per-session state when session id changes
  useEffect(() => {
    activeSessionIdRef.current = id;
    cancelGeneration();
    bashPolicyRef.current = createBashPermissionPolicy({ mode: "ask" });

    const loaded = listMessagesBySession(db, id);
    messagesRef.current = loaded;
    setMessages(loaded);
  }, [cancelGeneration, db, id]);

  const compactHistory = useCallback(
    async (auto: boolean): Promise<boolean> => {
      if (abortControllerRef.current) return false;
      const live = messagesSinceCompaction(messagesRef.current).filter(
        (m) => m.role === "user" || m.role === "assistant",
      );
      if (live.length < 2) {
        if (!auto) {
          toast.show({ message: "Nothing to compact yet", variant: "info" });
        }
        return false;
      }

      const sessionId = id;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsLoading(true);
      setActivity("Compacting conversation...");
      try {
        const model =
          modelOverride ??
          resolveModel({ providerId, modelId, config: providersConfig, env })
            .model;
        const summary = await compactConversation({
          model,
          messages: messagesRef.current,
          abortSignal: controller.signal,
        });
        if (!summary || controller.signal.aborted || unmountedRef.current) {
          return false;
        }
        const summaryMessage = addMessage(db, {
          sessionId,
          role: "system",
          parts: [{ type: "text", text: summary }],
          status: "complete",
        });
        if (activeSessionIdRef.current === sessionId) {
          messagesRef.current = [...messagesRef.current, summaryMessage];
          setMessages(messagesRef.current);
        }
        if (!auto) {
          toast.show({ message: "Conversation compacted", variant: "success" });
        }
        return true;
      } catch (error) {
        if (!controller.signal.aborted && !unmountedRef.current) {
          toast.show({
            message: `Compaction failed: ${error instanceof Error ? error.message : String(error)}`,
            variant: "error",
          });
        }
        return false;
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsLoading(false);
          setActivity(undefined);
        }
      }
    },
    [db, env, id, modelId, modelOverride, providerId, providersConfig, toast],
  );

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || abortControllerRef.current) return;

      if (shouldCompact({ messages: messagesRef.current, modelId })) {
        await compactHistory(true);
      }

      const sessionId = id;
      const isFirstMessage = messagesRef.current.length === 0;
      const existingSession = getSessionById(db, sessionId);
      if (!existingSession) {
        createSession(db, {
          id: sessionId,
          workspacePath: workspaceRoot,
          title: deriveSessionTitle(trimmed),
        });
      } else if (existingSession.title === "New Session") {
        updateSession(db, sessionId, {
          title: deriveSessionTitle(trimmed),
        });
      }

      const controller = new AbortController();

      if (
        isFirstMessage &&
        (modelOverride || respond === defaultStreamResponder)
      ) {
        try {
          const titleModel =
            modelOverride ??
            resolveModel({
              providerId,
              modelId,
              config: providersConfig,
              env,
            }).model;
          void generateSessionTitle({
            model: titleModel,
            prompt: trimmed,
            abortSignal: controller.signal,
          }).then((aiTitle) => {
            if (!aiTitle || unmountedRef.current || controller.signal.aborted) {
              return;
            }
            try {
              updateSession(db, sessionId, { title: aiTitle });
            } catch {
              // Ignore if DB was closed on shutdown
            }
          });
        } catch {
          // Keep fallback title if provider key is missing
        }
      }

      const userMessage = addMessage(db, {
        sessionId,
        role: "user",
        parts: [{ type: "text", text: trimmed }],
        status: "complete",
      });

      const historyForTurn: Message[] = [...messagesRef.current, userMessage];

      const assistantMessage = addMessage(db, {
        sessionId,
        role: "assistant",
        parts: [],
        agent,
        provider: providerId,
        model: modelId,
        status: "streaming",
      });

      const nextMessages: Message[] = [...historyForTurn, assistantMessage];
      messagesRef.current = nextMessages;
      setMessages(nextMessages);
      setIsLoading(true);
      setActivity("Thinking...");

      abortControllerRef.current = controller;

      let streamedParts: MessagePart[] = [];
      let abortFinalized = false;

      const updateAssistantInState = (updater: (msg: Message) => Message) => {
        if (activeSessionIdRef.current !== sessionId || unmountedRef.current) {
          return;
        }
        messagesRef.current = messagesRef.current.map((msg) =>
          msg.id === assistantMessage.id ? updater(msg) : msg,
        );
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMessage.id ? updater(msg) : msg,
          ),
        );
      };

      const onAbortErrorUpdate = () => {
        if (abortFinalized) return;
        abortFinalized = true;

        let persisted: Message | undefined;
        try {
          persisted = updateMessage(db, assistantMessage.id, {
            parts: streamedParts,
            status: "aborted",
            finishReason: "other",
          });
        } catch {
          // Ignore if DB was already closed on shutdown
        }

        updateAssistantInState(
          (msg) =>
            persisted ?? {
              ...msg,
              parts: streamedParts,
              status: "aborted",
              finishReason: "other",
            },
        );
      };

      abortFinalizeRef.current = onAbortErrorUpdate;

      const onEvent = (event: AgentTurnEvent) => {
        if (controller.signal.aborted && event.type !== "finish") return;

        const nextActivity = getActivityForEvent(event);
        if (nextActivity && activeSessionIdRef.current === sessionId) {
          setActivity(nextActivity);
        }

        const nextParts = applyTurnEventToParts(streamedParts, event);
        if (nextParts !== streamedParts) {
          streamedParts = nextParts;
          updateAssistantInState((msg) => ({
            ...msg,
            parts: nextParts,
          }));
        }
      };

      const onApprovalRequest = (
        request: PendingApproval,
      ): Promise<ApprovalDecision> =>
        new Promise<ApprovalDecision>((resolve) => {
          if (controller.signal.aborted) {
            resolve({ approved: false, reason: "Generation aborted" });
            return;
          }

          let settled = false;
          const finish = (
            decision: ApprovalDecision,
            shouldCloseDialog: boolean,
          ) => {
            if (settled) return;
            settled = true;
            controller.signal.removeEventListener("abort", onAbort);
            if (shouldCloseDialog) {
              dialog.close();
            }
            resolve(decision);
          };

          const onAbort = () => {
            finish({ approved: false, reason: "Generation aborted" }, true);
          };

          controller.signal.addEventListener("abort", onAbort, { once: true });

          dialog.open({
            title: "Approve Bash Command",
            maxWidth: 72,
            onClose: () => {
              finish({ approved: false, reason: "Denied by user" }, false);
            },
            children: (
              <BashApprovalDialog
                key={request.approvalId}
                request={request}
                onDecision={(decision) => {
                  finish(decision, true);
                }}
              />
            ),
          });
        });

      try {
        const result = await respond({
          sessionId,
          messages: historyForTurn,
          agent,
          providerId,
          modelId,
          workspaceRoot,
          providersConfig,
          env,
          bashPolicy: bashPolicyRef.current,
          signal: controller.signal,
          onEvent,
          onApprovalRequest,
          modelOverride,
        });

        if (unmountedRef.current) return;
        if (controller.signal.aborted) {
          onAbortErrorUpdate();
          return;
        }

        const finalParts =
          result.parts.length > 0 ? result.parts : streamedParts;
        const finalStatus: MessageStatus = result.status;
        const finalFinishReason = result.finishReason;

        const persisted = updateMessage(db, assistantMessage.id, {
          parts: finalParts,
          status: finalStatus,
          finishReason: finalFinishReason,
          usage: result.usage,
        });

        updateAssistantInState(
          (msg) =>
            persisted ?? {
              ...msg,
              parts: finalParts,
              status: finalStatus,
              finishReason: finalFinishReason,
              inputTokens: result.usage.inputTokens ?? null,
              outputTokens: result.usage.outputTokens ?? null,
              reasoningTokens: result.usage.reasoningTokens ?? null,
              cachedInputTokens: result.usage.cachedInputTokens ?? null,
            },
        );
      } catch (error) {
        const isAborted =
          controller.signal.aborted ||
          (error instanceof Error && error.name === "AbortError");

        if (isAborted) {
          onAbortErrorUpdate();
          return;
        }

        if (unmountedRef.current) return;

        const errorMessage =
          error instanceof Error ? error.message : "Failed to generate reply";
        const errorParts: MessagePart[] = [
          ...streamedParts,
          { type: "error", message: errorMessage },
        ];

        const persisted = updateMessage(db, assistantMessage.id, {
          parts: errorParts,
          status: "error",
          finishReason: "error",
        });

        updateAssistantInState(
          (msg) =>
            persisted ?? {
              ...msg,
              parts: errorParts,
              status: "error",
              finishReason: "error",
            },
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          abortFinalizeRef.current = null;
          setIsLoading(false);
          setActivity(undefined);
        }
      }
    },
    [
      agent,
      compactHistory,
      db,
      dialog,
      env,
      id,
      modelId,
      modelOverride,
      providerId,
      providersConfig,
      respond,
      workspaceRoot,
    ],
  );

  // Consume initial message passed via router state from Home -> NewSession -> Session
  useEffect(() => {
    const initialMessage = locationState?.message;
    if (!initialMessage || handledInitialRef.current === id) return;

    handledInitialRef.current = id;
    navigate(location.pathname, { replace: true, state: null });
    void sendMessage(initialMessage);
  }, [id, location.pathname, locationState?.message, navigate, sendMessage]);

  // Cancel and finalize any active generation on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      const controller = abortControllerRef.current;
      if (controller) {
        controller.abort();
        abortControllerRef.current = null;
      }
      abortFinalizeRef.current?.();
      abortFinalizeRef.current = null;
    };
  }, []);

  // Push keyboard layer while loading (unless a dialog is open on top) so Ctrl+C / Esc cancels generation first
  useEffect(() => {
    if (!isLoading || dialog.isOpen) return;

    push(GENERATION_LAYER_ID, () => cancelGeneration());

    return () => {
      pop(GENERATION_LAYER_ID);
    };
  }, [isLoading, dialog.isOpen, push, pop, cancelGeneration]);

  useKeyboard((key) => {
    if (!isLoading || !isTopLayer(GENERATION_LAYER_ID)) return;
    if (key.name === "escape") {
      key.preventDefault();
      cancelGeneration();
    }
  });

  const commandContext = useAppCommands({
    sessionId: id,
    messageCount: messages.length,
    agent,
    model: modelId,
    onCycleAgent: cycleAgent,
    onCompact: () => {
      void compactHistory(false);
    },
    onNewConversation: () => {
      cancelGeneration();
      messagesRef.current = [];
      setMessages([]);
    },
  });

  return (
    <box flexDirection="column" width="100%" height="100%">
      <ChatArea sessionId={id} messages={messages} />
      <InputBar
        commandContext={commandContext}
        onSubmitMessage={(text) => {
          void sendMessage(text);
        }}
        disabled={isLoading}
      />
      <StatusBar
        isLoading={isLoading}
        activity={activity}
        agent={agent}
        provider={providerId}
        model={modelId}
      />
    </box>
  );
}
