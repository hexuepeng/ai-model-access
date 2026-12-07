import { expect, test } from "vitest";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  startTestApp,
} from "./helpers";

const company = {
  kind: "company",
  title: "练习科技有限公司",
  taxId: "91310000PRACTICE",
  addressPhone: "练习路 1 号",
  bankAccount: "练习银行 000",
  email: "billing@practice.example",
  isDefault: true,
};

const personal = {
  kind: "personal",
  title: "练习开发者",
  email: "demo@practice.example",
  isDefault: true,
};

test("a header is saved for its owner, and exactly one default survives", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const seeded = (await json(await demo.get("/api/invoice-headers"))).headers;
  expect(seeded).toEqual([
    expect.objectContaining({
      title: "练习/测试 · 个人样例",
      isDefault: true,
      kind: "personal",
    }),
  ]);

  const created = await demo.post(
    "/api/invoice-headers",
    company,
    idempotencyKey("header-1"),
  );
  expect(created.status).toBe(201);
  const first = (await json(created)).header;
  expect(first).toMatchObject({
    ...company,
    kindLabel: "企业",
    isDefault: true,
  });

  const replay = await demo.post(
    "/api/invoice-headers",
    company,
    idempotencyKey("header-1"),
  );
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  expect(
    (await json(await demo.get("/api/invoice-headers"))).headers,
  ).toHaveLength(seeded.length + 1);

  const missingTax = await demo.post(
    "/api/invoice-headers",
    { ...company, taxId: "  ", title: "另一家" },
    idempotencyKey(),
  );
  expect(missingTax.status).toBe(400);
  expect((await json(missingTax)).error.message).toBe("请填写税号");

  const badEmail = await demo.post(
    "/api/invoice-headers",
    { ...personal, email: "not-an-email" },
    idempotencyKey(),
  );
  expect((await json(badEmail)).error.message).toBe("请填写有效的邮箱地址");

  const second = await json(
    await demo.post(
      "/api/invoice-headers",
      personal,
      idempotencyKey("header-2"),
    ),
  );
  const headers = (await json(await demo.get("/api/invoice-headers"))).headers;
  expect(headers).toHaveLength(seeded.length + 2);
  expect(
    headers.filter((header: { isDefault: boolean }) => header.isDefault),
  ).toEqual([
    expect.objectContaining({ id: second.header.id, kind: "personal" }),
  ]);

  const edited = await json(
    await demo.send("PATCH", `/api/invoice-headers/${first.id}`, {
      ...company,
      title: "练习科技（已更名）",
      isDefault: true,
    }),
  );
  expect(edited.header).toMatchObject({
    title: "练习科技（已更名）",
    isDefault: true,
  });
  const afterEdit = (await json(await demo.get("/api/invoice-headers")))
    .headers;
  expect(
    afterEdit.filter((header: { isDefault: boolean }) => header.isDefault),
  ).toHaveLength(1);

  expect((await empty.get("/api/invoice-headers")).status).toBe(200);
  expect((await json(await empty.get("/api/invoice-headers"))).headers).toEqual(
    [],
  );
  expect(
    (await empty.send("PATCH", `/api/invoice-headers/${first.id}`, company))
      .status,
  ).toBe(404);
  expect(
    (await empty.send("DELETE", `/api/invoice-headers/${first.id}`)).status,
  ).toBe(404);
  expect(
    (await json(await demo.get("/api/invoice-headers"))).headers,
  ).toHaveLength(seeded.length + 2);

  expect(
    (await demo.send("DELETE", `/api/invoice-headers/${first.id}`)).status,
  ).toBe(204);
  const left = (await json(await demo.get("/api/invoice-headers"))).headers;
  expect(left.map((header: { id: number }) => header.id).sort()).toEqual(
    [seeded[0].id, second.header.id].sort(),
  );
});
