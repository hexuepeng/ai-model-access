import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";
import { findAccountByEmail } from "../src/accounts";
import { loadFixtures } from "../src/fixtures";
import { identifyPlatformKey } from "../src/keys";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  FIXTURE_PASSWORD,
  idempotencyKey,
  json,
  startTestApp,
  type TestClient,
} from "./helpers";

const SECRET = /^sk-ama-[A-Za-z0-9_-]{40,}$/;

async function issue(client: TestClient, name = "production-api") {
  const response = await client.post("/api/keys", { name }, idempotencyKey());
  expect(response.status).toBe(201);
  return (await json(response)) as {
    key: { id: string; name: string; mask: string };
    secret: string;
  };
}

const keys = async (client: TestClient, query = "") =>
  (await json(await client.get(`/api/keys${query}`))).keys;

test("issuing a 平台密钥 shows the plaintext once; afterwards only the mask exists", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  const { key, secret } = await issue(client, "production-api");

  expect(secret).toMatch(SECRET);
  expect(key).toEqual({
    id: expect.stringMatching(/^key_[0-9a-f]{16}$/),
    name: "production-api",
    mask: expect.stringMatching(/^sk-ama-.{4}\*{4,}.{4}$/),
    status: "enabled",
    createdAt: "2026-12-05T00:00:00.000Z",
    modelScope: "platform_default",
    rateLimit: "platform_default",
    expiresAt: null,
  });
  expect(key.mask.slice(-4)).toBe(secret.slice(-4));
  const listed = await client.get("/api/keys");
  const listedText = await listed.text();
  expect(JSON.parse(listedText).keys).toEqual([key]);
  expect(listedText).not.toContain(secret);
});

test("the plaintext is never stored: the database files do not contain it", async () => {
  const app = startTestApp();
  const { secret } = await issue(await app.loggedIn(EMPTY_EMAIL));
  app.restart();

  const directory = dirname(app.databasePath);
  const stored = readdirSync(directory).map((file) =>
    readFileSync(join(directory, file)).toString("latin1"),
  );

  expect(stored.length).toBeGreaterThan(0);
  expect(stored.some((content) => content.includes(secret))).toBe(false);
  expect(stored.some((content) => content.includes(secret.slice(7, 27)))).toBe(
    false,
  );
});

test.each([[undefined], [""], ["   "], [42], ["x".repeat(65)]])(
  "a key name of %j is refused and nothing is issued",
  async (name) => {
    const client = await startTestApp().loggedIn(EMPTY_EMAIL);

    const response = await client.post("/api/keys", { name }, idempotencyKey());

    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe("invalid_key_name");
    expect(await keys(client)).toEqual([]);
  },
);

test("issuing requires an Idempotency-Key", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const response = await client.post("/api/keys", { name: "production-api" });

  expect(response.status).toBe(400);
  expect((await json(response)).error.code).toBe("idempotency_key_required");
  expect(await keys(client)).toEqual([]);
});

test("replaying an issue returns the same key without the plaintext and issues no second key", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const first = await json(
    await client.post("/api/keys", { name: "ci" }, idempotencyKey("k1")),
  );

  const replay = await client.post(
    "/api/keys",
    { name: "ci" },
    idempotencyKey("k1"),
  );
  const conflict = await client.post(
    "/api/keys",
    { name: "other" },
    idempotencyKey("k1"),
  );

  expect(replay.status).toBe(201);
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  const replayText = await replay.text();
  expect(JSON.parse(replayText)).toEqual({ key: first.key });
  expect(replayText).not.toContain(first.secret);
  expect(conflict.status).toBe(409);
  expect(await keys(client)).toEqual([first.key]);
});

test("the list holds only the caller's keys and can be searched by name", async () => {
  const app = startTestApp();
  const owner = await app.loggedIn(EMPTY_EMAIL);
  const other = await app.loggedIn(DEMO_EMAIL);
  const othersKeys = await keys(other);
  await issue(owner, "production-api");
  await issue(owner, "Staging-Worker");

  expect((await keys(owner)).map((key: { name: string }) => key.name)).toEqual([
    "production-api",
    "Staging-Worker",
  ]);
  expect(
    (await keys(owner, "?search=staging")).map(
      (key: { name: string }) => key.name,
    ),
  ).toEqual(["Staging-Worker"]);
  expect(await keys(owner, "?search=nothing")).toEqual([]);
  expect(await keys(other)).toEqual(othersKeys);
});

