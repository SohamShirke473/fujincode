import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import {
  type ChatMessage,
  DEFAULT_AGENT,
  DEFAULT_MODEL,
  defaultMessageResponder,
  type MessageResponder,
  type SessionLocationState,
} from "../chat/types.ts";
import { ChatArea, InputBar } from "../components/chat/index.ts";
import { StatusBar } from "../components/StatusBar.tsx";
import { useAgentSwitch } from "../hooks/useAgentSwitch.ts";
import { useAppCommands } from "../hooks/useAppCommands.tsx";
import { useKeyboardLayer } from "../providers/index.ts";

const GENERATION_LAYER_ID = "generation";

export interface SessionScreenProps {
  respond?: MessageResponder;
}

export function SessionScreen({
  respond = defaultMessageResponder,
}: SessionScreenProps) {
  const { id = "unknown" } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const locationState = location.state as SessionLocationState | null;

  const { agent, cycleAgent } = useAgentSwitch(
    locationState?.agent ?? DEFAULT_AGENT,
  );
  const model = DEFAULT_MODEL;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const handledInitialRef = useRef<string | null>(null);
  const { push, pop, isTopLayer } = useKeyboardLayer();

  const cancelGeneration = useCallback(() => {
    const controller = abortControllerRef.current;
    if (!controller) return false;
    controller.abort();
    abortControllerRef.current = null;
    setIsLoading(false);
    return true;
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmed,
        createdAt: Date.now(),
      };

      setMessages((prev) => [...prev, userMessage]);
      setIsLoading(true);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const reply = await respond({
          sessionId: id,
          message: trimmed,
          agent,
          model,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            content: reply,
            model,
            agent,
            createdAt: Date.now(),
          },
        ]);
      } catch (error) {
        if (controller.signal.aborted) return;

        const message =
          error instanceof Error ? error.message : "Failed to generate reply";
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "error",
            message,
            createdAt: Date.now(),
          },
        ]);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [agent, id, respond],
  );

  // Consume initial message passed via router state from Home -> NewSession -> Session
  useEffect(() => {
    const initialMessage = locationState?.message;
    if (!initialMessage || handledInitialRef.current === id) return;

    handledInitialRef.current = id;
    navigate(location.pathname, { replace: true, state: null });
    void sendMessage(initialMessage);
  }, [id, location.pathname, locationState?.message, navigate, sendMessage]);

  // Cancel any active generation on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Push keyboard layer while loading so Ctrl+C / Esc cancels generation first
  useEffect(() => {
    if (!isLoading) return;

    push(GENERATION_LAYER_ID, () => cancelGeneration());

    return () => {
      pop(GENERATION_LAYER_ID);
    };
  }, [isLoading, push, pop, cancelGeneration]);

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
    model,
    onCycleAgent: cycleAgent,
    onNewConversation: () => {
      cancelGeneration();
      setMessages([]);
    },
  });

  return (
    <box flexDirection="column" width="100%" height="100%">
      <ChatArea messages={messages} />
      <InputBar
        commandContext={commandContext}
        onSubmitMessage={(text) => {
          void sendMessage(text);
        }}
        disabled={isLoading}
      />
      <StatusBar isLoading={isLoading} agent={agent} model={model} />
    </box>
  );
}
