/// <reference path="./sql.d.ts" />
import type { MigrationsJournal } from "drizzle-orm/migrator";
import initialMigrationSql from "../drizzle/20261212173126_shallow_caretaker/migration.sql" with {
  type: "text",
};

export function parseMigrationTimestampMillis(folderName: string): number {
  const dateStr = folderName.slice(0, 14);
  const year = Number.parseInt(dateStr.slice(0, 4), 10);
  const month = Number.parseInt(dateStr.slice(4, 6), 10) - 1;
  const day = Number.parseInt(dateStr.slice(6, 8), 10);
  const hour = Number.parseInt(dateStr.slice(8, 10), 10);
  const minute = Number.parseInt(dateStr.slice(10, 12), 10);
  const second = Number.parseInt(dateStr.slice(12, 14), 10);
  return Date.UTC(year, month, day, hour, minute, second);
}

function entry(name: string, sql: string) {
  return {
    name,
    sql,
    timestamp: parseMigrationTimestampMillis(name),
  };
}

/**
 * Drizzle migrations bundled directly into the JS/binary output so
 * `createDb()` works inside standalone compiled binaries without needing
 * `packages/db/drizzle/` on disk.
 *
 * When adding a new Drizzle migration via `bun run db:generate`, register it
 * here in chronological order.
 */
export const EMBEDDED_MIGRATIONS: MigrationsJournal = [
  entry("20261212173126_shallow_caretaker", initialMigrationSql),
];
