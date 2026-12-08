import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const ACCOUNT_ROLES = [
  "developer",
  "admin",
  "operator",
  "sales",
] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const GOVERNANCE_STATUSES = ["active", "suspended"] as const;
export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

export const ROUTE_TIERS = ["standard", "economy", "priority"] as const;
export type RouteTier = (typeof ROUTE_TIERS)[number];

export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  status: text("status", { enum: ["active"] }).notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  role: text("role", { enum: ACCOUNT_ROLES }).notNull().default("developer"),
  governanceStatus: text("governance_status", { enum: GOVERNANCE_STATUSES })
    .notNull()
    .default("active"),
  monthlyQuotaE4: integer("monthly_quota_e4"),
  rpmLimit: integer("rpm_limit"),
  routeTier: text("route_tier", { enum: ROUTE_TIERS })
    .notNull()
    .default("standard"),
});

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const LEDGER_ACTIONS = [
  "credit",
  "reserve",
  "settle",
  "release",
  "refund",
] as const;

export const ledgerEntries = sqliteTable("ledger_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  action: text("action", { enum: LEDGER_ACTIONS }).notNull(),
  amountE4: integer("amount_e4").notNull(),
  balanceBeforeE4: integer("balance_before_e4").notNull(),
  balanceAfterE4: integer("balance_after_e4").notNull(),
  holdBeforeE4: integer("hold_before_e4").notNull(),
  holdAfterE4: integer("hold_after_e4").notNull(),
  refType: text("ref_type").notNull(),
  refId: text("ref_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  shortfallE4: integer("shortfall_e4").notNull().default(0),
});

export const TOPUP_ORDER_STATUSES = [
  "pending",
  "succeeded",
  "closed",
  "failed",
  "refunded",
] as const;

export const topupOrders = sqliteTable("topup_orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderNo: text("order_no").notNull().unique(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  amountE4: integer("amount_e4").notNull(),
  status: text("status", { enum: TOPUP_ORDER_STATUSES }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
});

export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    key: text("key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.key] })],
);

export const platformKeys = sqliteTable("platform_keys", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  publicId: text("public_id").notNull().unique(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  name: text("name").notNull(),
  keyHash: text("key_hash").unique(),
  mask: text("mask").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
});

export const calls = sqliteTable("calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  publicId: text("public_id").notNull().unique(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  keyId: integer("key_id")
    .notNull()
    .references(() => platformKeys.id),
  modelId: text("model_id").notNull(),
  modelName: text("model_name").notNull(),
  status: text("status", {
    enum: ["pending", "succeeded", "failed"],
  }).notNull(),
  reservedE4: integer("reserved_e4").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  inputPriceE4: integer("input_price_e4").notNull(),
  outputPriceE4: integer("output_price_e4").notNull(),
  payBps: integer("pay_bps").notNull().default(10000),
  discountCode: text("discount_code"),
  chargeE4: integer("charge_e4").notNull().default(0),
  settledE4: integer("settled_e4").notNull().default(0),
  errorCode: text("error_code"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  servedModelId: text("served_model_id"),
  routeLabel: text("route_label"),
  attemptCount: integer("attempt_count").notNull().default(1),
  latencyMs: integer("latency_ms"),
  fallbackUsed: integer("fallback_used", { mode: "boolean" })
    .notNull()
    .default(false),
});

export const verificationCodes = sqliteTable("verification_codes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  purpose: text("purpose", { enum: ["register", "reset"] }).notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  consumedAt: integer("consumed_at", { mode: "timestamp_ms" }),
});

