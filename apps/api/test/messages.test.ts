import { expect, test } from "vitest";
import { FIXTURE_MESSAGES } from "../src/messages";
import { DEMO_EMAIL, EMPTY_EMAIL, json, startTestApp } from "./helpers";

test("an account with no messages has an empty list and no unread count", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  expect(await json(await client.get("/api/messages"))).toEqual({
    messages: [],
    unread: 0,
  });
  expect((await json(await client.post("/api/messages/read-all"))).unread).toBe(
    0,
  );
});

test("the fixture gives the funded account one unread message plus read and other categories, and only that account", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const { messages, unread } = await json(await demo.get("/api/messages"));
  expect(unread).toBe(4);
  expect(
    messages.map(
      (message: { title: string; read: boolean; category: string }) => [
        message.title,
        message.read,
        message.category,
      ],
    ),
  ).toEqual([
    ["模拟充值已到账", false, "account_funds"],
    ["练习环境说明", true, "announcement"],
    ["新的登录", false, "security"],
    ["练习/测试：沙箱汇款已入账", false, "account_funds"],
    ["练习/测试：沙箱支付已入账", false, "account_funds"],
  ]);
  expect(messages[0].body).toBeUndefined();

  const funds = await json(
    await demo.get("/api/messages?category=account_funds"),
  );
  expect(
    funds.messages.map((message: { title: string }) => message.title),
  ).toEqual([
    "模拟充值已到账",
    "练习/测试：沙箱汇款已入账",
    "练习/测试：沙箱支付已入账",
  ]);
  expect(funds.unread).toBe(4);

  const opened = await json(
    await demo.post(`/api/messages/${messages[0].id}/open`),
  );
  expect(opened).toMatchObject({
    title: "模拟充值已到账",
    body: FIXTURE_MESSAGES[0].body,
    read: true,
  });
  expect((await json(await demo.get("/api/messages"))).unread).toBe(3);
  const again = await json(
    await demo.post(`/api/messages/${messages[0].id}/open`),
  );
  expect(again.read).toBe(true);
  expect((await json(await demo.get("/api/messages"))).unread).toBe(3);

  const hidden = await empty.post(`/api/messages/${messages[0].id}/open`);
  expect(hidden.status).toBe(404);
  expect((await json(await empty.get("/api/messages"))).messages).toEqual([]);
  expect((await json(await demo.get("/api/messages"))).unread).toBe(3);

  expect((await json(await demo.post("/api/messages/read-all"))).unread).toBe(
    0,
  );
  expect(
    (await json(await demo.get("/api/messages"))).messages.every(
      (message: { read: boolean }) => message.read,
    ),
  ).toBe(true);
});
