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
import { useToast } from "../ui/Toast";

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

// Placeholders only. Our legal entity and bank account are undecided; no real account is ever shown.
const REMITTANCE_FIELDS = [
  ["户名", "我方法人名称（待定）"],
  ["开户行", "我方开户行（待定）"],
  ["账号", "我方账号（待定）"],
] as const;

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
  const toast = useToast();
  const [wallet, setWallet] = useState<WalletView | undefined>();
  const [orders, setOrders] = useState<TopupOrder[] | undefined>();
  const [amount, setAmount] = useState(DEFAULT_AMOUNT);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<TopupOrder | undefined>();
  const [succeeded, setSucceeded] = useState<TopupOrder | undefined>();
  // One key per intended write, kept across retries so a repeat cannot take effect twice.
  const createKey = useRef(newIdempotencyKey());
  const confirmKey = useRef(newIdempotencyKey());
  const closeKey = useRef(newIdempotencyKey());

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

  /** Opens the payment dialog for an order: a new one, or a 待支付 one being continued. */
  const openPayment = (order: TopupOrder) => {
    confirmKey.current = newIdempotencyKey();
    closeKey.current = newIdempotencyKey();
    setPaying(order);
  };

  const write = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await run();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const createOrder = () =>
    write(async () => {
      if (problem) return;
      const { order } = await api<{ order: TopupOrder }>("/api/topup-orders", {
        body: { amount },
        headers: { "Idempotency-Key": createKey.current },
      });
      createKey.current = newIdempotencyKey();
      openPayment(order);
    });

  const confirmPayment = () =>
    write(async () => {
      if (!paying) return;
      const { order } = await api<{ order: TopupOrder }>(
        `/api/topup-orders/${paying.orderNo}/confirm`,
        {
          method: "POST",
          headers: { "Idempotency-Key": confirmKey.current },
        },
      );
      setPaying(undefined);
      setSucceeded(order);
    });

  const closeOrder = () =>
    write(async () => {
      if (!paying) return;
      await api(`/api/topup-orders/${paying.orderNo}/close`, {
        method: "POST",
        headers: { "Idempotency-Key": closeKey.current },
      });
      setPaying(undefined);
      toast("订单已关闭");
    });

  const copy = async (field: string, value: string) => {
    await navigator.clipboard.writeText(value);
    toast(`${field}已复制`);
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
        <section className="content-section padded" aria-label="模拟充值">
          <h2 className="section-title">
            模拟充值 <span className="badge">练习环境</span>
          </h2>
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
          <p className="page-description">
            模拟充值不连接任何支付通道，也不收取真实资金；确认后金额会真实写入账本并计入余额。
          </p>
        </section>

        <div className="stack-cards">
          <section className="content-section padded" aria-label="微信支付">
            <h2 className="section-title">
              微信支付 <span className="badge">未接通（练习环境）</span>
            </h2>
            <p className="notice">
              练习环境没有接通真实的微信支付商户，无法扫码付款。请使用模拟充值。
            </p>
            <button className="button" disabled>
              微信支付充值
            </button>
          </section>
          <section className="content-section padded" aria-label="对公汇款">
            <h2 className="section-title">
              对公汇款 <span className="badge">线下核实</span>
            </h2>
            <dl className="facts">
              {REMITTANCE_FIELDS.map(([field, value]) => (
                <div className="fact" key={field}>
                  <dt>{field}</dt>
                  <dd>
                    {value}
                    <button
                      className="link-button"
                      aria-label={`复制${field}`}
                      onClick={() => copy(field, value)}
                    >
                      复制
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="notice warning">
              练习环境没有开通对公入账：以上均为占位，汇款不会入账，请不要汇款。请勿向个人账户转账。
            </p>
          </section>
        </div>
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
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.orderNo}>
                  <td>{order.orderNo}</td>
                  <td>{yuan(order.amount.display)}</td>
                  <td>
                    <span
                      className="badge"
                      data-testid="order-status"
                      data-status={order.status}
                    >
                      {TOPUP_STATUS_LABEL[order.status]}
                    </span>
                  </td>
                  <td>{new Date(order.createdAt).toLocaleString("zh-CN")}</td>
                  <td>
                    {order.status === "pending" && (
                      <button
                        className="link-button"
                        onClick={() => openPayment(order)}
                      >
                        继续支付
                      </button>
                    )}
                  </td>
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
          <p className="page-description">
            关闭这个窗口不会取消订单，之后可以在充值历史里「继续支付」。「关闭订单」会让订单不可再支付。
          </p>
          <div className="modal-actions">
            <button className="button" disabled={busy} onClick={closeOrder}>
              关闭订单
            </button>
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
