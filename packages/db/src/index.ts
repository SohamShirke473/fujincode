import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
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

const MIGRATIONS_FOLDER = join(import.meta.dir, "..", "drizzle");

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

function parseMigrationTimestampMillis(folderName: string): number {
  const dateStr = folderName.slice(0, 14);
  const year = Number.parseInt(dateStr.slice(0, 4), 10);
  const month = Number.parseInt(dateStr.slice(4, 6), 10) - 1;
  const day = Number.parseInt(dateStr.slice(6, 8), 10);
  const hour = Number.parseInt(dateStr.slice(8, 10), 10);
  const minute = Number.parseInt(dateStr.slice(10, 12), 10);
  const second = Number.parseInt(dateStr.slice(12, 14), 10);
  return Date.UTC(year, month, day, hour, minute, second);
}

/**
 * Records the initial migration in `__drizzle_migrations` for databases
 * previously created via `drizzle-kit push` so subsequent migrations still run.
 */
function baselinePrePushedMigrations(sqlite: Database): void {
  if (!existsSync(MIGRATIONS_FOLDER)) return;
  const migrations = readdirSync(MIGRATIONS_FOLDER)
    .map((name) => ({
      name,
      sqlPath: join(MIGRATIONS_FOLDER, name, "migration.sql"),
    }))
    .filter((entry) => existsSync(entry.sqlPath))
    .sort((a, b) => a.name.localeCompare(b.name));

  const initial = migrations[0];
  if (!initial) return;

  const query = readFileSync(initial.sqlPath, "utf8");
  const hash = createHash("sha256").update(query).digest("hex");
  const createdAt = parseMigrationTimestampMillis(initial.name);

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
    .run(hash, createdAt, initial.name, new Date().toISOString());
}

/**
 * Opens a `bun:sqlite` database, enables WAL mode and foreign key constraints,
 * applies Drizzle migrations, and returns a Drizzle ORM instance alongside the
 * underlying SQLite handle.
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

  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  sqlite.run("PRAGMA foreign_keys = ON;");
  return { db, sqlite };
}

export type AppDatabase = ReturnType<typeof createDb>["db"];
