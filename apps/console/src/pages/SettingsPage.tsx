import { useEffect, useState, type ReactNode } from "react";
import { ApiError, api, type Account } from "../api";
import { useSession } from "../session";
import { EmptyState, PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";

const TABS = ["基本资料", "实名认证", "登录与安全", "消息偏好"] as const;
type Tab = (typeof TABS)[number];

const STATUS_LABEL: Record<Account["status"], string> = {
  active: "正常",
  suspended: "已停用",
};

function Profile({ account }: { account: Account }) {
  return (
    <div className="profile">
      <span className="avatar large" data-testid="avatar">
        {account.displayName.charAt(0)}
      </span>
      <dl className="facts">
        <dt>展示名</dt>
        <dd>{account.displayName}</dd>
        <dt>UID</dt>
        <dd>{account.uid}</dd>
        <dt>账户状态</dt>
        <dd>{STATUS_LABEL[account.status]}</dd>
      </dl>
    </div>
  );
}

/** Real identity verification is a 商业门槛. Practice records stay visibly uncertified. */
function IdentityVerification() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    api<{ cases: { message: string }[] }>("/api/account/kyc").then(
      (result) => setNote(result.cases[0]?.message ?? null),
      () => setNote(null),
    );
  }, []);
  return (
    <div className="stack">
      <p>
        认证状态：
        <span className="badge" data-testid="kyc-status">
          未认证
        </span>
      </p>
      <p className="notice">
        真实实名认证属于商业门槛，需要接入合规的核验服务后才会开放。练习环境未启用真实核验，因此这里不收集任何证件信息，也没有可提交的内容。
      </p>
      {note && (
        <p className="notice" data-testid="kyc-practice-note">
          {note}
        </p>
      )}
      <p className="page-description">
        未认证不影响开票申请，也不影响控制台里的其它功能。
      </p>
    </div>
  );
}

function ChangePassword() {
  const { abandon } = useSession();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const complete =
    currentPassword.length > 0 &&
    newPassword.length > 0 &&
    confirmPassword.length > 0;

  const submit = async () => {
    if (!complete || busy) return;
    if (newPassword.length < 8) {
      setError("密码至少 8 个字符");
      return;
    }
    if (newPassword.length > 128) {
      setError("密码不能超过 128 个字符");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/account/password", {
        body: { currentPassword, newPassword },
      });
      toast("密码已修改，请重新登录");
      abandon();
    } catch (problem) {
      setError(
        problem instanceof ApiError ? problem.message : "修改失败，请稍后重试",
      );
      setBusy(false);
    }
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="field">
        当前密码
        <input
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
      </label>
      <label className="field">
        新密码
        <input
          type="password"
          autoComplete="new-password"
          placeholder="至少 8 个字符"
          maxLength={128}
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
        />
      </label>
      <label className="field">
        确认新密码
        <input
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
      </label>
      {error && (
        <p className="notice warning" role="alert">
          {error}
        </p>
      )}
      <button
        className="button primary"
        type="submit"
        disabled={!complete || busy}
      >
        修改密码
      </button>
    </form>
  );
}

function MessagePreferences() {
  const toast = useToast();
  const [inApp, setInApp] = useState<boolean | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ inApp: boolean }>("/api/account/preferences").then((result) =>
      setInApp(result.inApp),
    );
  }, []);

  const save = async () => {
    if (inApp === undefined || busy) return;
    setBusy(true);
    try {
      await api("/api/account/preferences", { method: "PUT", body: { inApp } });
      toast("消息偏好已保存");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p>
        「站内消息」只控制模拟充值成功这类系统事件通知。运营或夹具投递的系统公告与安全通知不受这个开关影响。
      </p>
      <div className="pref-row">
        <span>站内消息</span>
        <button
          className="switch"
          type="button"
          role="switch"
          aria-checked={inApp === true}
          aria-label="站内消息"
          disabled={inApp === undefined}
          onClick={() => setInApp((current) => !current)}
        >
          <span />
        </button>
      </div>
      <div className="pref-row">
        <span>邮件</span>
        <button className="button" type="button" disabled>
          即将开放
        </button>
      </div>
      <div className="pref-row">
        <span>短信</span>
        <button className="button" type="button" disabled>
          即将开放
        </button>
      </div>
      <button
        className="button primary"
        type="button"
        disabled={inApp === undefined || busy}
        onClick={() => void save()}
      >
        保存
      </button>
    </div>
  );
}

export function SettingsPage({ account }: { account: Account }) {
  const [tab, setTab] = useState<Tab>("基本资料");
  const panels: Record<Tab, ReactNode> = {
    基本资料: <Profile account={account} />,
    实名认证: <IdentityVerification />,
    登录与安全: <ChangePassword />,
    消息偏好: <MessagePreferences />,
  };

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="账户设置"
        description="查看账户资料，管理登录安全与消息偏好。"
      />
      <div className="segmented" role="tablist" aria-label="账户设置">
        {TABS.map((name) => (
          <button
            key={name}
            role="tab"
            id={`settings-tab-${name}`}
            aria-selected={name === tab}
            aria-controls={`settings-panel-${name}`}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <section
        className="content-section padded"
        role="tabpanel"
        id={`settings-panel-${tab}`}
        aria-labelledby={`settings-tab-${tab}`}
      >
        {panels[tab]}
      </section>
    </>
  );
}
