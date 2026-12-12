import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import type { SessionLocationState } from "../chat/types.ts";
import { Spinner } from "../components/chat/index.ts";

export interface NewSessionScreenProps {
  createSessionId?: () => string;
}

export function NewSessionScreen({
  createSessionId = () => crypto.randomUUID(),
}: NewSessionScreenProps) {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const sessionId = createSessionId();
    const state = (location.state as SessionLocationState | null) ?? undefined;
    navigate(`/sessions/${sessionId}`, { replace: true, state });
  }, [createSessionId, location.state, navigate]);

  return (
    <box width="100%" height="100%" alignItems="center" justifyContent="center">
      <Spinner active label="Starting session..." />
    </box>
  );
}
