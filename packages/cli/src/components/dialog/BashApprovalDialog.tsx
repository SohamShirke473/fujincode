import type { ApprovalDecision, PendingApproval } from "@fujincode/core";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useRef } from "react";
import { useKeyboardLayer, useTheme } from "../../providers/index.ts";
import { DIALOG_LAYER_ID } from "./Dialog.tsx";

export interface BashApprovalDialogProps {
  request: PendingApproval;
  onDecision: (decision: ApprovalDecision) => void;
}

function parseBashInput(input: unknown): { command: string; cwd?: string } {
  if (typeof input === "object" && input !== null) {
    const record = input as Record<string, unknown>;
    const command =
      typeof record.command === "string"
        ? record.command
        : JSON.stringify(input);
    const cwd =
      typeof record.cwd === "string" && record.cwd.trim().length > 0
        ? record.cwd.trim()
        : undefined;
    return { command, cwd };
  }
  return { command: String(input ?? "") };
}

export function BashApprovalDialog({
  request,
  onDecision,
}: BashApprovalDialogProps) {
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const approvalIdRef = useRef(request.approvalId);
  const decidedRef = useRef(false);

  if (approvalIdRef.current !== request.approvalId) {
    approvalIdRef.current = request.approvalId;
    decidedRef.current = false;
  }

  const { command, cwd } = parseBashInput(request.input);

  const submitDecision = (decision: ApprovalDecision) => {
    if (decidedRef.current) return;
    decidedRef.current = true;
    onDecision(decision);
  };

  useKeyboard((key) => {
    if (!isTopLayer(DIALOG_LAYER_ID) || decidedRef.current) return;
    if (key.ctrl || key.meta) return;

    if (key.name === "y" || key.name === "return") {
      key.preventDefault();
      submitDecision({ approved: true });
      return;
    }

    if (key.name === "s") {
      key.preventDefault();
      submitDecision({
        approved: true,
        allowForSession: command,
      });
      return;
    }

    if (key.name === "n") {
      key.preventDefault();
      submitDecision({
        approved: false,
        reason: "Denied by user",
      });
    }
  });

  return (
    <box flexDirection="column" gap={1}>
      <box
        border={["left"]}
        borderStyle="heavy"
        borderColor={colors.accent}
        paddingX={1}
        flexDirection="column"
      >
        <text fg={colors.textBright} attributes={TextAttributes.BOLD}>
          <span fg={colors.accent}>{"$ "}</span>
          {command}
        </text>
        {cwd ? (
          <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
            {`cwd: ${cwd}`}
          </text>
        ) : null}
      </box>

      {request.reason ? (
        <text fg={colors.textMuted} attributes={TextAttributes.DIM}>
          {request.reason}
        </text>
      ) : null}

      <box flexDirection="row" gap={2}>
        <text fg={colors.success} attributes={TextAttributes.BOLD}>
          {"[y/Enter] Allow once"}
        </text>
        <text fg={colors.info} attributes={TextAttributes.BOLD}>
          {"[s] Allow for session"}
        </text>
        <text fg={colors.error} attributes={TextAttributes.BOLD}>
          {"[n/Esc] Deny"}
        </text>
      </box>
    </box>
  );
}
