import { useKeyboard } from "@opentui/react";
import { useCallback, useState } from "react";
import { type AgentId, DEFAULT_AGENT, getNextAgent } from "../chat/types.ts";
import { useKeyboardLayer } from "../providers/index.ts";

export function useAgentSwitch(initialAgent: AgentId = DEFAULT_AGENT) {
  const [agent, setAgent] = useState<AgentId>(initialAgent);
  const { isTopLayer } = useKeyboardLayer();

  const cycleAgent = useCallback(() => {
    setAgent((prev) => getNextAgent(prev));
  }, []);

  useKeyboard((key) => {
    if (key.name !== "tab" || !isTopLayer("base")) return;
    key.preventDefault();
    cycleAgent();
  });

  return { agent, setAgent, cycleAgent };
}
