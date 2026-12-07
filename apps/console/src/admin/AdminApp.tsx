import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ApiError, api, type Account } from "../api";
import { useSession } from "../session";
import { EmptyState, PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";

const PRODUCT_NAME = "FDE-AI大模型平台";

const NAV = [
  ["overview", "运营概览"],
  ["users", "用户管理"],
  ["models", "模型管理"],
  ["coupons", "优惠券管理"],
  ["billing", "账单与毛利"],
  ["invoices", "发票处理"],
  ["messages", "消息管理"],
  ["monitor", "平台监控"],
  ["access", "权限与审计"],
] as const;

type PageId = (typeof NAV)[number][0];

function problem(error: unknown): string {
  return error instanceof ApiError ? error.message : "请求失败，请稍后重试";
}

function write<T>(path: string, body?: unknown, method = "POST") {
  return api<T>(path, {
    method,
    body,
    headers: { "idempotency-key": crypto.randomUUID() },
  });
}

function useData<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    if (!path) return;
    setError("");
    api<T>(path).then(setData, (reason) => setError(problem(reason)));
  }, [path]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload };
}

function MoneyText({ value }: { value?: { display: string } | null }) {
  if (!value) return <>不限</>;
  return <>¥ {value.display}</>;
}

function LoginCard() {
  const { login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email, password);
    } catch (reason) {
      setError(problem(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="admin-login">
      <form className="admin-card" onSubmit={submit} aria-label="运营登录">
        <p className="eyebrow">Operations</p>
        <h1>运营登录</h1>
        <p className="page-description">
          {PRODUCT_NAME}管理后台。练习环境的管理员账号由夹具提供。
        </p>
        {error && <p className="notice">{error}</p>}
        <label className="field">
          邮箱
          <input
            type="email"
            value={email}
            autoComplete="username"
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="field">
          密码
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button className="button primary" type="submit" disabled={busy}>
          登录
        </button>
        <a href="/">返回开发者控制台</a>
      </form>
    </main>
  );
}

function Overview() {
  const view = useData<{
    developers: number;
    activeKeys: number;
    calls24h: number;
    settledCalls: number;
    settled: { display: string };
    estimatedCost: { display: string };
    margin: { display: string };
    costNote: string;
    gateway: { status: string; reachable: boolean };
    adapters: { id: string; label: string; mode: string; message: string }[];
  }>("/api/admin/overview");
  if (view.error) return <p className="notice">{view.error}</p>;
  if (!view.data) return null;
  const data = view.data;
  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="运营概览"
        description="数字来自账本、调用记录和当前网关状态。"
      />
      <div className="kpi-row">
        <article className="kpi" data-testid="admin-settled">
          <span>已结算消费</span>
          <strong>¥ {data.settled.display}</strong>
        </article>
        <article className="kpi" data-testid="admin-margin">
          <span>估算毛利</span>
          <strong>¥ {data.margin.display}</strong>
        </article>
        <article className="kpi">
          <span>开发者</span>
          <strong>{data.developers}</strong>
        </article>
        <article className="kpi">
          <span>启用中的密钥</span>
          <strong>{data.activeKeys}</strong>
        </article>
        <article className="kpi">
          <span>近 24 小时调用</span>
          <strong>{data.calls24h}</strong>
        </article>
        <article className="kpi">
          <span>已结算调用</span>
          <strong>{data.settledCalls}</strong>
        </article>
      </div>
      <p className="page-description">
        网关 {data.gateway.reachable ? "可达" : "不可达"}（{data.gateway.status}
        ）。
        {data.costNote}
      </p>
      <section className="content-section padded">
        <table className="table">
          <thead>
            <tr>
              <th>外部服务</th>
              <th>状态</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {data.adapters.map((item) => (
              <tr key={item.id}>
                <td>{item.label}</td>
                <td>{item.mode}</td>
                <td>{item.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Users() {
  const toast = useToast();
  const view = useData<{
    users: {
      uid: string;
      email: string;
      displayName: string;
      role: string;
      governanceStatus: "active" | "suspended";
      monthlyQuota: { display: string } | null;
      rpmLimit: number | null;
      routeTier: string;
    }[];
  }>("/api/admin/users");
  const keys = useData<{
    keys: {
      id: string;
      name: string;
      mask: string;
      status: string;
      accountEmail: string;
    }[];
  }>("/api/admin/keys");
  const [uid, setUid] = useState("");
  const selected = view.data?.users.find((user) => user.uid === uid);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const form = new FormData(event.currentTarget);
    const quota = String(form.get("quota") ?? "");
    try {
      await write(
        `/api/admin/users/${selected.uid}`,
        {
          governanceStatus: form.get("status"),
          monthlyQuota: quota === "" ? null : quota,
          rpmLimit: form.get("rpm") === "" ? null : Number(form.get("rpm")),
          routeTier: form.get("tier"),
        },
        "PATCH",
      );
      toast("已保存用户治理");
      view.reload();
    } catch (reason) {
      toast(problem(reason));
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Users"
        title="用户管理"
        description="停用账户、设置月度配额、每分钟上限和路由层级。密钥只显示掩码。"
      />
      {view.error && <p className="notice">{view.error}</p>}
      <section className="content-section">
        <table className="table">
          <thead>
            <tr>
              <th>邮箱</th>
              <th>角色</th>
              <th>状态</th>
              <th>月度配额</th>
              <th>每分钟</th>
              <th>路由</th>
            </tr>
          </thead>
          <tbody>
            {view.data?.users.map((user) => (
              <tr key={user.uid} data-testid="admin-user-row">
                <td>
                  <button
                    className="link-button"
                    type="button"
                    onClick={() => setUid(user.uid)}
                  >
                    {user.email}
                  </button>
                </td>
                <td>{user.role}</td>
                <td>
                  {user.governanceStatus === "active" ? "正常" : "已停用"}
                </td>
                <td>
                  <MoneyText value={user.monthlyQuota} />
                </td>
                <td>{user.rpmLimit ?? "默认"}</td>
                <td>{user.routeTier}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {selected && (
        <form className="admin-form" key={selected.uid} onSubmit={save}>
          <h2>{selected.displayName}</h2>
          <label className="field">
            状态
            <select name="status" defaultValue={selected.governanceStatus}>
              <option value="active">正常</option>
              <option value="suspended">停用</option>
            </select>
          </label>
          <label className="field">
            月度配额（元，留空表示不限）
            <input
              name="quota"
              defaultValue={
                selected.monthlyQuota?.display.replaceAll(",", "") ?? ""
              }
            />
          </label>
          <label className="field">
            每分钟调用上限（留空表示平台默认）
            <input name="rpm" defaultValue={selected.rpmLimit ?? ""} />
          </label>
          <label className="field">
            路由层级
            <select name="tier" defaultValue={selected.routeTier}>
              <option value="standard">标准</option>
              <option value="economy">经济</option>
              <option value="priority">优先</option>
            </select>
          </label>
          <button className="button primary" type="submit">
            保存
          </button>
        </form>
      )}
      <section className="content-section">
        <table className="table">
          <thead>
            <tr>
              <th>账户</th>
              <th>名称</th>
              <th>掩码</th>
              <th>状态</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {keys.data?.keys.map((key) => (
              <tr key={key.id}>
                <td>{key.accountEmail}</td>
                <td>{key.name}</td>
                <td>{key.mask}</td>
                <td>{key.status === "enabled" ? "启用" : "停用"}</td>
                <td>
                  <button
                    className="link-button"
                    type="button"
                    onClick={async () => {
                      try {
                        await api(`/api/admin/keys/${key.id}`, {
                          method: "PATCH",
                          body: { enabled: key.status !== "enabled" },
                        });
                        keys.reload();
                      } catch (reason) {
                        toast(problem(reason));
                      }
                    }}
                  >
                    {key.status === "enabled" ? "停用" : "启用"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {keys.data?.keys.length === 0 && <EmptyState title="还没有平台密钥" />}
      </section>
    </>
  );
}

function Models() {
  const toast = useToast();
  const view = useData<{
    models: {
      id: string;
      displayName: string;
      enabled: boolean;
      upstream: {
        mode: string;
        envPrefix: string;
        baseUrlConfigured: boolean;
        apiKeyConfigured: boolean;
        modelConfigured: boolean;
      } | null;
      cost: {
        input: { display: string };
        output: { display: string };
        sourceLabel: string;
      } | null;
      routes: {
        id: number;
        label: string;
        upstreamModelId: string;
        tier: string;
        priority: number;
        enabled: boolean;
      }[];
    }[];
  }>("/api/admin/routes");

  return (
    <>
      <PageHeader
        eyebrow="Models"
        title="模型管理"
        description="上游地址和供应商密钥放在环境变量里，页面只显示是否已填写。修改环境变量后需要重启网关。这里配置的是控制面路由和降级顺序。"
      />
      {view.error && <p className="notice">{view.error}</p>}
      {view.data?.models.map((model) => (
        <section className="content-section padded" key={model.id}>
          <h2>
            {model.displayName}
            <span className="badge">{model.enabled ? "可调用" : "已停用"}</span>
          </h2>
          <p className="page-description">
            环境前缀 {model.upstream?.envPrefix}，当前
            {model.upstream?.mode === "upstream"
              ? " 已填写上游三项"
              : " 使用本地 mock 上游"}
            （地址 {model.upstream?.baseUrlConfigured ? "已填" : "未填"}，密钥{" "}
            {model.upstream?.apiKeyConfigured ? "已填" : "未填"}，模型名{" "}
            {model.upstream?.modelConfigured ? "已填" : "未填"}）。成本
            {model.cost
              ? ` 输入 ¥${model.cost.input.display} / 输出 ¥${model.cost.output.display}（${model.cost.sourceLabel}）`
              : " 未设置"}
            。
          </p>
          <div className="admin-actions">
            <button
              className="button"
              type="button"
              onClick={async () => {
                try {
                  await api(`/api/admin/models/${model.id}`, {
                    method: "PATCH",
                    body: { enabled: !model.enabled },
                  });
                  view.reload();
                } catch (reason) {
                  toast(problem(reason));
                }
              }}
            >
              {model.enabled ? "停用模型" : "启用模型"}
            </button>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>路由</th>
                <th>上游调用标识</th>
                <th>层级</th>
                <th>优先级</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {model.routes.map((route) => (
                <tr key={route.id}>
                  <td>{route.label}</td>
                  <td>{route.upstreamModelId}</td>
                  <td>{route.tier}</td>
                  <td>{route.priority}</td>
                  <td>{route.enabled ? "启用" : "停用"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <form
            className="admin-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              try {
                await write("/api/admin/routes", {
                  modelId: model.id,
                  upstreamModelId: form.get("upstream"),
                  label: form.get("label"),
                  tier: form.get("tier"),
                  priority: Number(form.get("priority")),
                  enabled: true,
                });
                toast("已添加降级路由");
                view.reload();
              } catch (reason) {
                toast(problem(reason));
              }
            }}
          >
            <label className="field">
              名称
              <input name="label" required />
            </label>
            <label className="field">
              失败后改走的调用标识
              <input name="upstream" required placeholder={model.id} />
            </label>
            <label className="field">
              层级
              <select name="tier" defaultValue="standard">
                <option value="standard">标准</option>
                <option value="economy">经济</option>
                <option value="priority">优先</option>
              </select>
            </label>
            <label className="field">
              优先级（小的先尝试）
              <input name="priority" type="number" min={0} defaultValue={10} />
            </label>
            <button className="button" type="submit">
              添加路由
            </button>
          </form>
        </section>
      ))}
    </>
  );
}

function Coupons() {
  const toast = useToast();
  const view = useData<{
    coupons: {
      code: string;
      name: string;
      summary: string;
      redeemedBy: string | null;
    }[];
  }>("/api/admin/coupons");
  return (
    <>
      <PageHeader
        eyebrow="Coupons"
        title="优惠券管理"
        description="兑换码以 PRAC- 开头。结算时仍只取当前最优的一档，不叠加。"
      />
      <form
        className="admin-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const fold = Number(form.get("fold"));
          try {
            await write("/api/admin/coupons", {
              code: form.get("code"),
              name: form.get("name"),
              payBps: Math.round(fold * 1000),
            });
            toast("已创建优惠券");
            view.reload();
          } catch (reason) {
            toast(problem(reason));
          }
        }}
      >
        <label className="field">
          兑换码
          <input name="code" required placeholder="PRAC-" />
        </label>
        <label className="field">
          名称
          <input name="name" required />
        </label>
        <label className="field">
          折扣（9 表示 9 折）
          <input name="fold" required defaultValue="9" />
        </label>
        <button className="button primary" type="submit">
          创建
        </button>
      </form>
      {view.error && <p className="notice">{view.error}</p>}
      <section className="content-section">
        <table className="table">
          <thead>
            <tr>
              <th>兑换码</th>
              <th>名称</th>
              <th>折扣</th>
              <th>兑换人</th>
            </tr>
          </thead>
          <tbody>
            {view.data?.coupons.map((coupon) => (
              <tr key={coupon.code}>
                <td>{coupon.code}</td>
                <td>{coupon.name}</td>
                <td>{coupon.summary}</td>
                <td>{coupon.redeemedBy ?? "未兑换"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Billing() {
  const view = useData<{
    costNote: string;
    totals: {
      revenue: { display: string };
      cost: { display: string };
      margin: { display: string };
    };
    rows: {
      modelId: string;
      displayName: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      revenue: { display: string };
      cost: { display: string };
      margin: { display: string };
      costSource: string;
    }[];
  }>("/api/admin/billing");
  if (view.error) return <p className="notice">{view.error}</p>;
  if (!view.data) return null;
  return (
    <>
      <PageHeader
        eyebrow="Billing"
        title="账单与毛利"
        description={view.data.costNote}
      />
      <div className="kpi-row">
        <article className="kpi">
          <span>收入</span>
          <strong>¥ {view.data.totals.revenue.display}</strong>
        </article>
        <article className="kpi">
          <span>成本</span>
          <strong>¥ {view.data.totals.cost.display}</strong>
        </article>
        <article className="kpi">
          <span>毛利</span>
          <strong>¥ {view.data.totals.margin.display}</strong>
        </article>
      </div>
      <section className="content-section">
        {view.data.rows.length === 0 ? (
          <EmptyState title="还没有已结算的调用" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>模型</th>
                <th>调用</th>
                <th>Token</th>
                <th>收入</th>
                <th>成本</th>
                <th>毛利</th>
                <th>成本来源</th>
              </tr>
            </thead>
            <tbody>
              {view.data.rows.map((row) => (
                <tr key={row.modelId} data-testid="margin-row">
                  <td>{row.displayName}</td>
                  <td>{row.calls}</td>
                  <td>
                    {row.inputTokens} / {row.outputTokens}
                  </td>
                  <td>¥ {row.revenue.display}</td>
                  <td>¥ {row.cost.display}</td>
                  <td>¥ {row.margin.display}</td>
                  <td>{row.costSource === "operator" ? "运营填写" : "估算"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Invoices() {
  const toast = useToast();
  const view = useData<{
    applications: {
      applicationNo: string;
      amount: { display: string };
      status: "submitted" | "accepted" | "rejected";
      statusLabel: string;
      taxStatus: "not_issued" | "submitted_external" | "confirmed";
      taxLabel: string;
      accountEmail: string;
      headerTitle: string;
      reviewNote: string | null;
    }[];
  }>("/api/admin/invoices");
  const act = async (applicationNo: string, path: string, body?: unknown) => {
    try {
      const result = await write<{ message?: string }>(
        `/api/admin/invoices/${applicationNo}/${path}`,
        body,
      );
      toast(result?.message ?? "已更新申请");
      view.reload();
    } catch (reason) {
      toast(problem(reason));
    }
  };
  return (
    <>
      <PageHeader
        eyebrow="Invoices"
        title="发票处理"
        description="列表与开发者提交的申请是同一批记录。税控未接通时只更新申请状态，不会显示为已出票。"
      />
      {view.error && <p className="notice">{view.error}</p>}
      <section className="content-section">
        {view.data?.applications.length === 0 && (
          <EmptyState title="还没有开票申请" />
        )}
        {view.data && view.data.applications.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>单号</th>
                <th>账户</th>
                <th>抬头</th>
                <th>金额</th>
                <th>处理</th>
                <th>税控</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.data.applications.map((item) => (
                <tr key={item.applicationNo} data-testid="admin-invoice-row">
                  <td>{item.applicationNo}</td>
                  <td>{item.accountEmail}</td>
                  <td>{item.headerTitle}</td>
                  <td>¥ {item.amount.display}</td>
                  <td>{item.statusLabel}</td>
                  <td>{item.taxLabel}</td>
                  <td className="admin-actions">
                    {item.taxStatus === "not_issued" &&
                      item.status !== "accepted" && (
                        <button
                          className="link-button"
                          type="button"
                          onClick={() =>
                            act(item.applicationNo, "review", {
                              decision: "accepted",
                              note: "已受理",
                            })
                          }
                        >
                          受理
                        </button>
                      )}
                    {item.taxStatus === "not_issued" &&
                      item.status !== "rejected" && (
                        <button
                          className="link-button"
                          type="button"
                          onClick={() =>
                            act(item.applicationNo, "review", {
                              decision: "rejected",
                              note: "已退回",
                            })
                          }
                        >
                          退回
                        </button>
                      )}
                    {item.status === "accepted" &&
                      item.taxStatus === "not_issued" && (
                        <button
                          className="link-button"
                          type="button"
                          onClick={() => act(item.applicationNo, "tax-submit")}
                        >
                          提交税控
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Messages() {
  const toast = useToast();
  const view = useData<{
    sms: { id: number; recipient: string; body: string }[];
  }>("/api/admin/messages");
  return (
    <>
      <PageHeader
        eyebrow="Messages"
        title="消息管理"
        description="站内消息写入开发者的消息箱。短信在未配置连接器时进入练习发件箱，不会真实发送。"
      />
      <form
        className="admin-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            await write("/api/admin/messages", {
              audience:
                form.get("audience") === "one" ? undefined : "developers",
              accountUid: form.get("accountUid"),
              category: form.get("category"),
              title: form.get("title"),
              body: form.get("body"),
            });
            toast("站内消息已发送");
          } catch (reason) {
            toast(problem(reason));
          }
        }}
      >
        <label className="field">
          投递范围
          <select name="audience" defaultValue="developers">
            <option value="developers">全部开发者</option>
            <option value="one">指定 UID</option>
          </select>
        </label>
        <label className="field">
          UID（指定时填写）
          <input name="accountUid" />
        </label>
        <label className="field">
          类别
          <select name="category" defaultValue="announcement">
            <option value="announcement">系统公告</option>
            <option value="account_funds">账户与资金</option>
            <option value="security">安全通知</option>
          </select>
        </label>
        <label className="field">
          标题
          <input name="title" required />
        </label>
        <label className="field">
          正文
          <input name="body" required />
        </label>
        <button className="button primary" type="submit">
          发送站内消息
        </button>
      </form>
      <form
        className="admin-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            const result = await api<{ message: string }>(
              "/api/admin/messages/sms",
              {
                body: { email: form.get("email"), body: form.get("body") },
              },
            );
            toast(result.message);
            view.reload();
          } catch (reason) {
            toast(problem(reason));
          }
        }}
      >
        <label className="field">
          短信收件邮箱
          <input name="email" type="email" required />
        </label>
        <label className="field">
          短信正文
          <input name="body" required />
        </label>
        <button className="button" type="submit">
          发送练习短信
        </button>
      </form>
      <section className="content-section">
        {view.data?.sms.length === 0 && (
          <EmptyState title="练习短信发件箱是空的" />
        )}
        {view.data && view.data.sms.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>收件人</th>
                <th>正文</th>
              </tr>
            </thead>
            <tbody>
              {view.data.sms.map((item) => (
                <tr key={item.id}>
                  <td>{item.recipient}</td>
                  <td>{item.body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Monitor() {
  const [tab, setTab] = useState<"calls" | "errors" | "health">("calls");
  const calls = useData<{
    calls: {
      id: string;
      accountEmail: string;
      modelName: string;
      status: string;
      errorCode: string | null;
      fallbackUsed: boolean;
      attemptCount: number;
    }[];
  }>(tab === "calls" ? "/api/admin/calls" : null);
  const errors = useData<{
    logs: { id: number; code: string; message: string; source: string }[];
  }>(tab === "errors" ? "/api/admin/error-logs" : null);
  const health = useData<{
    calls: { total: number; succeeded: number; failed: number };
    errorCount: number;
    latencyMs: { p50: number | null; max: number | null };
    upstreams: { modelId: string; mode: string }[];
  }>(tab === "health" ? "/api/admin/monitoring" : null);
  return (
    <>
      <PageHeader
        eyebrow="Monitor"
        title="平台监控"
        description="调用日志和错误日志来自控制面记录。审计留痕在「权限与审计」。"
      />
      <div className="segmented" role="tablist" aria-label="监控">
        {(
          [
            ["calls", "调用日志"],
            ["errors", "错误日志"],
            ["health", "运行情况"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "calls" && (
        <section className="content-section">
          {calls.data?.calls.length === 0 && <EmptyState title="还没有调用" />}
          {calls.data && calls.data.calls.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>调用</th>
                  <th>账户</th>
                  <th>模型</th>
                  <th>状态</th>
                  <th>尝试</th>
                </tr>
              </thead>
              <tbody>
                {calls.data.calls.map((call) => (
                  <tr key={call.id} data-testid="call-log-row">
                    <td>{call.id}</td>
                    <td>{call.accountEmail}</td>
                    <td>{call.modelName}</td>
                    <td>{call.errorCode ?? call.status}</td>
                    <td>
                      {call.attemptCount}
                      {call.fallbackUsed ? "（已降级）" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {tab === "errors" && (
        <section className="content-section">
          {errors.data?.logs.length === 0 && (
            <EmptyState title="还没有错误日志" />
          )}
          {errors.data && errors.data.logs.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>来源</th>
                  <th>代码</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {errors.data.logs.map((log) => (
                  <tr key={log.id}>
                    <td>{log.source}</td>
                    <td>{log.code}</td>
                    <td>{log.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {tab === "health" && health.data && (
        <section className="content-section padded">
          <p>
            近 24 小时调用 {health.data.calls.total}，成功{" "}
            {health.data.calls.succeeded}，失败 {health.data.calls.failed}
            ，错误日志 {health.data.errorCount}。
          </p>
          <p className="page-description">
            延迟中位数 {health.data.latencyMs.p50 ?? "—"} 毫秒，最大{" "}
            {health.data.latencyMs.max ?? "—"} 毫秒。
          </p>
          <ul>
            {health.data.upstreams.map((item) => (
              <li key={item.modelId}>
                {item.modelId}：
                {item.mode === "upstream" ? "真实上游" : "mock 上游"}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Access() {
  const toast = useToast();
  const staff = useData<{
    staff: {
      uid: string;
      email: string;
      displayName: string;
      role: string;
      governanceStatus: string;
    }[];
  }>("/api/admin/staff");
  const audit = useData<{
    events: {
      id: number;
      action: string;
      summary: string;
      createdAt: string;
    }[];
  }>("/api/admin/audit");
  return (
    <>
      <PageHeader
        eyebrow="Access"
        title="权限与审计"
        description="管理员可以创建运营和销售账号。销售不能改用户、不能看审计。下面是审计留痕。"
      />
      {staff.error && <p className="notice">{staff.error}</p>}
      <section className="content-section">
        <table className="table">
          <thead>
            <tr>
              <th>邮箱</th>
              <th>展示名</th>
              <th>角色</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {staff.data?.staff.map((member) => (
              <tr key={member.uid}>
                <td>{member.email}</td>
                <td>{member.displayName}</td>
                <td>{member.role}</td>
                <td>{member.governanceStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <form
        className="admin-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          try {
            await write("/api/admin/staff", {
              email: form.get("email"),
              displayName: form.get("displayName"),
              password: form.get("password"),
              role: form.get("role"),
            });
            toast("已创建运营账号");
            staff.reload();
            audit.reload();
          } catch (reason) {
            toast(problem(reason));
          }
        }}
      >
        <label className="field">
          邮箱
          <input name="email" type="email" required />
        </label>
        <label className="field">
          展示名
          <input name="displayName" required />
        </label>
        <label className="field">
          初始密码
          <input name="password" type="password" required minLength={8} />
        </label>
        <label className="field">
          角色
          <select name="role" defaultValue="operator">
            <option value="operator">运营</option>
            <option value="sales">销售</option>
            <option value="admin">管理员</option>
          </select>
        </label>
        <button className="button primary" type="submit">
          创建
        </button>
      </form>
      <section className="content-section">
        {audit.data?.events.length === 0 && (
          <EmptyState title="还没有审计记录" />
        )}
        {audit.data && audit.data.events.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>动作</th>
                <th>摘要</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {audit.data.events.map((event) => (
                <tr key={event.id} data-testid="audit-row">
                  <td>{event.action}</td>
                  <td>{event.summary}</td>
                  <td>{event.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

const PAGES: Record<PageId, () => ReactNode> = {
  overview: Overview,
  users: Users,
  models: Models,
  coupons: Coupons,
  billing: Billing,
  invoices: Invoices,
  messages: Messages,
  monitor: Monitor,
  access: Access,
};

export function AdminApp() {
  const { account, logout } = useSession();
  const [page, setPage] = useState<PageId>("overview");
  if (account === undefined) return null;
  if (!account) return <LoginCard />;
  if (account.role === "developer") {
    return (
      <main className="admin-login">
        <section className="admin-card">
          <h1>没有运营权限</h1>
          <p className="page-description">
            当前登录的是开发者账户。请换用运营账号，或返回开发者控制台。
          </p>
          <a className="button primary" href="/">
            返回开发者控制台
          </a>
        </section>
      </main>
    );
  }
  const Current = PAGES[page];
  return (
    <>
      <aside className="sidebar">
        <a className="brand" href="/admin">
          <span className="brand-mark">管</span>
          <span className="brand-name">{PRODUCT_NAME}</span>
        </a>
        <nav aria-label="管理后台导航">
          {NAV.map(([id, label]) => (
            <div className="nav-slot" key={id}>
              <button
                className="nav-item"
                type="button"
                aria-label={label}
                aria-current={page === id ? "page" : undefined}
                onClick={() => setPage(id)}
              >
                <span className="nav-label">{label}</span>
              </button>
            </div>
          ))}
        </nav>
      </aside>
      <div className="topbar">
        <span className="status" data-state="operational">
          <span className="status-dot" />
          {account.role}
        </span>
        <a
          className="topbar-link"
          href="/docs#help"
          target="_blank"
          rel="noopener"
        >
          帮助
        </a>
        <button className="button" type="button" onClick={() => void logout()}>
          退出登录
        </button>
      </div>
      <main className="app-main">
        <Current />
      </main>
    </>
  );
}
