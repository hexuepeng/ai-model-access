import { MoneyError, parseYuan } from "@ama/money";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  newIdempotencyKey,
  type TopupOrder,
  type TopupStatus,
  type WalletView,
} from "../api";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";

const QUICK_AMOUNTS = ["100", "500", "1000", "5000"];
const DEFAULT_AMOUNT = "1000";
const MAX_AMOUNT_E4 = parseYuan("1000000");

export const TOPUP_STATUS_LABEL: Record<TopupStatus, string> = {
  pending: "待支付",
  succeeded: "成功",
  closed: "已关闭",
  failed: "失败",
  refunded: "已退款",
};

/** Why an entered amount cannot be topped up, or nothing when it can. */
function amountProblem(input: string): string | undefined {
  if (!input.trim()) return "请输入充值金额";
  if (!/^\d+(\.\d{1,2})?$/.test(input)) return "金额必须大于 0，且最多两位小数";
  const amountE4 = parseYuan(input);
  if (amountE4 <= 0) return "金额必须大于 0，且最多两位小数";
  if (amountE4 > MAX_AMOUNT_E4) return "单笔充值金额不能超过 1,000,000 元";
  return undefined;
}

function sameAmount(a: string, b: string): boolean {
  try {
    return parseYuan(a) === parseYuan(b);
  } catch (error) {
    if (error instanceof MoneyError) return false;
    throw error;
  }
}

const yuan = (display: string) => `¥ ${display}`;

export function TopupPage() {
  const [wallet, setWallet] = useState<WalletView | undefined>();
  const [orders, setOrders] = useState<TopupOrder[] | undefined>();
  const [amount, setAmount] = useState(DEFAULT_AMOUNT);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<TopupOrder | undefined>();
  const [succeeded, setSucceeded] = useState<TopupOrder | undefined>();
  // One key per intended write, kept across retries so a repeat cannot take effect twice.
  const createKey = useRef(newIdempotencyKey());
  const confirmKey = useRef(newIdempotencyKey());

  const refresh = useCallback(async () => {
    const [nextWallet, { orders: nextOrders }] = await Promise.all([
      api<WalletView>("/api/wallet"),
      api<{ orders: TopupOrder[] }>("/api/topup-orders"),
    ]);
    setWallet(nextWallet);
    setOrders([...nextOrders].reverse());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const problem = amountProblem(amount);

  const createOrder = async () => {
    if (busy || problem) return;
    setBusy(true);
    try {
      const { order } = await api<{ order: TopupOrder }>("/api/topup-orders", {
        body: { amount },
        headers: { "Idempotency-Key": createKey.current },
      });
      createKey.current = newIdempotencyKey();
      confirmKey.current = newIdempotencyKey();
      setPaying(order);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const confirmPayment = async () => {
    if (busy || !paying) return;
    setBusy(true);
    try {
      const { order } = await api<{ order: TopupOrder }>(
        `/api/topup-orders/${paying.orderNo}/confirm`,
        {
          method: "POST",
          headers: { "Idempotency-Key": confirmKey.current },
        },
      );
      setPaying(undefined);
      setSucceeded(order);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const kpis: [string, string][] = wallet
    ? [
        ["余额", wallet.balance.display],
        ["预占", wallet.hold.display],
        ["可用", wallet.available.display],
      ]
    : [];

  return (
    <>
      <PageHeader
        eyebrow="Top-up"
        title="充值"
        description="为钱包充值。练习环境使用模拟充值，不收取真实资金。"
      />

      <section className="content-section padded balance-hero">
        <div className="kpi-row">
          {kpis.map(([label, display]) => (
            <div className="kpi" data-testid="wallet-kpi" key={label}>
              <span>{label}</span>
              <strong>{yuan(display)}</strong>
            </div>
          ))}
        </div>
        <p className="page-description">
          余额、预占和资金流水由平台实时计算。可用 = 余额 − 预占。
        </p>
      </section>

      <div className="funding-grid">
        <section className="content-section padded">
          <h2 className="section-title">模拟充值</h2>
          <div className="amount-grid" role="group" aria-label="充值金额">
            {QUICK_AMOUNTS.map((quick) => (
              <button
                key={quick}
                aria-pressed={sameAmount(quick, amount)}
                onClick={() => setAmount(quick)}
              >
                ¥{quick}
              </button>
            ))}
          </div>
          <label className="field">
            其他金额
            <input
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value.trim())}
            />
          </label>
          {problem && (
            <p className="notice warning" role="alert">
              {problem}
            </p>
          )}
          <button
            className="button primary"
            disabled={busy || Boolean(problem)}
            onClick={createOrder}
          >
            模拟充值
          </button>
        </section>
        <section className="content-section padded">
          <h2 className="section-title">充值说明</h2>
          <p className="notice">
            这是练习环境：充值是模拟充值，不收取真实资金，也不连接任何支付通道。确认模拟支付后，金额会真实写入账本并计入余额。
          </p>
        </section>
      </div>

      <section className="content-section">
        <h2 className="section-title inset">充值历史</h2>
        {orders?.length === 0 && <EmptyState title="暂无充值记录" />}
        {orders && orders.length > 0 && (
          <table className="table" aria-label="充值历史">
            <thead>
              <tr>
                <th>充值单号</th>
                <th>金额</th>
                <th>状态</th>
                <th>创建时间</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.orderNo}>
                  <td>{order.orderNo}</td>
                  <td>{yuan(order.amount.display)}</td>
                  <td>
                    <span className="badge" data-status={order.status}>
                      {TOPUP_STATUS_LABEL[order.status]}
                    </span>
                  </td>
                  <td>{new Date(order.createdAt).toLocaleString("zh-CN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {paying && (
        <Modal
          title="模拟支付"
          closeButton
          onClose={() => setPaying(undefined)}
        >
          <p className="notice warning">
            练习环境 · 模拟支付，不会产生真实扣款
          </p>
          <dl className="facts">
            <dt>充值单号</dt>
            <dd data-testid="order-no">{paying.orderNo}</dd>
            <dt>金额</dt>
            <dd>{yuan(paying.amount.display)}</dd>
          </dl>
          <div className="modal-actions">
            <button
              className="button primary"
              disabled={busy}
              onClick={confirmPayment}
            >
              确认模拟支付
            </button>
          </div>
        </Modal>
      )}
      {succeeded && (
        <Modal title="模拟充值成功" onClose={() => setSucceeded(undefined)}>
          <p>
            这是练习环境的模拟充值，没有发生真实扣款。
            {yuan(succeeded.amount.display)} 已写入账本并计入余额。
          </p>
          <div className="modal-actions">
            <button
              className="button primary"
              onClick={() => setSucceeded(undefined)}
            >
              完成
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
