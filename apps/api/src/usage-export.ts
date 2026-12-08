import type { Clock } from "./app";
import { listCalls, toCallView } from "./calls";
import type { Executor } from "./db";

const RANGE_MS = 30 * 24 * 60 * 60 * 1000;

const COLUMNS = [
  "时间",
  "模型",
  "调用标识",
  "密钥名称",
  "输入 Token",
  "输出 Token",
  "折扣",
  "费用（元）",
  "状态",
] as const;

/** A cell that starts like a formula is quoted so a spreadsheet does not execute it. */
export function csvCell(value: string): string {
  const formulaPrefix = /^[\t\r\n]|^[\s\uFEFF]*[=+\-@＝＋－＠]/u;
  const safe = formulaPrefix.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function yuanFourDecimals(amountE4: number): string {
  const sign = amountE4 < 0 ? "-" : "";
  const abs = Math.abs(amountE4);
  return `${sign}${Math.trunc(abs / 10000)}.${String(abs % 10000).padStart(4, "0")}`;
}

export function shanghaiDay(time: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(time);
}

/** Succeeded calls inside 30 days: the same rows 用量与账单 shows. */
export function exportableCalls(db: Executor, clock: Clock, accountId: number) {
  const now = clock.now().getTime();
  return listCalls(db, accountId)
    .map(toCallView)
    .filter(
      (call) =>
        call.status === "succeeded" &&
        now - Date.parse(call.startedAt) <= RANGE_MS,
    );
}

export function usageCsv(rows: ReturnType<typeof exportableCalls>): string {
  const lines = [
    COLUMNS.join(","),
    ...rows.map((call) =>
      [
        call.startedAt,
        call.model.displayName,
        call.model.id,
        call.key.name,
        String(call.inputTokens),
        String(call.outputTokens),
        call.discount ?? "无",
        yuanFourDecimals(call.charge.amountE4),
        "成功",
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
