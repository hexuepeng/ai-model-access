/** A refusal from the API: its HTTP status, its machine code, and the message to show. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Account {
  uid: string;
  email: string;
  displayName: string;
  status: "active" | "suspended";
  role: "developer" | "admin" | "operator" | "sales";
}

export interface PlatformStatus {
  status: "operational" | "degraded" | "down";
}

/** Calls the console API with the session cookie and returns the JSON body (or nothing for 204). */
export async function api<T = void>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    headers: {
      ...(options.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? "unknown_error",
      payload?.error?.message ?? "请求失败，请稍后重试",
    );
  }
  return payload as T;
}

export interface Money {
  amountE4: number;
  display: string;
}

/** A model of the 模型目录 as the API serves it. */
export interface ModelView {
  id: string;
  displayName: string;
  provider: string;
  type: string;
  typeLabel: string;
  capabilities: string[];
  contextWindow: number;
  supportsStreaming: boolean;
  billingSource: string;
  callable: boolean;
  discount: { label: string; code: string; payBps: number } | null;
  listPrice: { unit: "per_million_tokens"; input: Money; output: Money };
}

export interface WalletView {
  currency: "CNY";
  balance: Money;
  hold: Money;
  available: Money;
}

export type TopupStatus =
  "pending" | "succeeded" | "closed" | "failed" | "refunded";

export interface TopupOrder {
  orderNo: string;
  amount: Money;
  status: TopupStatus;
  createdAt: string;
  paidAt: string | null;
}

export interface CallView {
  id: string;
  status: "pending" | "succeeded" | "failed";
  model: { id: string; displayName: string };
  key: { id: string; name: string; mask: string };
  inputTokens: number;
  outputTokens: number;
  discount: string | null;
  charge: Money;
  settled: Money;
  startedAt: string;
}

export interface LedgerEntryView {
  action: string;
  amount: Money;
}

export interface PlatformKey {
  id: string;
  name: string;
  mask: string;
  status: "enabled" | "disabled";
  createdAt: string;
  modelScope: "platform_default";
  rateLimit: "platform_default";
  expiresAt: string | null;
}

/** A fresh Idempotency-Key header for one non-repeatable write. Reuse it when retrying that write. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
