import { desc, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "../index.ts";
import { type SessionRow, sessions } from "../schema.ts";

export interface CreateSessionInput {
  id?: string;
  workspacePath: string;
  title?: string;
  summary?: string | null;
  parentSessionId?: string | null;
}

export interface UpdateSessionInput {
  title?: string;
  summary?: string | null;
}

export function createSession(
  db: AppDatabase,
  input: CreateSessionInput,
): SessionRow {
  const now = new Date();
  const row: SessionRow = {
    id: input.id ?? crypto.randomUUID(),
    workspacePath: input.workspacePath,
    title: input.title ?? "New Session",
    summary: input.summary ?? null,
    parentSessionId: input.parentSessionId ?? null,
    createdAt: now,
    updatedAt: now,
  };

  db.insert(sessions).values(row).run();
  return row;
}

export function getSessionById(
  db: AppDatabase,
  sessionId: string,
): SessionRow | undefined {
  return db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
}

export function listSessionsByWorkspace(
  db: AppDatabase,
  workspacePath: string,
  limit = 50,
): SessionRow[] {
  return db
    .select()
    .from(sessions)
    .where(eq(sessions.workspacePath, workspacePath))
    .orderBy(desc(sessions.updatedAt), desc(sql`rowid`))
    .limit(limit)
    .all();
}

export function updateSession(
  db: AppDatabase,
  sessionId: string,
  patch: UpdateSessionInput,
): SessionRow | undefined {
  const updatedAt = new Date();
  db.update(sessions)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
      updatedAt,
    })
    .where(eq(sessions.id, sessionId))
    .run();

  return getSessionById(db, sessionId);
}

export function deleteSession(db: AppDatabase, sessionId: string): void {
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
}
