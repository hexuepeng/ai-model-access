import { and, desc, eq, isNull } from "drizzle-orm";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { ApiProblem } from "./http";
import { messages } from "./schema";

export const MESSAGE_CATEGORIES = [
  "account_funds",
  "announcement",
  "security",
] as const;

export type MessageCategory = (typeof MESSAGE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<MessageCategory, string> = {
  account_funds: "账户与资金",
  announcement: "系统公告",
  security: "安全通知",
};

/** Messages the practice fixture leaves for the 有数据账户. */
export const FIXTURE_MESSAGES = [
  {
    category: "account_funds",
    title: "模拟充值已到账",
    body: "练习充值 ¥1,000.00 已记入账本。",
    daysAgo: 1,
    read: false,
  },
  {
    category: "announcement",
    title: "练习环境说明",
    body: "这是练习环境，不会产生真实扣款。",
    daysAgo: 2,
    read: true,
  },
  {
    category: "security",
    title: "新的登录",
    body: "你的账户刚刚登录了控制台。",
    daysAgo: 3,
    read: false,
  },
] as const;

export function parseCategory(value: string): MessageCategory {
  const found = MESSAGE_CATEGORIES.find(
    (category) => category === value || CATEGORY_LABELS[category] === value,
  );
  if (!found) {
    throw new ApiProblem(
      400,
      "invalid_category",
      "类别应为账户与资金、系统公告或安全通知",
    );
  }
  return found;
}

export interface MessageSummary {
  id: number;
  category: MessageCategory;
  categoryLabel: string;
  title: string;
  createdAt: string;
  read: boolean;
}

export interface MessageView extends MessageSummary {
  body: string;
}

function summary(row: typeof messages.$inferSelect): MessageSummary {
  return {
    id: row.id,
    category: row.category,
    categoryLabel: CATEGORY_LABELS[row.category],
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    read: row.readAt !== null,
  };
}

export function deliverMessage(
  db: Executor,
  clock: Clock,
  input: {
    accountId: number;
    category: MessageCategory;
    title: string;
    body: string;
  },
): MessageSummary {
  const row = db
    .insert(messages)
    .values({ ...input, createdAt: clock.now(), readAt: null })
    .returning()
    .get();
  return summary(row);
}

export function listMessages(
  db: Executor,
  accountId: number,
  category?: MessageCategory,
): MessageSummary[] {
  const rows = db
    .select()
    .from(messages)
    .where(
      category
        ? and(
            eq(messages.accountId, accountId),
            eq(messages.category, category),
          )
        : eq(messages.accountId, accountId),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .all();
  return rows.map(summary);
}

export function unreadCount(db: Executor, accountId: number): number {
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.accountId, accountId), isNull(messages.readAt)))
    .all().length;
}

/** Returns the full message and marks it read. Another account's message is not found. */
export function openMessage(
  db: Executor,
  clock: Clock,
  input: { accountId: number; id: number },
): MessageView {
  const row = db
    .select()
    .from(messages)
    .where(
      and(eq(messages.id, input.id), eq(messages.accountId, input.accountId)),
    )
    .get();
  if (!row) throw new ApiProblem(404, "message_not_found", "消息不存在");
  if (!row.readAt) {
    db.update(messages)
      .set({ readAt: clock.now() })
      .where(eq(messages.id, row.id))
      .run();
    row.readAt = clock.now();
  }
  return { ...summary(row), body: row.body };
}

export function markAllRead(
  db: Executor,
  clock: Clock,
  accountId: number,
): number {
  db.update(messages)
    .set({ readAt: clock.now() })
    .where(and(eq(messages.accountId, accountId), isNull(messages.readAt)))
    .run();
  return unreadCount(db, accountId);
}