export const coupons = sqliteTable("coupons", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const couponRates = sqliteTable(
  "coupon_rates",
  {
    code: text("code")
      .notNull()
      .references(() => coupons.code),
    modelId: text("model_id").notNull(),
    payBps: integer("pay_bps").notNull(),
  },
  (table) => [primaryKey({ columns: [table.code, table.modelId] })],
);

export const couponRedemptions = sqliteTable("coupon_redemptions", {
  code: text("code")
    .primaryKey()
    .references(() => coupons.code),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  redeemedAt: integer("redeemed_at", { mode: "timestamp_ms" }).notNull(),
});

export const couponGuards = sqliteTable("coupon_guards", {
  accountId: integer("account_id")
    .primaryKey()
    .references(() => accounts.id),
  failStreak: integer("fail_streak").notNull().default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
  bannedUntil: integer("banned_until", { mode: "timestamp_ms" }),
  lockTimes: text("lock_times").notNull().default("[]"),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  category: text("category", {
    enum: ["account_funds", "announcement", "security"],
  }).notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  readAt: integer("read_at", { mode: "timestamp_ms" }),
});

export const invoiceHeaders = sqliteTable("invoice_headers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  kind: text("kind", { enum: ["company", "personal"] }).notNull(),
  title: text("title").notNull(),
  taxId: text("tax_id"),
  addressPhone: text("address_phone"),
  bankAccount: text("bank_account"),
  email: text("email").notNull(),
  isDefault: integer("is_default").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const invoiceApplications = sqliteTable("invoice_applications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  applicationNo: text("application_no").notNull().unique(),
  amountE4: integer("amount_e4").notNull(),
  status: text("status", { enum: ["submitted"] })
    .notNull()
    .default("submitted"),
  headerKind: text("header_kind", { enum: ["company", "personal"] }).notNull(),
  headerTitle: text("header_title").notNull(),
  headerTaxId: text("header_tax_id"),
  headerAddressPhone: text("header_address_phone"),
  headerBankAccount: text("header_bank_account"),
  headerEmail: text("header_email").notNull(),
  submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
  reviewStatus: text("review_status", {
    enum: ["submitted", "accepted", "rejected"],
  })
    .notNull()
    .default("submitted"),
  reviewNote: text("review_note"),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
  taxStatus: text("tax_status", {
    enum: ["not_issued", "submitted_external", "confirmed"],
  })
    .notNull()
    .default("not_issued"),
  taxProviderRef: text("tax_provider_ref"),
});

export const notificationPreferences = sqliteTable("notification_preferences", {
  accountId: integer("account_id")
    .primaryKey()
    .references(() => accounts.id),
  inApp: integer("in_app").notNull(),
});

export const outboxEmails = sqliteTable("outbox_emails", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recipient: text("recipient").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const providerRoutes = sqliteTable("provider_routes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  modelId: text("model_id").notNull(),
  label: text("label").notNull(),
  upstreamModelId: text("upstream_model_id").notNull(),
  tier: text("tier", { enum: ROUTE_TIERS }).notNull(),
  priority: integer("priority").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const modelCosts = sqliteTable("model_costs", {
  modelId: text("model_id").primaryKey(),
  inputPerMillionE4: integer("input_per_million_e4").notNull(),
  outputPerMillionE4: integer("output_per_million_e4").notNull(),
  source: text("source", { enum: ["estimate", "operator"] }).notNull(),
});

export const modelOverrides = sqliteTable("model_overrides", {
  modelId: text("model_id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
});

export const errorLogs = sqliteTable("error_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  source: text("source").notNull(),
  code: text("code").notNull(),
  message: text("message").notNull(),
  callPublicId: text("call_public_id"),
  accountId: integer("account_id").references(() => accounts.id),
  httpStatus: integer("http_status"),
});

export const auditEvents = sqliteTable("audit_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  actorAccountId: integer("actor_account_id").references(() => accounts.id),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  summary: text("summary").notNull(),
});

export const rateEvents = sqliteTable("rate_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const paymentIntents = sqliteTable("payment_intents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderNo: text("order_no").notNull(),
  provider: text("provider").notNull(),
  providerRef: text("provider_ref").notNull(),
  tokenHash: text("token_hash"),
  status: text("status", {
    enum: ["pending", "succeeded", "failed"],
  }).notNull(),
  amountE4: integer("amount_e4").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const smsOutbox = sqliteTable("sms_outbox", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recipient: text("recipient").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const authAttempts = sqliteTable("auth_attempts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  scope: text("scope", {
    enum: ["login", "verification", "register"],
  }).notNull(),
  subject: text("subject").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const kycCases = sqliteTable("kyc_cases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  status: text("status").notNull(),
  provider: text("provider").notNull(),
  message: text("message").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
