import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { relations } from "./schema.ts";

export * from "./repositories/messages.ts";
export * from "./repositories/sessions.ts";
export type {
  MessageRow,
  NewMessageRow,
  NewSessionRow,
  SessionRow,
} from "./schema.ts";
export * as schema from "./schema.ts";

/**
 * Returns the default SQLite database file path (`~/.fujincode/fujincode.db`).
 */
export function getDefaultDbPath(): string {
  return join(homedir(), ".fujincode", "fujincode.db");
}

/**
 * Opens a `bun:sqlite` database, enables WAL mode and foreign key constraints,
 * and returns a Drizzle ORM instance alongside the underlying SQLite handle.
 */
export function createDb(dbPath?: string) {
  const resolvedPath = dbPath ?? process.env.DB_FILE_NAME ?? getDefaultDbPath();

  if (resolvedPath !== ":memory:") {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(resolvedPath, { create: true });
  sqlite.run("PRAGMA journal_mode = WAL;");
  sqlite.run("PRAGMA foreign_keys = ON;");

  const db = drizzle({ client: sqlite, relations });
  return { db, sqlite };
}

export type AppDatabase = ReturnType<typeof createDb>["db"];
