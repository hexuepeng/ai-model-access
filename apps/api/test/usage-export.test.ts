import { expect, test } from "vitest";
import { DEMO_EMAIL, EMPTY_EMAIL, json, startTestApp } from "./helpers";
import { csvCell, yuanFourDecimals } from "../src/usage-export";

test("cells that look like formulas are escaped, and yuan keeps four decimals", () => {
  expect(csvCell("=1+1")).toBe("'=1+1");
  expect(csvCell("+86")).toBe("'+86");
  expect(csvCell("-1")).toBe("'-1");
  expect(csvCell("@cmd")).toBe("'@cmd");
  expect(csvCell("  =1+1")).toBe("'  =1+1");
  expect(csvCell("\tplain")).toBe("'\tplain");
  expect(csvCell("＝1+1")).toBe("'＝1+1");
  expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  expect(yuanFourDecimals(165600)).toBe("16.5600");
  expect(yuanFourDecimals(1)).toBe("0.0001");
});

test("the export is this account's settled calls from the last 30 days, with a BOM and four-decimal fees", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const refused = await empty.get("/api/calls/export");
  expect(refused.status).toBe(409);
  expect((await json(refused)).error.message).toBe(
    "近 30 天没有已结算的调用，无法导出",
  );

  const response = await demo.get("/api/calls/export");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/csv");
  expect(response.headers.get("content-disposition")).toContain(
    "usage-2026-12-05.csv",
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const lines = text.slice(1).trim().split("\r\n");
  expect(lines[0]).toBe(
    "时间,模型,调用标识,密钥名称,输入 Token,输出 Token,折扣,费用（元）,状态",
  );

  const calls = (await json(await demo.get("/api/calls"))).calls.filter(
    (call: { status: string; startedAt: string }) =>
      call.status === "succeeded" &&
      Date.parse("2026-12-05T00:00:00.000Z") - Date.parse(call.startedAt) <=
        30 * 24 * 60 * 60 * 1000,
  );
  expect(lines.slice(1)).toHaveLength(calls.length);
  const total = calls.reduce(
    (sum: number, call: { charge: { amountE4: number } }) =>
      sum + call.charge.amountE4,
    0,
  );
  const exported = lines.slice(1).reduce((sum, line) => {
    const [whole, frac] = line.split(",")[7]!.split(".");
    return sum + Number(whole) * 10000 + Number(frac);
  }, 0);
  expect(exported).toBe(total);
  expect(lines[1]).toContain(yuanFourDecimals(calls[0].charge.amountE4));
  expect(text).not.toContain(EMPTY_EMAIL);
});
