import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { SQLiteTransaction } from "drizzle-orm/sqlite-core";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

/** A transaction handle. Functions that take an `Executor` work inside or outside one. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Executor = Db | Tx;

/**
 * Runs a read-then-write as one unit. At the top level it takes the write lock up front
 * (BEGIN IMMEDIATE), so what it read cannot go stale before it writes; inside an open
 * transaction it nests as a savepoint.
 */
export function writeTransaction<T>(db: Executor, run: (tx: Tx) => T): T {
  return db instanceof SQLiteTransaction
    ? db.transaction(run)
    : db.transaction(run, { behavior: "immediate" });
}

export interface Database {
  db: Db;
  sqlite: BetterSqlite3.Database;
  close(): void;
}

const MIGRATIONS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../migrations",
);

function applyPendingMigrations(sqlite: BetterSqlite3.Database): void {
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied = new Set(
    sqlite.prepare("SELECT name FROM schema_migrations").pluck().all(),
  );
  const record = sqlite.prepare(
    "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
  );
  const pending = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql") && !applied.has(name))
    .sort();
  for (const name of pending) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, name), "utf8"));
    record.run(name, Date.now());
  }
}

/** Opens the SQLite file (creating it and its directory) and brings the schema up to date. */
export function openDatabase(path: string): Database {
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new BetterSqlite3(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.transaction(() => applyPendingMigrations(sqlite)).immediate();
  return {
    db: drizzle(sqlite, { schema }),
    sqlite,
    close: () => sqlite.close(),
  };
}

/**
 * Drops every table and recreates the schema in one transaction, so other connections
 * (a running API) see either the old database or the new empty one.
 *
 * This is an environment-level rebuild for the fixture reset. It is the only way journal
 * entries ever disappear, and it never edits individual entries: the whole practice
 * database starts over. Do not point it at a production database.
 */
export function rebuildDatabase(database: Database): void {
  const { sqlite } = database;
  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite
      .transaction(() => {
        const tables = sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
          )
          .pluck()
          .all() as string[];
        for (const table of tables) sqlite.exec(`DROP TABLE "${table}"`);
        applyPendingMigrations(sqlite);
      })
      .immediate();
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}
