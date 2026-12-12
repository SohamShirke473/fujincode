import { TextAttributes } from "@opentui/core";
import { useNavigate } from "react-router";
import { DEFAULT_MODEL, type SessionLocationState } from "../chat/types.ts";
import { InputBar } from "../components/chat/index.ts";
import { Header } from "../components/Header.tsx";
import { StatusBar } from "../components/StatusBar.tsx";
import { useAgentSwitch } from "../hooks/useAgentSwitch.ts";
import { useAppCommands } from "../hooks/useAppCommands.tsx";
import { useTheme } from "../providers/index.ts";

export function HomeScreen() {
  const navigate = useNavigate();
  const { colors } = useTheme();
  const { agent, cycleAgent } = useAgentSwitch();
  const model = DEFAULT_MODEL;

  const commandContext = useAppCommands({
    messageCount: 0,
    agent,
    model,
    onCycleAgent: cycleAgent,
  });

  const handleSubmitMessage = (text: string) => {
    const state: SessionLocationState = { message: text, agent };
    navigate("/sessions/new", { state });
  };

  return (
    <box flexDirection="column" width="100%" height="100%">
      <Header />
      <box
        flexGrow={1}
        flexBasis={0}
        minHeight={0}
        width="100%"
        paddingX={1}
        paddingY={1}
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        gap={1}
      >
        <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
          What would you like to work on?
        </text>
        <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
          Type a message to start a session, /help for commands, or Tab to
          switch agents.
        </text>
      </box>
      <InputBar
        commandContext={commandContext}
        onSubmitMessage={handleSubmitMessage}
      />
      <StatusBar agent={agent} model={model} />
    </box>
  );
}
