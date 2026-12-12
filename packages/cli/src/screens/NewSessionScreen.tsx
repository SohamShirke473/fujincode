import { createSession, getSessionById } from "@fujincode/db";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  deriveSessionTitle,
  type SessionLocationState,
} from "../chat/types.ts";
import { Spinner } from "../components/chat/index.ts";
import { useApp } from "../providers/index.ts";

export interface NewSessionScreenProps {
  createSessionId?: () => string;
}

export function NewSessionScreen({
  createSessionId = () => crypto.randomUUID(),
}: NewSessionScreenProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { db, workspaceRoot } = useApp();
  const createdRef = useRef(false);

  useEffect(() => {
    if (createdRef.current) return;
    createdRef.current = true;

    const sessionId = createSessionId();
    const state = (location.state as SessionLocationState | null) ?? undefined;
    const title = deriveSessionTitle(state?.message);

    if (!getSessionById(db, sessionId)) {
      createSession(db, {
        id: sessionId,
        workspacePath: workspaceRoot,
        title,
      });
    }

    navigate(`/sessions/${sessionId}`, { replace: true, state });
  }, [createSessionId, db, location.state, navigate, workspaceRoot]);

  return (
    <box width="100%" height="100%" alignItems="center" justifyContent="center">
      <Spinner active label="Starting session..." />
    </box>
  );
}
