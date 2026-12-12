import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addMessage,
  createDb,
  createSession,
  listMessagesBySession,
} from "./index.ts";
import { EMBEDDED_MIGRATIONS } from "./migrations.ts";

test("applies embedded Drizzle migrations on fresh DB and reopens idempotently", () => {
  const dir = mkdtempSync(join(tmpdir(), "fujin-db-test-"));
  const dbPath = join(dir, "test.db");

  try {
    const first = createDb(dbPath);
    try {
      const session = createSession(first.db, {
        id: "s1",
        workspacePath: "/tmp/ws",
        title: "First",
      });
      addMessage(first.db, {
        id: "m1",
        sessionId: session.id,
        role: "user",
        parts: [{ type: "text", text: "hello" }],
      });
    } finally {
      first.sqlite.close();
    }

    const second = createDb(dbPath);
    try {
      const messages = listMessagesBySession(second.db, "s1");
      expect(messages).toHaveLength(1);
      expect(messages[0]?.parts).toEqual([{ type: "text", text: "hello" }]);
    } finally {
      second.sqlite.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("baselines pre-pushed databases without failing on existing tables", () => {
  const dir = mkdtempSync(join(tmpdir(), "fujin-db-prepush-"));
  const dbPath = join(dir, "prepush.db");

  try {
    const seed = new Database(dbPath, { create: true });
    const initialSql = EMBEDDED_MIGRATIONS[0]?.sql ?? "";
    for (const stmt of initialSql.split("--> statement-breakpoint")) {
      if (stmt.trim()) seed.run(stmt);
    }
    seed.close();

    const { db, sqlite } = createDb(dbPath);
    try {
      const session = createSession(db, {
        id: "s-pre",
        workspacePath: "/tmp/ws",
        title: "Baselined",
      });
      expect(session.id).toBe("s-pre");
    } finally {
      sqlite.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
