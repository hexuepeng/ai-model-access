import { formatYuan } from "@ama/money";
import { useEffect, useState } from "react";
import {
  api,
  type Account,
  type CallView,
  type ModelView,
  type PlatformKey,
  type PlatformStatus,
  type WalletView,
} from "../api";
import { CreateKeyDialog } from "./CreateKeyDialog";
import { PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";
import type { PageId } from "../shell/nav";

const STATUS_COPY: Record<PlatformStatus["status"], string> = {
  operational: "正常",
  degraded: "部分异常",
  down: "异常",
};

export function shanghaiDay(time: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(time);
}

/** Settled spend and today's call count, using 北京时间 for 本月 and 今日. */
export function overviewFigures(calls: CallView[], now = Date.now()) {
  const today = shanghaiDay(now);
  const month = today.slice(0, 7);
  let monthE4 = 0;
  let totalE4 = 0;
  let todayCount = 0;
  const byDay = new Map<string, number>();
  for (const call of calls) {
    const day = shanghaiDay(Date.parse(call.startedAt));
    if (day === today) todayCount += 1;
    if (call.status !== "succeeded") continue;
    totalE4 += call.charge.amountE4;
    if (day.slice(0, 7) === month) monthE4 += call.charge.amountE4;
    if (now - Date.parse(call.startedAt) <= 30 * 24 * 60 * 60 * 1000) {
      byDay.set(day, (byDay.get(day) ?? 0) + call.charge.amountE4);
    }
  }
  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  return { monthE4, totalE4, todayCount, days };
}

export function sampleCall(origin: string, modelId: string): string {
  return `curl ${origin}/v1/chat/completions \\
  -H "Authorization: Bearer <你的 API 密钥>" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","messages":[{"role":"user","content":"你好"}]}'`;
}

export function OverviewPage(props: {
  account: Account;
  onOpen(page: PageId): void;
}) {
  const toast = useToast();
  const [wallet, setWallet] = useState<WalletView | undefined>();
  const [calls, setCalls] = useState<CallView[] | undefined>();
  const [keyCount, setKeyCount] = useState<number | undefined>();
  const [modelId, setModelId] = useState("ama-chat-standard");
  const [status, setStatus] = useState<PlatformStatus | null | undefined>();
  const [creating, setCreating] = useState(false);

  const loadKeys = () =>
    api<{ keys: PlatformKey[] }>("/api/keys").then((result) =>
      setKeyCount(result.keys.length),
    );

  useEffect(() => {
    void api<WalletView>("/api/wallet").then(setWallet);
    void api<{ calls: CallView[] }>("/api/calls").then((result) =>
      setCalls(result.calls),
    );
    void loadKeys();
    void api<{ models: ModelView[] }>("/api/models").then((result) => {
      const chat = result.models.find((model) => model.type === "chat");
      if (chat) setModelId(chat.id);
    });
    void api<PlatformStatus>("/api/status").then(setStatus, () =>
      setStatus(null),
    );
  }, []);

  const figures = overviewFigures(calls ?? []);
  const sample = sampleCall(window.location.origin, modelId);
  const max = Math.max(1, ...figures.days.map(([, amount]) => amount));

  return (
    <>
      <PageHeader title={`欢迎回来，${props.account.displayName}`} />
      <p className="currency-static">人民币 (CNY)</p>
      <section className="kpi-row">
        <div className="kpi" data-testid="balance-kpi">
          <span>账户余额</span>
          <strong>¥ {wallet?.balance.display ?? "0.00"}</strong>
          <small>可用 ¥ {wallet?.available.display ?? "0.00"}</small>
          <small>余额、预占和资金流水由平台实时计算</small>
        </div>
        <div className="kpi" data-testid="spend-kpi">
          <span>本月消费</span>
          <strong>¥ {formatYuan(figures.monthE4)}</strong>
          <small>累计消费 ¥ {formatYuan(figures.totalE4)}</small>
        </div>
        <div className="kpi" data-testid="key-count">
          <span>API 密钥</span>
          <strong>{keyCount ?? 0}</strong>
        </div>
        <div className="kpi" data-testid="today-calls">
          <span>今日调用</span>
          <strong>{figures.todayCount}</strong>
        </div>
      </section>
      <div className="overview-grid">
        <section className="content-section padded">
          <h2 className="section-title">近 30 天消费</h2>
          {figures.days.length === 0 ? (
            <p className="page-description">暂无数据</p>
          ) : (
            <div className="usage-chart" data-testid="overview-chart">
              {figures.days.map(([day, amount]) => (
                <div className="usage-bar" key={day}>
                  <span
                    style={{ height: `${Math.max(8, (amount / max) * 100)}%` }}
                  />
                  <small>{day.slice(5)}</small>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="content-section padded">
          <h2 className="section-title">快速接入 API</h2>
          <div className="modal-actions">
            <button
              className="button primary"
              onClick={() => setCreating(true)}
            >
              创建 API 密钥
            </button>
            <a
              className="button"
              href="/docs#integration"
              target="_blank"
              rel="noopener"
            >
              查看接入文档
            </a>
            <button className="button" onClick={() => props.onOpen("models")}>
              更多示例
            </button>
          </div>
          <pre className="sample-code" data-testid="sample-code">
            {sample}
          </pre>
          <button
            className="button"
            onClick={async () => {
              await navigator.clipboard.writeText(sample);
              toast("示例代码已复制");
            }}
          >
            复制代码
          </button>
        </section>
      </div>
      <section className="content-section padded" data-testid="overview-status">
        <h2 className="section-title">运行状态</h2>
        <p>{status ? STATUS_COPY[status.status] : "暂无实时状态数据"}</p>
      </section>
      {creating && (
        <CreateKeyDialog
          onClose={() => setCreating(false)}
          onCreated={() => void loadKeys()}
        />
      )}
    </>
  );
}
