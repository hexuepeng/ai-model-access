import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Account, type PlatformStatus } from "../api";
import { InvoicesPage } from "../pages/InvoicesPage";
import { KeysPage } from "../pages/KeysPage";
import { MessagesPage } from "../pages/MessagesPage";
import { CouponsPage } from "../pages/CouponsPage";
import { UsagePage } from "../pages/UsagePage";
import { ModelsPage } from "../pages/ModelsPage";
import { SettingsPage } from "../pages/SettingsPage";
import { TopupPage } from "../pages/TopupPage";
import { useSession } from "../session";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";
import { NAV_ITEMS, type PageId } from "./nav";

const PRODUCT_NAME = "AI 模型接入平台（暂名）";
const STATUS_REFRESH_MS = 30_000;

const STATUS_COPY: Record<PlatformStatus["status"] | "unknown", string> = {
  operational: "系统状态 正常",
  degraded: "系统状态 部分异常",
  down: "系统状态 异常",
  unknown: "暂无实时状态数据",
};

/** 运行状态 as the status API reports it; "unknown" when it cannot be read. */
function SystemStatus() {
  const [state, setState] = useState<PlatformStatus["status"] | "unknown">(
    "unknown",
  );

  useEffect(() => {
    let active = true;
    const refresh = () =>
      api<PlatformStatus>("/api/status").then(
        (status) => active && setState(status.status),
        () => active && setState("unknown"),
      );
    refresh();
    const timer = setInterval(refresh, STATUS_REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <span
      className="status"
      role="status"
      aria-label="系统状态"
      data-state={state}
    >
      <span className="status-dot" />
      {STATUS_COPY[state]}
    </span>
  );
}

function AccountMenu({ account }: { account: Account }) {
  const { logout } = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div className="account-menu" ref={container}>
      <button
        className="account-button"
        aria-label="账户菜单"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar">{account.displayName.charAt(0)}</span>
        {account.displayName}
      </button>
      {open && (
        <div className="menu" role="menu">
          {/* A real link in a new tab: the console session is never touched. */}
          <a
            role="menuitem"
            href="/site"
            target="_blank"
            rel="noopener"
            onClick={() => setOpen(false)}
          >
            访问官网
          </a>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setConfirming(true);
            }}
          >
            退出登录
          </button>
        </div>
      )}
      {confirming && (
        <Modal title="退出登录" onClose={() => setConfirming(false)}>
          <p>退出后需要重新登录才能进入控制台。</p>
          <div className="modal-actions">
            <button className="button" onClick={() => setConfirming(false)}>
              取消
            </button>
            <button
              className="button primary"
              onClick={async () => {
                await logout();
                toast("已退出登录");
              }}
            >
              退出登录
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Pages that exist. A ticket that delivers a page adds it here; the rest show `PendingPage`. */
const DELIVERED_PAGES: Partial<
  Record<PageId, (account: Account) => ReactNode>
> = {
  models: () => <ModelsPage />,
  keys: () => <KeysPage />,
  usage: () => <UsagePage />,
  coupons: () => <CouponsPage />,
  invoices: () => <InvoicesPage />,
  topup: () => <TopupPage />,
  settings: (account) => <SettingsPage account={account} />,
};

/** A page whose content has not been delivered yet. It says so plainly and offers nothing fake. */
function PendingPage({ page }: { page: (typeof NAV_ITEMS)[number] }) {
  return (
    <>
      <PageHeader
        eyebrow={page.eyebrow}
        title={page.label}
        description={page.description}
      />
      <section className="content-section">
        <EmptyState title="本页功能尚未上线">
          这是一个练习项目，各页面按工单逐步交付。
        </EmptyState>
      </section>
    </>
  );
}

export function ConsoleShell({ account }: { account: Account }) {
  const [current, setCurrent] = useState<PageId>("overview");
  const [unreadMessages, setUnreadMessages] = useState(0);
  const page = NAV_ITEMS.find((item) => item.id === current)!;

  useEffect(() => {
    void api<{ unread: number }>("/api/messages")
      .then((result) => setUnreadMessages(result.unread))
      .catch(() => undefined);
  }, []);

  return (
    <>
      <aside className="sidebar">
        <button
          className="brand"
          aria-label={PRODUCT_NAME}
          onClick={() => setCurrent("overview")}
        >
          <span className="brand-mark">接</span>
          <span className="brand-name">{PRODUCT_NAME}</span>
        </button>
        <nav aria-label="控制台导航">
          {NAV_ITEMS.map((item) => (
            <div className="nav-slot" key={item.id}>
              {item.separated && <div className="nav-separator" />}
              <button
                className="nav-item"
                aria-label={item.label}
                aria-current={item.id === current ? "page" : undefined}
                data-separated={item.separated ? "" : undefined}
                title={item.label}
                onClick={() => setCurrent(item.id)}
              >
                {item.icon}
                <span className="nav-label">{item.label}</span>
              </button>
              {item.id === "messages" && unreadMessages > 0 && (
                <span className="nav-badge" data-testid="unread-badge">
                  {unreadMessages}
                </span>
              )}
            </div>
          ))}
        </nav>
      </aside>
      <div className="topbar">
        <SystemStatus />
        <a className="topbar-link" href="/docs" target="_blank" rel="noopener">
          帮助
        </a>
        <AccountMenu account={account} />
      </div>
      <main className="app-main">
        {current === "overview" ? (
          <>
            <PageHeader title={`欢迎回来，${account.displayName}`} />
            <section className="content-section">
              <EmptyState title="概览内容尚未上线">
                这是一个练习项目，各页面按工单逐步交付。
              </EmptyState>
            </section>
          </>
        ) : current === "messages" ? (
          <MessagesPage onUnread={setUnreadMessages} />
        ) : (
          (DELIVERED_PAGES[current]?.(account) ?? <PendingPage page={page} />)
        )}
      </main>
    </>
  );
}
