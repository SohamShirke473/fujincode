import type {
  AgentId,
  FinishReason,
  MessagePart,
  MessageRole,
  MessageStatus,
} from "@fujincode/shared";
import { defineRelations } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    workspacePath: text("workspace_path").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    parentSessionId: text("parent_session_id").references(
      (): AnySQLiteColumn => sessions.id,
      { onDelete: "set null" },
    ),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("sessions_workspace_updated_idx").on(
      table.workspacePath,
      table.updatedAt,
    ),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    role: text("role").$type<MessageRole>().notNull(),
    parts: text("parts", { mode: "json" }).$type<MessagePart[]>().notNull(),
    agent: text("agent").$type<AgentId>(),
    provider: text("provider"),
    model: text("model"),
    status: text("status").$type<MessageStatus>().notNull().default("complete"),
    finishReason: text("finish_reason").$type<FinishReason>(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("messages_session_created_idx").on(table.sessionId, table.createdAt),
  ],
);

export const relations = defineRelations({ sessions, messages }, (r) => ({
  sessions: {
    messages: r.many.messages({
      from: r.sessions.id,
      to: r.messages.sessionId,
    }),
    parentSession: r.one.sessions({
      from: r.sessions.parentSessionId,
      to: r.sessions.id,
    }),
  },
  messages: {
    session: r.one.sessions({
      from: r.messages.sessionId,
      to: r.sessions.id,
    }),
  },
}));

export type SessionRow = typeof sessions.$inferSelect;
export type NewSessionRow = typeof sessions.$inferInsert;
export type MessageRow = typeof messages.$inferSelect;
export type NewMessageRow = typeof messages.$inferInsert;