test("the plaintext identifies the 开发者账户 and whether the key is usable", async () => {
  const app = startTestApp();
  const { key, secret } = await issue(await app.loggedIn(EMPTY_EMAIL));
  const { db } = app.database();

  expect(identifyPlatformKey(db, secret)).toMatchObject({
    status: "active",
    accountId: findAccountByEmail(db, EMPTY_EMAIL)!.id,
    key: { publicId: key.id, name: "production-api" },
  });
  for (const unknown of [
    "",
    "sk-ama-" + "x".repeat(43),
    secret.slice(0, -1),
    secret + "x",
  ]) {
    expect(identifyPlatformKey(db, unknown)).toEqual({ status: "invalid" });
  }
});

test("a disabled key identifies as disabled until it is enabled again, across restarts", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const { key, secret } = await issue(client);

  const disabled = await client.send("PATCH", `/api/keys/${key.id}`, {
    enabled: false,
  });
  app.restart();

  expect(disabled.status).toBe(200);
  expect((await json(disabled)).key).toEqual({ ...key, status: "disabled" });
  expect((await keys(client))[0].status).toBe("disabled");
  expect(identifyPlatformKey(app.database().db, secret).status).toBe(
    "disabled",
  );

  const enabled = await client.send("PATCH", `/api/keys/${key.id}`, {
    enabled: true,
  });
  expect((await json(enabled)).key.status).toBe("enabled");
  expect(identifyPlatformKey(app.database().db, secret).status).toBe("active");

  const malformed = await client.send("PATCH", `/api/keys/${key.id}`, {
    enabled: "yes",
  });
  expect(malformed.status).toBe(400);
});

test("a deleted key leaves the list, identifies as invalid, and cannot come back", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const { key, secret } = await issue(client);

  const deleted = await client.send("DELETE", `/api/keys/${key.id}`);
  app.restart();

  expect(deleted.status).toBe(204);
  expect(await keys(client)).toEqual([]);
  expect(identifyPlatformKey(app.database().db, secret)).toEqual({
    status: "invalid",
  });
  expect(
    (await client.send("PATCH", `/api/keys/${key.id}`, { enabled: true }))
      .status,
  ).toBe(404);
  expect((await client.send("DELETE", `/api/keys/${key.id}`)).status).toBe(404);
});

test("a caller cannot read, disable or delete another account's key", async () => {
  const app = startTestApp();
  const owner = await app.loggedIn(EMPTY_EMAIL);
  const other = await app.loggedIn(DEMO_EMAIL);
  const { key, secret } = await issue(owner);

  const patch = await other.send("PATCH", `/api/keys/${key.id}`, {
    enabled: false,
  });
  const remove = await other.send("DELETE", `/api/keys/${key.id}`);

  expect([patch.status, remove.status]).toEqual([404, 404]);
  expect(
    (await keys(other)).some((item: { id: string }) => item.id === key.id),
  ).toBe(false);
  expect(await keys(owner)).toEqual([key]);
  expect(identifyPlatformKey(app.database().db, secret).status).toBe("active");
});

test("key endpoints refuse callers without a session", async () => {
  const client = startTestApp().client();

  expect((await client.get("/api/keys")).status).toBe(401);
  expect(
    (await client.post("/api/keys", { name: "x" }, idempotencyKey())).status,
  ).toBe(401);
});

test("the plaintext is not written to the log, even when a request fails", async () => {
  const output: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(
      (...args) => void output.push(args.join(" ")),
    );
  }
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const { key, secret } = await issue(client);

  await client.send("PATCH", `/api/keys/${key.id}`, { enabled: "yes" });
  await client.send("DELETE", "/api/keys/key_0000000000000000");
  identifyPlatformKey(app.database().db, secret + "x");
  vi.restoreAllMocks();

  expect(output.join("\n")).not.toContain(secret);
});

test("the 有数据账户 fixture has an issued key whose plaintext is handed back once at load", async () => {
  const app = startTestApp({ fixtures: false });

  const loaded = loadFixtures(app.database(), {
    password: FIXTURE_PASSWORD,
    clock: app.clock,
  });
  const again = loadFixtures(app.database(), {
    password: FIXTURE_PASSWORD,
    clock: app.clock,
  });

  expect(loaded.platformKeySecret).toMatch(SECRET);
  expect(again.platformKeySecret).toBeUndefined();
  expect(
    identifyPlatformKey(app.database().db, loaded.platformKeySecret!).status,
  ).toBe("active");
  const demoKeys = await keys(await app.loggedIn(DEMO_EMAIL));
  expect(demoKeys).toMatchObject([
    { name: "production-api", status: "enabled" },
  ]);
  expect(JSON.stringify(demoKeys)).not.toContain(loaded.platformKeySecret);
  expect(await keys(await app.loggedIn(EMPTY_EMAIL))).toEqual([]);
});
