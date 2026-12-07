import { useEffect, useState } from "react";
import { ApiError, api, newIdempotencyKey, type Money } from "../api";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";

type Kind = "company" | "personal";

interface InvoiceHeader {
  id: number;
  kind: Kind;
  kindLabel: string;
  title: string;
  taxId: string | null;
  addressPhone: string | null;
  bankAccount: string | null;
  email: string;
  isDefault: boolean;
}

interface Draft {
  kind: Kind;
  title: string;
  taxId: string;
  addressPhone: string;
  bankAccount: string;
  email: string;
  isDefault: boolean;
}

const EMPTY_DRAFT: Draft = {
  kind: "company",
  title: "",
  taxId: "",
  addressPhone: "",
  bankAccount: "",
  email: "",
  isDefault: true,
};

const TABS = ["开票申请", "抬头管理"] as const;

function draftFrom(header: InvoiceHeader): Draft {
  return {
    kind: header.kind,
    title: header.title,
    taxId: header.taxId ?? "",
    addressPhone: header.addressPhone ?? "",
    bankAccount: header.bankAccount ?? "",
    email: header.email,
    isDefault: header.isDefault,
  };
}

function HeaderDialog(props: {
  header?: InvoiceHeader;
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(
    props.header ? draftFrom(props.header) : EMPTY_DRAFT,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    if (busy) return;
    if (!draft.title.trim()) {
      setError(draft.kind === "company" ? "请填写发票抬头" : "请填写个人姓名");
      return;
    }
    if (draft.kind === "company" && !draft.taxId.trim()) {
      setError("请填写税号");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
      setError("请填写有效的邮箱地址");
      return;
    }
    setBusy(true);
    setError("");
    const body = {
      kind: draft.kind,
      title: draft.title,
      taxId: draft.taxId,
      addressPhone: draft.addressPhone,
      bankAccount: draft.bankAccount,
      email: draft.email,
      isDefault: draft.isDefault,
    };
    try {
      if (props.header) {
        await api(`/api/invoice-headers/${props.header.id}`, {
          method: "PATCH",
          body,
        });
      } else {
        await api("/api/invoice-headers", {
          body,
          headers: { "Idempotency-Key": newIdempotencyKey() },
        });
      }
      await props.onSaved();
      props.onClose();
    } catch (problem) {
      setError(
        problem instanceof ApiError ? problem.message : "保存失败，请稍后重试",
      );
      setBusy(false);
    }
  };

  return (
    <Modal title="开票信息" onClose={props.onClose} closeButton>
      <div className="segmented" role="group" aria-label="抬头类型">
        {(
          [
            ["company", "企业"],
            ["personal", "个人"],
          ] as const
        ).map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            aria-pressed={draft.kind === kind}
            onClick={() => set({ kind })}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="field">
          {draft.kind === "company" ? "发票抬头/公司名称" : "个人姓名"}
          <input
            aria-label={
              draft.kind === "company" ? "发票抬头/公司名称" : "个人姓名"
            }
            value={draft.title}
            onChange={(event) => set({ title: event.target.value })}
          />
        </label>
        {draft.kind === "company" && (
          <>
            <label className="field">
              税号
              <input
                value={draft.taxId}
                onChange={(event) => set({ taxId: event.target.value })}
              />
            </label>
            <label className="field">
              注册地址/电话
              <input
                value={draft.addressPhone}
                onChange={(event) => set({ addressPhone: event.target.value })}
              />
            </label>
            <label className="field">
              开户银行/账号
              <input
                value={draft.bankAccount}
                onChange={(event) => set({ bankAccount: event.target.value })}
              />
            </label>
          </>
        )}
        <label className="field">
          接收邮箱
          <input
            type="email"
            value={draft.email}
            onChange={(event) => set({ email: event.target.value })}
          />
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={draft.isDefault}
            onChange={(event) => set({ isDefault: event.target.checked })}
          />
          设为默认
        </label>
        {error && (
          <p className="notice warning" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="button" type="button" onClick={props.onClose}>
            取消
          </button>
          <button className="button primary" type="submit" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface InvoiceSummary {
  consumed: Money;
  requested: Money;
  available: Money;
}

interface InvoiceApplication {
  applicationNo: string;
  amount: Money;
  statusLabel: string;
  taxLabel?: string;
  header: { title: string; email: string };
  submittedAt: string;
}

function ApplyDialog(props: {
  headers: InvoiceHeader[];
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const [headerId, setHeaderId] = useState(
    props.headers.find((header) => header.isDefault)?.id ??
      props.headers[0]?.id,
  );
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy || !headerId) return;
    if (!amount.trim()) {
      setError("请填写开票金额");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/invoice-applications", {
        body: { headerId, amount },
        headers: { "Idempotency-Key": newIdempotencyKey() },
      });
      await props.onSaved();
      props.onClose();
    } catch (problem) {
      setError(
        problem instanceof ApiError ? problem.message : "提交失败，请稍后重试",
      );
      setBusy(false);
    }
  };

  return (
    <Modal title="申请开票" onClose={props.onClose} closeButton>
      <p className="notice">
        练习环境只记录开票申请，不出具税务发票，也没有票面文件。
      </p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          抬头
          <select
            aria-label="抬头"
            value={headerId}
            onChange={(event) => setHeaderId(Number(event.target.value))}
          >
            {props.headers.map((header) => (
              <option key={header.id} value={header.id}>
                {header.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          金额（元）
          <input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        {error && (
          <p className="notice warning" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="button" type="button" onClick={props.onClose}>
            取消
          </button>
          <button className="button primary" type="submit" disabled={busy}>
            提交申请
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function InvoicesPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("抬头管理");
  const [headers, setHeaders] = useState<InvoiceHeader[] | undefined>();
  const [summary, setSummary] = useState<InvoiceSummary | undefined>();
  const [applications, setApplications] = useState<
    InvoiceApplication[] | undefined
  >();
  const [editing, setEditing] = useState<InvoiceHeader | "new" | undefined>();
  const [removing, setRemoving] = useState<InvoiceHeader | undefined>();
  const [applying, setApplying] = useState(false);

  const load = () =>
    Promise.all([
      api<{ headers: InvoiceHeader[] }>("/api/invoice-headers"),
      api<{ summary: InvoiceSummary; applications: InvoiceApplication[] }>(
        "/api/invoice-applications",
      ),
    ]).then(([headerResult, applicationResult]) => {
      setHeaders(headerResult.headers);
      setSummary(applicationResult.summary);
      setApplications(applicationResult.applications);
    });

  useEffect(() => {
    void load();
  }, []);

  const noHeaders = (headers?.length ?? 0) === 0;
  const nothingToInvoice = (summary?.available.amountE4 ?? 0) === 0;
  const applyBlocked = headers === undefined || noHeaders || nothingToInvoice;
  const applyReason = noHeaders
    ? "请先添加开票信息"
    : nothingToInvoice
      ? "可开票金额为 0，暂不能申请"
      : "";

  return (
    <>
      <PageHeader
        eyebrow="Invoices"
        title="发票"
        description="练习环境只记录开票申请，不出具税务发票。"
        actions={
          <>
            <button className="button" onClick={() => setEditing("new")}>
              管理开票信息
            </button>
            <button
              className="button primary"
              onClick={() => setEditing("new")}
            >
              添加开票信息
            </button>
          </>
        }
      />
      <div className="invoice-summary">
        <section className="content-section padded" data-testid="consumed-kpi">
          <span>累计已消费</span>
          <strong>¥ {summary?.consumed.display ?? "0.00"}</strong>
        </section>
        <section className="content-section padded" data-testid="requested-kpi">
          <span>已申请</span>
          <strong>¥ {summary?.requested.display ?? "0.00"}</strong>
        </section>
        <section className="content-section padded" data-testid="available-kpi">
          <span>可开票</span>
          <strong>¥ {summary?.available.display ?? "0.00"}</strong>
        </section>
      </div>
      <div className="modal-actions">
        <button
          className="button primary"
          disabled={applyBlocked}
          onClick={() => setApplying(true)}
        >
          申请开票
        </button>
        {applyReason && <p className="page-description">{applyReason}</p>}
      </div>
      <span data-testid="header-count" hidden>
        {headers?.length ?? 0}
      </span>
      <div className="segmented" role="tablist" aria-label="发票">
        {TABS.map((name) => (
          <button
            key={name}
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === "开票申请" && (
        <section
          className="content-section padded"
          role="tabpanel"
          aria-label="开票申请"
        >
          {applications?.length === 0 && <EmptyState title="暂无开票申请" />}
          {applications && applications.length > 0 && (
            <ul className="key-list" aria-label="开票申请列表">
              {applications.map((application) => (
                <li className="key-row" key={application.applicationNo}>
                  <span className="key-name">{application.applicationNo}</span>
                  <span>{application.header.title}</span>
                  <span>¥ {application.amount.display}</span>
                  <span className="badge">{application.statusLabel}</span>
                  {application.taxLabel && (
                    <span className="badge">{application.taxLabel}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {tab === "抬头管理" && (
        <section
          className="content-section padded"
          role="tabpanel"
          aria-label="抬头管理"
        >
          {headers?.length === 0 && (
            <EmptyState title="请先添加开票信息">
              保存企业或个人抬头后，才能在这里管理。
            </EmptyState>
          )}
          {headers && headers.length > 0 && (
            <ul className="key-list" aria-label="抬头列表">
              {headers.map((header) => (
                <li className="key-row" key={header.id}>
                  <span className="key-name">{header.title}</span>
                  <span className="tag">{header.kindLabel}</span>
                  <span>{header.email}</span>
                  {header.isDefault && <span className="badge">默认</span>}
                  <button
                    className="link-button"
                    onClick={() => setEditing(header)}
                  >
                    编辑
                  </button>
                  <button
                    className="link-button danger"
                    onClick={() => setRemoving(header)}
                  >
                    删除
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {editing && (
        <HeaderDialog
          header={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={load}
        />
      )}
      {applying && headers && (
        <ApplyDialog
          headers={headers}
          onClose={() => setApplying(false)}
          onSaved={load}
        />
      )}
      {removing && (
        <Modal title="删除抬头" onClose={() => setRemoving(undefined)}>
          <p>删除「{removing.title}」后不能恢复。</p>
          <div className="modal-actions">
            <button className="button" onClick={() => setRemoving(undefined)}>
              取消
            </button>
            <button
              className="button primary"
              onClick={async () => {
                await api(`/api/invoice-headers/${removing.id}`, {
                  method: "DELETE",
                });
                setRemoving(undefined);
                await load();
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
