import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { upstreamEnvNames } from "@ama/catalog";
import { GATEWAY_ENV_VARS } from "@ama/gateway";
import { ENV_VARS, REPO_ROOT } from "../src/config";
import { openDatabase } from "../src/db";
import { loadFixtures, resetFixtures } from "../src/fixtures";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  FIXTURE_PASSWORD,
  json,
  practiceCatalog,
  startTestApp,
} from "./helpers";

test("loading creates the 有数据账户 and the 空态账户, both able to log in", async () => {
  const app = startTestApp({ fixtures: false });

  const result = loadFixtures(app.database(), {
    password: FIXTURE_PASSWORD,
    clock: app.clock,
  });

  expect(result.created).toBe(true);
  expect(
    result.accounts.map(({ role, email, displayName }) => ({
      role,
      email,
      displayName,
    })),
  ).toEqual([
    { role: "有数据账户", email: DEMO_EMAIL, displayName: "练习开发者" },
    { role: "空态账户", email: EMPTY_EMAIL, displayName: "空态开发者" },
    {
      role: "运营管理员",
      email: "admin@practice.example",
      displayName: "练习管理员",
    },
  ]);
  for (const email of [DEMO_EMAIL, EMPTY_EMAIL]) {
    const login = await app.client().login(email);
    expect(login.status).toBe(200);
    expect((await json(login)).account.status).toBe("active");
  }
});

test("loading again changes nothing", async () => {
  const app = startTestApp({ fixtures: false });
  const first = loadFixtures(app.database(), { password: FIXTURE_PASSWORD });

  const second = loadFixtures(app.database(), {
    password: "a-different-password",
  });

  expect(second.created).toBe(false);
  expect(second.generatedPassword).toBeUndefined();
  expect(second.accounts).toEqual(first.accounts);
  expect((await app.client().login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(
    200,
  );
  expect(
    (await app.client().login(DEMO_EMAIL, "a-different-password")).status,
  ).toBe(401);
});

test("without a configured password one is generated and handed back once", async () => {
  const app = startTestApp({ fixtures: false });

  const first = loadFixtures(app.database());
  const again = loadFixtures(app.database());

  expect(first.generatedPassword).toMatch(/^[\w-]{20,}$/);
  expect(again.generatedPassword).toBeUndefined();
  expect(
    (await app.client().login(DEMO_EMAIL, first.generatedPassword)).status,
  ).toBe(200);
});

test("resetting restores the just-loaded state, with the password given to the reset", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);

  const result = resetFixtures(app.database(), {
    password: "after-reset-password",
  });

  expect(result.created).toBe(true);
  expect((await client.get("/api/account")).status).toBe(401);
  expect((await app.client().login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(
    401,
  );
  expect(
    (await app.client().login(DEMO_EMAIL, "after-reset-password")).status,
  ).toBe(200);
  expect(
    (await app.client().login(EMPTY_EMAIL, "after-reset-password")).status,
  ).toBe(200);
});

test("a reset from another process is seen by the running app", async () => {
  const app = startTestApp();
  const otherProcess = openDatabase(app.databasePath);

  resetFixtures(otherProcess, { password: "after-reset-password" });
  otherProcess.close();

  expect(
    (await app.client().login(DEMO_EMAIL, "after-reset-password")).status,
  ).toBe(200);
});

test(".env.example lists exactly the environment variables the app reads", () => {
  const example = readFileSync(resolve(REPO_ROOT, ".env.example"), "utf8");
  const listed = [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(
    (match) => match[1],
  );

  const upstream = practiceCatalog().models.flatMap((model) =>
    Object.values(upstreamEnvNames(model)),
  );
  expect(listed.sort()).toEqual(
    [...ENV_VARS, ...GATEWAY_ENV_VARS, ...upstream].sort(),
  );
});
