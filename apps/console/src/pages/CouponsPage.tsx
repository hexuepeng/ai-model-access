import { useEffect, useState } from "react";
import { ApiError, api, newIdempotencyKey } from "../api";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";

const RULES = [
  "每个兑换码仅可兑换一次，不可转让或撤销；",
  "须在管理端设置的截止时间前激活；",
  "连续失败 3 次锁定 3 小时；24 小时内锁定 3 次则封禁 30 天；",
  "默认用户无折扣，兑换成功后自动生效；",
  "VIP 券可包含多个模型的不同折扣。",
];

interface Redemption {
  code: string;
  name: string;
  summary: string;
  redeemedAt: string;
}

export function CouponsPage() {
  const [code, setCode] = useState("");
  const [redemptions, setRedemptions] = useState<Redemption[] | undefined>();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<Redemption | undefined>();
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<{ redemptions: Redemption[] }>("/api/coupons").then((result) =>
      setRedemptions(result.redemptions),
    );

  useEffect(() => {
    void load();
  }, []);

  const redeem = async () => {
    if (busy || !code.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ redemption: Redemption }>(
        "/api/coupons/redeem",
        {
          body: { code },
          headers: { "Idempotency-Key": newIdempotencyKey() },
        },
      );
      setSuccess(result.redemption);
      setCode("");
      await load();
    } catch (problem) {
      setError(
        problem instanceof ApiError ? problem.message : "兑换失败，请稍后重试",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Coupons"
        title="优惠券"
        description="兑换优惠券，结算时自动采用当前有效的最优折扣。"
      />
      <div className="coupon-layout">
        <section className="content-section padded">
          <h2 className="section-title">兑换优惠券</h2>
          <div className="coupon-redeem">
            <input
              className="search"
              placeholder="PRAC-2026-DEMO90"
              aria-label="兑换码"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <button
              className="button primary"
              disabled={busy || !code.trim()}
              onClick={redeem}
            >
              立即兑换
            </button>
          </div>
          {error && (
            <p className="notice warning" role="alert">
              {error}
            </p>
          )}
        </section>
        <section className="content-section padded">
          <h2 className="section-title">使用规则</h2>
          <ol className="coupon-rules" aria-label="使用规则">
            {RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ol>
        </section>
      </div>
      <section className="content-section padded">
        <h2 className="section-title">兑换记录</h2>
        <p className="page-description">
          折扣不叠加，结算时自动采用当前有效的最优折扣
        </p>
        {redemptions?.length === 0 && <EmptyState title="兑换记录 0" />}
        {redemptions && redemptions.length > 0 && (
          <ul className="key-list" aria-label="兑换记录">
            {redemptions.map((item) => (
              <li className="key-row" key={item.code}>
                <span className="key-name">{item.name}</span>
                <span>{item.code}</span>
                <span>{item.summary}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {success && (
        <Modal title="兑换成功" onClose={() => setSuccess(undefined)}>
          <p>
            {success.name} 已生效：{success.summary}。
          </p>
          <div className="modal-actions">
            <button
              className="button primary"
              onClick={() => setSuccess(undefined)}
            >
              完成
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
