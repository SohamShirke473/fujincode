import {
  deleteSession,
  listSessionsByWorkspace,
  type SessionRow,
} from "@fujincode/db";
import { type ScrollBoxRenderable, TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  useApp,
  useDialog,
  useKeyboardLayer,
  useTheme,
  useToast,
} from "../../providers/index.ts";
import { DIALOG_LAYER_ID } from "../dialog/index.ts";

const MAX_VISIBLE_SESSIONS = 10;
const SESSION_LIST_LIMIT = 50;
const DEFAULT_DIALOG_WIDTH = 68;
const DIALOG_HORIZONTAL_MARGIN = 4;
const ROW_HORIZONTAL_CHROME = 8;
const MIN_TITLE_WIDTH = 1;

export interface SessionPickerProps {
  currentSessionId?: string;
}

function formatRelativeTime(date: Date, nowMs: number): string {
  const diffSeconds = Math.max(0, Math.floor((nowMs - date.getTime()) / 1000));
  if (diffSeconds < 60) {
    return "just now";
  }

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function truncateTitle(title: string, maxWidth: number): string {
  const normalized = title.replace(/\s+/g, " ").trim() || "Untitled";
  if (maxWidth <= 0) return "";
  if (normalized.length <= maxWidth) return normalized;
  if (maxWidth === 1) return "…";
  return `${normalized.slice(0, maxWidth - 1)}…`;
}

export function SessionPicker({ currentSessionId }: SessionPickerProps) {
  const { db, workspaceRoot } = useApp();
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const dialog = useDialog();
  const toast = useToast();
  const navigate = useNavigate();
  const dimensions = useTerminalDimensions();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);

  const [sessions, setSessions] = useState<SessionRow[]>(() =>
    listSessionsByWorkspace(db, workspaceRoot, SESSION_LIST_LIMIT),
  );
  const [selectedIndex, setSelectedIndex] = useState(() => {
    if (!currentSessionId) return 0;
    const index = sessions.findIndex(
      (session) => session.id === currentSessionId,
    );
    return Math.max(0, index);
  });

  const prevSourceRef = useRef({ db, workspaceRoot });
  useEffect(() => {
    if (
      prevSourceRef.current.db === db &&
      prevSourceRef.current.workspaceRoot === workspaceRoot
    ) {
      return;
    }
    prevSourceRef.current = { db, workspaceRoot };
    const loaded = listSessionsByWorkspace(
      db,
      workspaceRoot,
      SESSION_LIST_LIMIT,
    );
    setSessions(loaded);
    const currentIndex = currentSessionId
      ? loaded.findIndex((session) => session.id === currentSessionId)
      : -1;
    setSelectedIndex(Math.max(0, currentIndex));
  }, [db, workspaceRoot, currentSessionId]);

  useEffect(() => {
    const scrollbox = scrollboxRef.current;
    if (!scrollbox) return;

    const viewportTop = scrollbox.scrollTop;
    const viewportBottom = viewportTop + MAX_VISIBLE_SESSIONS - 1;

    if (selectedIndex < viewportTop) {
      scrollbox.scrollTo({ x: 0, y: selectedIndex });
    } else if (selectedIndex > viewportBottom) {
      scrollbox.scrollTo({
        x: 0,
        y: selectedIndex - MAX_VISIBLE_SESSIONS + 1,
      });
    }
  }, [selectedIndex]);

  useKeyboard((key) => {
    if (!isTopLayer(DIALOG_LAYER_ID)) return;
    if (sessions.length === 0) return;

    if (key.name === "up") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev <= 0 ? sessions.length - 1 : prev - 1));
      return;
    }

    if (key.name === "down") {
      key.preventDefault();
      setSelectedIndex((prev) => (prev >= sessions.length - 1 ? 0 : prev + 1));
      return;
    }

    if (key.name === "return") {
      key.preventDefault();
      const selected = sessions[selectedIndex];
      if (!selected) return;

      navigate(`/sessions/${selected.id}`);
      dialog.close();
      return;
    }

    if (
      (key.name === "d" && !key.ctrl && !key.meta) ||
      key.name === "backspace"
    ) {
      key.preventDefault();
      const selected = sessions[selectedIndex];
      if (!selected) return;

      try {
        deleteSession(db, selected.id);
      } catch {
        toast.show({
          message: "Failed to delete session",
          variant: "error",
        });
        return;
      }

      const nextSessions = sessions.filter(
        (session) => session.id !== selected.id,
      );
      setSessions(nextSessions);
      setSelectedIndex((prev) =>
        nextSessions.length === 0 ? 0 : Math.min(prev, nextSessions.length - 1),
      );
      toast.show({
        message: "Deleted session",
        variant: "info",
      });

      if (selected.id === currentSessionId) {
        dialog.close();
        navigate("/");
      }
    }
  });

  const dialogWidth = Math.max(
    20,
    Math.min(DEFAULT_DIALOG_WIDTH, dimensions.width - DIALOG_HORIZONTAL_MARGIN),
  );
  const innerRowWidth = Math.max(
    MIN_TITLE_WIDTH,
    dialogWidth - ROW_HORIZONTAL_CHROME,
  );
  const visibleRows = Math.min(MAX_VISIBLE_SESSIONS, sessions.length);
  const nowMs = Date.now();

  return (
    <box flexDirection="column" gap={1}>
      {sessions.length === 0 ? (
        <text fg={colors.textMuted}>
          {"No saved sessions for this workspace yet."}
        </text>
      ) : (
        <scrollbox ref={scrollboxRef} width="100%" height={visibleRows} scrollY>
          {sessions.map((session, index) => {
            const isSelected = index === selectedIndex;
            const isCurrent = session.id === currentSessionId;
            const timestamp = formatRelativeTime(session.updatedAt, nowMs);
            const markerWidth = isCurrent ? 2 : 0;
            const maxTitleWidth = Math.max(
              MIN_TITLE_WIDTH,
              innerRowWidth - 2 - markerWidth - timestamp.length - 2,
            );
            const title = truncateTitle(session.title, maxTitleWidth);

            return (
              <box
                key={session.id}
                width="100%"
                height={1}
                flexDirection="row"
                justifyContent="space-between"
                paddingX={1}
                backgroundColor={
                  isSelected ? colors.selectionBg : "transparent"
                }
              >
                <text
                  wrapMode="none"
                  fg={isSelected ? colors.selectionFg : colors.text}
                  attributes={
                    isSelected ? TextAttributes.BOLD : TextAttributes.NONE
                  }
                >
                  {`${isSelected ? "▶" : " "} ${title}${isCurrent ? " *" : ""}`}
                </text>
                <text
                  wrapMode="none"
                  fg={isSelected ? colors.selectionFg : colors.textMuted}
                >
                  {timestamp}
                </text>
              </box>
            );
          })}
        </scrollbox>
      )}
      <text attributes={TextAttributes.DIM}>
        {"↑/↓ navigate  •  Enter open  •  d delete  •  Esc close"}
      </text>
    </box>
  );
}
