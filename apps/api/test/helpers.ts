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
import type { MailMessage, Mailer } from "../src/mailer";
import type { ExternalServices } from "../src/services";

export const FIXTURE_PASSWORD = "practice-password-1";
export const DEMO_EMAIL = "demo@practice.example";
export const EMPTY_EMAIL = "empty@practice.example";
export const ADMIN_EMAIL = "admin@practice.example";

export function practiceCatalog(): Catalog {
  return loadCatalog(resolve(REPO_ROOT, "catalog/practice.json"));
}

export interface TestAppOptions {
  fixtures?: boolean;
  forceSecureSessionCookie?: boolean;
  /** Stand-in for the 推理网关. By default it routes every catalog model. */
  gateway?: Gateway;
  catalog?: Catalog;
  /** Stand-in for outgoing email. By default a recording one, readable as `app.mailer`. */
  mailer?: Mailer;
  services?:
    ExternalServices | ((database: Database, clock: Clock) => ExternalServices);
}

/** A stand-in mail service that keeps what it was asked to send. */
export function recordingMailer() {
  const sent: MailMessage[] = [];
  return {
    sent,
    send: (message: MailMessage) => void sent.push(message),
    /** The verification code in the latest message to an address. */
    codeFor(email: string): string {
      const message = sent.findLast((item) => item.to === email);
      const code = message?.text.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error(`no verification code was mailed to ${email}`);
      return code;
    },
  };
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
  mailer: ReturnType<typeof recordingMailer>;
  databasePath: string;
  database(): Database;
  client(): TestClient;
  /** A raw request to the app, for callers that do not use a session. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /** Same as `request`, with the TCP peer the test wants the app to see. */
  requestFrom(
    peer: string,
    path: string,
    init?: RequestInit,
  ): Promise<Response>;
  loggedIn(email: string): Promise<TestClient>;
  /** Closes the database and boots a fresh app on the same file, like a process restart. */
  restart(): void;
}

export function startTestApp(options: TestAppOptions = {}): TestApp {
  const directory = mkdtempSync(join(tmpdir(), "ama-test-"));
  const databasePath = join(directory, "app.sqlite");
  const clock = createTestClock();
  const catalog = options.catalog ?? practiceCatalog();
  const gateway =
    options.gateway ?? scriptedGateway(catalog.models.map((model) => model.id));
  let database = openDatabase(databasePath);
  const recorder = recordingMailer();
  const mailer = options.mailer ?? recorder;
  const services =
    typeof options.services === "function"
      ? options.services(database, clock)
      : options.services;
  let app = createApp({
    database,
    clock,
    gateway,
    catalog,
    mailer,
    services,
    forceSecureSessionCookie: options.forceSecureSessionCookie,
  });
  if (options.fixtures !== false)
    loadFixtures(database, { password: FIXTURE_PASSWORD, clock, catalog });

  onTestFinished(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const testApp: TestApp = {
    clock,
    mailer: recorder,
    databasePath,
    database: () => database,
    client: () => new TestClient((path, init) => app.request(path, init)),
    request: async (path, init) => app.request(path, init),
    requestFrom: async (peer, path, init) =>
      app.request(path, init, {
        incoming: {
          socket: { remoteAddress: peer },
        },
      }),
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
      app = createApp({
        database,
        clock,
        gateway,
        catalog,
        mailer,
        services,
        forceSecureSessionCookie: options.forceSecureSessionCookie,
      });
    },
  };
  return testApp;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

/** A stand-in 推理网关 whose next answers the test scripts. It records every chat body it is sent. */
export function scriptedGateway(
  modelIds = ["ama-chat-standard", "ama-chat-lite"],
) {
  type Behaviour = (
    body: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
  const completion = (body: Record<string, unknown>, usage: ChatUsage) => ({
    id: "upstream-completion",
    object: "chat.completion",
    model: body.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "你好，我是练习模型。" },
        finish_reason: "stop",
      },
    ],
    usage: {
      ...usage,
      total_tokens: usage.prompt_tokens + usage.completion_tokens,
    },
  });
  let behaviour: Behaviour = async (body) =>
    completion(body, { prompt_tokens: 10, completion_tokens: 20 });
  const seen: Record<string, unknown>[] = [];

  return {
    seen,
    listModelIds: async () => modelIds,
    chatCompletion: (body: Record<string, unknown>, signal: AbortSignal) => {
      seen.push(body);
      return behaviour(body, signal);
    },
    replyWith(usage: ChatUsage) {
      behaviour = async (body) => completion(body, usage);
    },
    replyWithBody(body: Record<string, unknown>) {
      behaviour = async () => body;
    },
    failWith(error: unknown) {
      behaviour = async () => {
        throw error;
      };
    },
    /** The next call waits, like a slow upstream, until `finish` is called or the caller aborts. */
    hold(usage: ChatUsage = { prompt_tokens: 10, completion_tokens: 20 }) {
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => (finish = resolve));
      behaviour = async (body, signal) => {
        await Promise.race([
          gate,
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason)),
          ),
        ]);
        return completion(body, usage);
      };
      return { finish };
    },
  };
}

/** A logged-in 空态账户 with the given 余额 (via a real top-up) and a freshly issued 平台密钥. */
export async function developerWithKey(app: TestApp, balance: string) {
  const client = await app.loggedIn(EMPTY_EMAIL);
  if (balance !== "0") {
    const created = await client.post(
      "/api/topup-orders",
      { amount: balance },
      idempotencyKey(),
    );
    const { order } = await json(created);
    await client.post(
      `/api/topup-orders/${order.orderNo}/confirm`,
      undefined,
      idempotencyKey(),
    );
  }
  const issued = await json(
    await client.post("/api/keys", { name: "calls" }, idempotencyKey()),
  );
  const chat = (
    body: unknown,
    init: { secret?: string; signal?: AbortSignal } = {},
  ) =>
    app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${init.secret ?? issued.secret}`,
      },
      body: JSON.stringify(body),
      signal: init.signal,
    });
  const wallet = async () => {
    const view = await json(await client.get("/api/wallet"));
    return [view.balance.amountE4, view.hold.amountE4, view.available.amountE4];
  };
  const calls = async () => (await json(await client.get("/api/calls"))).calls;
  const actions = async () =>
    (await json(await client.get("/api/ledger/entries"))).entries.map(
      (entry: { action: string }) => entry.action,
    );
  return {
    client,
    secret: issued.secret as string,
    keyId: issued.key.id as string,
    chat,
    wallet,
    calls,
    actions,
  };
}
