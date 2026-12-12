import type {
  AgentId,
  FinishReason,
  MessagePart,
  MessageRole,
  MessageStatus,
  TokenUsage,
} from "@fujincode/shared";
import { asc, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "../index.ts";
import { type MessageRow, messages, sessions } from "../schema.ts";

export interface AddMessageInput {
  id?: string;
  sessionId: string;
  role: MessageRole;
  parts: MessagePart[];
  agent?: AgentId | null;
  provider?: string | null;
  model?: string | null;
  status?: MessageStatus;
  finishReason?: FinishReason | null;
  usage?: TokenUsage;
}

export interface UpdateMessageInput {
  parts?: MessagePart[];
  status?: MessageStatus;
  finishReason?: FinishReason | null;
  usage?: TokenUsage;
}

export function addMessage(
  db: AppDatabase,
  input: AddMessageInput,
): MessageRow {
  const now = new Date();
  const row: MessageRow = {
    id: input.id ?? crypto.randomUUID(),
    sessionId: input.sessionId,
    role: input.role,
    parts: input.parts,
    agent: input.agent ?? null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    status: input.status ?? "complete",
    finishReason: input.finishReason ?? null,
    inputTokens: input.usage?.inputTokens ?? null,
    outputTokens: input.usage?.outputTokens ?? null,
    reasoningTokens: input.usage?.reasoningTokens ?? null,
    cachedInputTokens: input.usage?.cachedInputTokens ?? null,
    createdAt: now,
  };

  db.transaction((tx) => {
    tx.insert(messages).values(row).run();
    tx.update(sessions)
      .set({ updatedAt: now })
      .where(eq(sessions.id, input.sessionId))
      .run();
  });

  return row;
}

export function updateMessage(
  db: AppDatabase,
  messageId: string,
  patch: UpdateMessageInput,
): MessageRow | undefined {
  const updates = {
    ...(patch.parts !== undefined ? { parts: patch.parts } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.finishReason !== undefined
      ? { finishReason: patch.finishReason }
      : {}),
    ...(patch.usage?.inputTokens !== undefined
      ? { inputTokens: patch.usage.inputTokens }
      : {}),
    ...(patch.usage?.outputTokens !== undefined
      ? { outputTokens: patch.usage.outputTokens }
      : {}),
    ...(patch.usage?.reasoningTokens !== undefined
      ? { reasoningTokens: patch.usage.reasoningTokens }
      : {}),
    ...(patch.usage?.cachedInputTokens !== undefined
      ? { cachedInputTokens: patch.usage.cachedInputTokens }
      : {}),
  };

  if (Object.keys(updates).length > 0) {
    db.update(messages).set(updates).where(eq(messages.id, messageId)).run();
  }

  return db.select().from(messages).where(eq(messages.id, messageId)).get();
}

export function listMessagesBySession(
  db: AppDatabase,
  sessionId: string,
): MessageRow[] {
  return db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(asc(messages.createdAt), asc(sql`rowid`))
    .all();
}

export function clearSessionMessages(db: AppDatabase, sessionId: string): void {
  db.delete(messages).where(eq(messages.sessionId, sessionId)).run();
}
