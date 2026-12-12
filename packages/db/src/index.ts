import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { EMBEDDED_MIGRATIONS } from "./migrations.ts";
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

function hasTable(sqlite: Database, name: string): boolean {
  const row = sqlite
    .query<{ found: number }, [string]>(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name);
  return row !== null;
}

function hasAppliedMigrations(sqlite: Database): boolean {
  if (!hasTable(sqlite, "__drizzle_migrations")) {
    return false;
  }
  const row = sqlite
    .query<{ count: number }, []>(
      "SELECT COUNT(*) AS count FROM __drizzle_migrations",
    )
    .get();
  return (row?.count ?? 0) > 0;
}

/**
 * Records the initial migration in `__drizzle_migrations` for databases
 * previously created via `drizzle-kit push` so subsequent migrations still run.
 */
function baselinePrePushedMigrations(sqlite: Database): void {
  const initial = EMBEDDED_MIGRATIONS[0];
  if (!initial) return;

  const hash = createHash("sha256").update(initial.sql).digest("hex");

  sqlite.run(`
    CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      id INTEGER PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric,
      name text,
      applied_at TEXT
    )
  `);
  sqlite
    .query(
      'INSERT INTO "__drizzle_migrations" ("hash", "created_at", "name", "applied_at") VALUES (?, ?, ?, ?)',
    )
    .run(hash, initial.timestamp, initial.name, new Date().toISOString());
}

/**
 * Opens a `bun:sqlite` database, enables WAL mode and foreign key constraints,
 * applies embedded Drizzle migrations, and returns a Drizzle ORM instance
 * alongside the underlying SQLite handle.
 */
export function createDb(dbPath?: string) {
  const resolvedPath = dbPath ?? process.env.DB_FILE_NAME ?? getDefaultDbPath();

  if (resolvedPath !== ":memory:") {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(resolvedPath, { create: true });
  sqlite.run("PRAGMA busy_timeout = 5000;");
  sqlite.run("PRAGMA journal_mode = WAL;");

  const db = drizzle({ client: sqlite, relations });

  if (
    hasTable(sqlite, "sessions") &&
    hasTable(sqlite, "messages") &&
    !hasAppliedMigrations(sqlite)
  ) {
    baselinePrePushedMigrations(sqlite);
  }

  migrate(db, { migrationsJournal: EMBEDDED_MIGRATIONS });
  sqlite.run("PRAGMA foreign_keys = ON;");
  return { db, sqlite };
}

export type AppDatabase = ReturnType<typeof createDb>["db"];
