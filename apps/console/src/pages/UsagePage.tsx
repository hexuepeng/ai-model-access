import { formatYuan } from "@ama/money";
import { useEffect, useState } from "react";
import { api, type CallView, type LedgerEntryView } from "../api";
import { EmptyState, PageHeader } from "../ui/Page";

type Metric = "fee" | "token" | "count";

const METRICS: { id: Metric; label: string }[] = [
  { id: "fee", label: "费用" },
  { id: "token", label: "Token" },
  { id: "count", label: "调用次数" },
];

const RANGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Settled calls inside the stated window. Pending and failed calls are not spend. */
export function callsInView(calls: CallView[], now = Date.now()): CallView[] {
  return calls.filter(
    (call) =>
      call.status === "succeeded" &&
      now - Date.parse(call.startedAt) <= RANGE_MS,
  );
}

async function downloadCsv() {
  const response = await fetch("/api/calls/export", {
    credentials: "same-origin",
  });
  if (!response.ok) return;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.now());
  link.href = url;
  link.download = `用量明细-${day}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

export function UsagePage() {
  const [calls, setCalls] = useState<CallView[] | undefined>();
  const [settledE4, setSettledE4] = useState<number | undefined>();
  const [metric, setMetric] = useState<Metric>("fee");

  useEffect(() => {
    Promise.all([
      api<{ calls: CallView[] }>("/api/calls"),
      api<{ entries: LedgerEntryView[] }>("/api/ledger/entries"),
    ]).then(([callsResult, ledger]) => {
      setCalls(callsResult.calls);
      setSettledE4(
        ledger.entries
          .filter((entry) => entry.action === "settle")
          .reduce((sum, entry) => sum + entry.amount.amountE4, 0),
      );
    });
  }, []);

  const shown = callsInView(calls ?? []);
  const spendE4 = shown.reduce((sum, call) => sum + call.charge.amountE4, 0);
  const inputTokens = shown.reduce((sum, call) => sum + call.inputTokens, 0);
  const outputTokens = shown.reduce((sum, call) => sum + call.outputTokens, 0);
  const byDay = new Map<
    string,
    { fee: number; token: number; count: number }
  >();
  for (const call of shown) {
    const day = dayOf(call.startedAt);
    const bucket = byDay.get(day) ?? { fee: 0, token: 0, count: 0 };
    bucket.fee += call.charge.amountE4;
    bucket.token += call.inputTokens + call.outputTokens;
    bucket.count += 1;
    byDay.set(day, bucket);
  }
  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  const max = Math.max(1, ...days.map(([, bucket]) => bucket[metric]));

  return (
    <>
      <PageHeader
        eyebrow="Usage"
        title="用量与账单"
        description="近 30 天的已结算调用。预占中和失败的调用不计入费用。"
        actions={
          <div className="modal-actions">
            <span className="badge">真实结算数据</span>
            <button
              className="button"
              disabled={!calls || shown.length === 0}
              onClick={() => void downloadCsv()}
            >
              导出明细
            </button>
          </div>
        }
      />
      <section className="kpi-row usage-kpis">
        <div className="kpi" data-testid="spend-kpi">
          <span>当前明细消费</span>
          <strong>¥ {formatYuan(spendE4)}</strong>
        </div>
        <div className="kpi">
          <span>总 Token（输入 · 输出）</span>
          <strong>
            {inputTokens.toLocaleString("zh-CN")} ·{" "}
            {outputTokens.toLocaleString("zh-CN")}
          </strong>
        </div>
        <div className="kpi">
          <span>调用次数</span>
          <strong>{shown.length}</strong>
        </div>
        <div className="kpi">
          <span>计费状态</span>
          <strong>严格 / 先预占、后结算</strong>
        </div>
      </section>
      {settledE4 !== undefined && spendE4 !== settledE4 && (
        <p className="notice warning" data-testid="ledger-mismatch">
          明细合计与账本结算不一致
        </p>
      )}

      <div className="segmented" role="tablist" aria-label="用量口径">
        {METRICS.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={metric === item.id}
            onClick={() => setMetric(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <section className="content-section padded">
        <h2 className="section-title">调用费用明细</h2>
        {calls && shown.length === 0 && (
          <p className="page-description">近 30 天没有已结算的调用，无法导出</p>
        )}
        {shown.length === 0 && <EmptyState title="暂无数据" />}
        {shown.length > 0 && (
          <>
            <div
              className="usage-chart"
              data-testid="usage-chart"
              data-metric={metric}
            >
              {days.map(([day, bucket]) => (
                <div
                  className="usage-bar"
                  data-testid="bar"
                  key={day}
                  title={day}
                >
                  <span
                    style={{
                      height: `${Math.max(4, (bucket[metric] / max) * 100)}%`,
                    }}
                  />
                  <small>{day.slice(5)}</small>
                </div>
              ))}
            </div>
            <table className="table" aria-label="调用明细">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>模型</th>
                  <th>密钥</th>
                  <th>输入 Token</th>
                  <th>输出 Token</th>
                  <th>折扣</th>
                  <th>费用</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((call) => (
                  <tr key={call.id}>
                    <td>{new Date(call.startedAt).toLocaleString("zh-CN")}</td>
                    <td>{call.model.displayName}</td>
                    <td>{call.key.name}</td>
                    <td>{call.inputTokens.toLocaleString("zh-CN")}</td>
                    <td>{call.outputTokens.toLocaleString("zh-CN")}</td>
                    <td>{call.discount ?? "无"}</td>
                    <td>¥ {call.charge.display}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={6}>合计（精确值求和后舍入）</th>
                  <td data-testid="usage-total">¥ {formatYuan(spendE4)}</td>
                </tr>
              </tfoot>
            </table>
          </>
        )}
      </section>
    </>
  );
}
