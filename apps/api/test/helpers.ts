import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadCatalog, type Catalog } from "@ama/catalog";
import { onTestFinished } from "vitest";
import { createApp, type Clock } from "../src/app";
import { REPO_ROOT } from "../src/config";
import { openDatabase, type Database } from "../src/db";
import { loadFixtures } from "../src/fixtures";
import type { Gateway } from "../src/gateway";

export const FIXTURE_PASSWORD = "practice-password-1";
export const DEMO_EMAIL = "demo@practice.example";
export const EMPTY_EMAIL = "empty@practice.example";

export function practiceCatalog(): Catalog {
  return loadCatalog(resolve(REPO_ROOT, "catalog/practice.json"));
}

export interface TestAppOptions {
  fixtures?: boolean;
  /** Stand-in for the 推理网关. By default it routes every catalog model. */
  gateway?: Gateway;
  catalog?: Catalog;
}

export interface TestClock extends Clock {
  advance(milliseconds: number): void;
}

function createTestClock(): TestClock {
  let current = Date.parse("2026-12-05T00:00:00.000Z");
  return {
    now: () => new Date(current),
    advance: (milliseconds) => {
      current += milliseconds;
    },
  };
}

/** Response bodies are asserted on directly, so tests read them untyped. */
export async function json(response: Response): Promise<any> {
  return response.json();
}

/** A fresh Idempotency-Key header, for writes where the key itself is not under test. */
export function idempotencyKey(
  key: string = randomUUID(),
): Record<string, string> {
  return { "idempotency-key": key };
}

type Requester = (
  path: string,
  init?: RequestInit,
) => Response | Promise<Response>;

/** Talks to the app over its HTTP surface and keeps the session cookie like a browser would. */
export class TestClient {
  cookie = "";

  constructor(private readonly request: Requester) {}

  async send(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const response = await this.request(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) this.cookie = setCookie.split(";")[0] ?? "";
    return response;
  }

  get(path: string, headers?: Record<string, string>) {
    return this.send("GET", path, undefined, headers);
  }

  post(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.send("POST", path, body, headers);
  }

  login(email: string, password: string = FIXTURE_PASSWORD) {
    return this.post("/api/auth/login", { email, password });
  }
}

export interface TestApp {
  clock: TestClock;
  databasePath: string;
  database(): Database;
  client(): TestClient;
  loggedIn(email: string): Promise<TestClient>;
  /** Closes the database and boots a fresh app on the same file, like a process restart. */
  restart(): void;
}

export function startTestApp(options: TestAppOptions = {}): TestApp {
  const directory = mkdtempSync(join(tmpdir(), "ama-test-"));
  const databasePath = join(directory, "app.sqlite");
  const clock = createTestClock();
  const catalog = options.catalog ?? practiceCatalog();
  const gateway = options.gateway ?? {
    listModelIds: async () => catalog.models.map((model) => model.id),
  };
  let database = openDatabase(databasePath);
  let app = createApp({ database, clock, gateway, catalog });
  if (options.fixtures !== false)
    loadFixtures(database, { password: FIXTURE_PASSWORD, clock });

  onTestFinished(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const testApp: TestApp = {
    clock,
    databasePath,
    database: () => database,
    client: () => new TestClient((path, init) => app.request(path, init)),
    loggedIn: async (email) => {
      const client = testApp.client();
      const response = await client.login(email);
      if (response.status !== 200)
        throw new Error(`login failed for ${email}: ${response.status}`);
      return client;
    },
    restart: () => {
      database.close();
      database = openDatabase(databasePath);
      app = createApp({ database, clock, gateway, catalog });
    },
  };
  return testApp;
}
