import { TextAttributes } from "@opentui/core";
import {
  AGENTS,
  type AgentId,
  DEFAULT_AGENT,
  DEFAULT_MODEL,
} from "../chat/types.ts";
import { useTheme } from "../providers/index.ts";
import { Spinner } from "./chat/Spinner.tsx";

export interface StatusBarProps {
  isLoading?: boolean;
  activity?: string;
  agent?: AgentId;
  provider?: string;
  model?: string;
}

export function StatusBar({
  isLoading = false,
  activity,
  agent = DEFAULT_AGENT,
  provider,
  model = DEFAULT_MODEL,
}: StatusBarProps) {
  const { theme, colors } = useTheme();
  const modelLabel = provider ? `${provider}/${model}` : model;

  return (
    <box
      width="100%"
      paddingX={1}
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
    >
      <box flexDirection="row" gap={2} alignItems="center">
        {isLoading ? (
          <Spinner active label={activity ?? "Thinking..."} />
        ) : (
          <>
            <text attributes={TextAttributes.DIM}>
              {"model: "}
              <span attributes={TextAttributes.BOLD} fg={colors.text}>
                {modelLabel}
              </span>
            </text>
            <text attributes={TextAttributes.DIM}>
              {"theme: "}
              <span attributes={TextAttributes.BOLD} fg={colors.accentMuted}>
                {theme.name}
              </span>
            </text>
          </>
        )}
      </box>
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
          tab
        </text>
        {AGENTS.map((item) => {
          const isActive = item.id === agent;
          return (
            <text
              key={item.id}
              fg={isActive ? colors.accent : colors.textMuted}
              attributes={isActive ? TextAttributes.BOLD : TextAttributes.DIM}
            >
              {isActive ? `[${item.label}]` : item.label}
            </text>
          );
        })}
      </box>
    </box>
  );
}
