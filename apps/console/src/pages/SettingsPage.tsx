import { useState, type ReactNode } from "react";
import type { Account } from "../api";
import { EmptyState, PageHeader } from "../ui/Page";

const TABS = ["基本资料", "实名认证", "登录与安全", "消息偏好"] as const;
type Tab = (typeof TABS)[number];

const STATUS_LABEL: Record<Account["status"], string> = { active: "正常" };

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

/** Real identity verification is a 商业门槛 (切片 B). This page says so and offers nothing to submit. */
function IdentityVerification() {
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
      <p className="page-description">
        未认证不影响开票申请，也不影响控制台里的其它功能。
      </p>
    </div>
  );
}

export function SettingsPage({ account }: { account: Account }) {
  const [tab, setTab] = useState<Tab>("基本资料");
  const panels: Record<Tab, ReactNode> = {
    基本资料: <Profile account={account} />,
    实名认证: <IdentityVerification />,
    登录与安全: (
      <EmptyState title="本页功能尚未上线">
        修改登录密码将在这里提供。
      </EmptyState>
    ),
    消息偏好: (
      <EmptyState title="本页功能尚未上线">
        通知渠道的设置将在这里提供。
      </EmptyState>
    ),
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
