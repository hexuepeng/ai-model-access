import { useEffect, useState } from "react";
import { api } from "../api";
import { EmptyState, PageHeader } from "../ui/Page";

const FILTERS = [
  { id: "", label: "全部消息" },
  { id: "account_funds", label: "账户与资金" },
  { id: "announcement", label: "系统公告" },
  { id: "security", label: "安全通知" },
] as const;

interface MessageSummary {
  id: number;
  categoryLabel: string;
  title: string;
  read: boolean;
}

interface MessageDetail extends MessageSummary {
  body: string;
}

export function MessagesPage(props: { onUnread(count: number): void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("");
  const [messages, setMessages] = useState<MessageSummary[] | undefined>();
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState<MessageDetail | undefined>();

  const load = (category = filter) => {
    const path = category
      ? `/api/messages?category=${category}`
      : "/api/messages";
    return api<{ messages: MessageSummary[]; unread: number }>(path).then(
      (result) => {
        setMessages(result.messages);
        setUnread(result.unread);
        props.onUnread(result.unread);
      },
    );
  };

  useEffect(() => {
    void load(filter);
  }, [filter]);

  const openMessage = async (id: number) => {
    const detail = await api<MessageDetail>(`/api/messages/${id}/open`, {
      method: "POST",
    });
    setOpen(detail);
    setMessages((current) =>
      current?.map((message) =>
        message.id === id ? { ...message, read: true } : message,
      ),
    );
    await load();
  };

  const readAll = async () => {
    await api("/api/messages/read-all", { method: "POST" });
    setOpen(undefined);
    await load();
  };

  return (
    <>
      <PageHeader
        eyebrow="Messages"
        title="消息"
        description="平台发给你的站内消息。"
        actions={
          <button className="button" disabled={unread === 0} onClick={readAll}>
            全部标为已读
          </button>
        }
      />
      <div className="segmented" role="group" aria-label="消息类别">
        {FILTERS.map((item) => (
          <button
            key={item.label}
            className={filter === item.id ? "active" : undefined}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {messages?.length === 0 && <EmptyState title="暂无消息" />}
      {messages && messages.length > 0 && (
        <ul className="message-list" aria-label="消息列表">
          {messages.map((message) => (
            <li key={message.id}>
              <button
                className="message-row"
                data-read={message.read ? "true" : "false"}
                aria-label={`${message.title}，${message.read ? "已读" : "未读"}`}
                onClick={() => openMessage(message.id)}
              >
                <span className="message-title">{message.title}</span>
                <span className="tag">{message.categoryLabel}</span>
                <span className="message-state">
                  {message.read ? "已读" : "未读"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <article className="content-section padded" data-testid="message-body">
          <h2 className="section-title">{open.title}</h2>
          <p>{open.body}</p>
        </article>
      )}
    </>
  );
}
