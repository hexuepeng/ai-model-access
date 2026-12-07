import type { Catalog, CatalogModel } from "@ama/catalog";
import { upstreamEnvNames } from "@ama/catalog";
import {
  priceTokens,
  subtractAmounts,
  toMoney,
  type AmountE4,
} from "@ama/money";
import { and, asc, count, desc, eq, gte, lt } from "drizzle-orm";
import type { Clock } from "./app";
import type { Account } from "./accounts";
import { writeTransaction, type Executor } from "./db";
import { ApiProblem } from "./http";
import {
  auditEvents,
  calls,
  errorLogs,
  modelCosts,
  modelOverrides,
  providerRoutes,
  rateEvents,
  type RouteTier,
} from "./schema";

/** Calls per minute when an account has no override. */
export const PLATFORM_DEFAULT_RPM = 120;

export interface RouteHop {
  upstreamModelId: string;
  label: string;
}

function monthStart(now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  // Shanghai is UTC+8 year-round. Month start is that civil midnight.
  return new Date(Date.UTC(year, month - 1, 1, -8, 0, 0));
}

function tierRank(preferred: RouteTier, tier: RouteTier): number {
  if (tier === preferred) return 0;
  if (preferred === "priority") return tier === "standard" ? 1 : 2;
  if (preferred === "economy") return tier === "standard" ? 1 : 2;
  return tier === "economy" ? 1 : 2;
}

/**
 * Seeds one direct route and a 50% cost estimate per catalog model when the operator
 * has not stored one yet. Restarting the process does not overwrite operator rows.
 */
export function ensureControlPlane(
  db: Executor,
  clock: Clock,
  catalog: Catalog,
): void {
  for (const model of catalog.models) {
    const routes = db
      .select({ id: providerRoutes.id })
      .from(providerRoutes)
      .where(eq(providerRoutes.modelId, model.id))
      .all();
    if (routes.length === 0) {
      db.insert(providerRoutes)
        .values({
          modelId: model.id,
          label: model.provider,
          upstreamModelId: model.id,
          tier: "standard",
          priority: 0,
          enabled: true,
          createdAt: clock.now(),
        })
        .run();
    }
    const cost = db
      .select({ modelId: modelCosts.modelId })
      .from(modelCosts)
      .where(eq(modelCosts.modelId, model.id))
      .get();
    if (!cost) {
      db.insert(modelCosts)
        .values({
          modelId: model.id,
          inputPerMillionE4: Math.floor(model.listPrice.inputPerMillionE4 / 2),
          outputPerMillionE4: Math.floor(
            model.listPrice.outputPerMillionE4 / 2,
          ),
          source: "estimate",
        })
        .run();
    }
  }
}

export function isModelEnabled(db: Executor, modelId: string): boolean {
  const row = db
    .select({ enabled: modelOverrides.enabled })
    .from(modelOverrides)
    .where(eq(modelOverrides.modelId, modelId))
    .get();
  return row?.enabled ?? true;
}

/** Enabled hops for this caller, preferred tier first. An empty list means the model is switched off. */
export function resolveRouteChain(
  db: Executor,
  modelId: string,
  tier: RouteTier,
): RouteHop[] {
  if (!isModelEnabled(db, modelId)) return [];
  const stored = db
    .select()
    .from(providerRoutes)
    .where(eq(providerRoutes.modelId, modelId))
    .all();
  const routes = stored
    .filter((route) => route.enabled)
    .sort(
      (a, b) =>
        tierRank(tier, a.tier) - tierRank(tier, b.tier) ||
        a.priority - b.priority ||
        a.id - b.id,
    );
  // Stored routes that are all disabled are an operator choice, not "unconfigured".
  if (stored.length > 0 && routes.length === 0) return [];
  if (routes.length === 0)
    return [{ upstreamModelId: modelId, label: "目录默认" }];
  return routes.map((route) => ({
    upstreamModelId: route.upstreamModelId,
    label: route.label,
  }));
}

export function assertWithinQuota(
  db: Executor,
  clock: Clock,
  account: Account,
  estimateE4: AmountE4,
): void {
  if (account.monthlyQuotaE4 == null) return;
  const start = monthStart(clock.now());
  const spent = db
    .select({ chargeE4: calls.chargeE4 })
    .from(calls)
    .where(
      and(
        eq(calls.accountId, account.id),
        eq(calls.status, "succeeded"),
        gte(calls.startedAt, start),
      ),
    )
    .all()
    .reduce((sum, row) => sum + row.chargeE4, 0);
  const pending = db
    .select({ reservedE4: calls.reservedE4 })
    .from(calls)
    .where(and(eq(calls.accountId, account.id), eq(calls.status, "pending")))
    .all()
    .reduce((sum, row) => sum + row.reservedE4, 0);
  if (spent + pending + estimateE4 > account.monthlyQuotaE4) {
    throw new ApiProblem(
      402,
      "quota_exceeded",
      "已达到本月配额，本次调用未开始",
    );
  }
}

/** Counts this attempt toward the account's per-minute cap and refuses when the cap is already full. */
export function takeRateSlot(
  db: Executor,
  clock: Clock,
  account: Account,
): void {
  const limit = account.rpmLimit ?? PLATFORM_DEFAULT_RPM;
  const now = clock.now().getTime();
  writeTransaction(db, (tx) => {
    const windowStart = new Date(now - 60_000);
    const used = tx
      .select({ n: count() })
      .from(rateEvents)
      .where(
        and(
          eq(rateEvents.accountId, account.id),
          gte(rateEvents.createdAt, windowStart),
        ),
      )
      .get();
    if ((used?.n ?? 0) >= limit) {
      throw new ApiProblem(429, "rate_limited", "调用过于频繁，请稍后再试", {
        "retry-after": "60",
      });
    }
    tx.insert(rateEvents)
      .values({ accountId: account.id, createdAt: new Date(now) })
      .run();
    tx.delete(rateEvents)
      .where(lt(rateEvents.createdAt, new Date(now - 120_000)))
      .run();
  });
}

export interface UpstreamPresence {
  modelId: string;
  displayName: string;
  envPrefix: string;
  baseUrlConfigured: boolean;
  apiKeyConfigured: boolean;
  modelConfigured: boolean;
  mode: "upstream" | "mock";
}

/** Whether each catalog prefix has upstream settings. Values themselves are never returned. */
export function upstreamPresence(
  catalog: Catalog,
  env: Record<string, string | undefined> = process.env,
): UpstreamPresence[] {
  return catalog.models.map((model) => {
    const names = upstreamEnvNames(model);
    const baseUrlConfigured = Boolean(env[names.baseUrl]);
    const apiKeyConfigured = Boolean(env[names.apiKey]);
    const modelConfigured = Boolean(env[names.model]);
    return {
      modelId: model.id,
      displayName: model.displayName,
      envPrefix: model.upstream.envPrefix,
      baseUrlConfigured,
      apiKeyConfigured,
      modelConfigured,
      mode:
        baseUrlConfigured && apiKeyConfigured && modelConfigured
          ? "upstream"
          : "mock",
    };
  });
}

export function setOperatorCost(
  db: Executor,
  model: CatalogModel,
  inputPerMillionE4: AmountE4,
  outputPerMillionE4: AmountE4,
): void {
  db.insert(modelCosts)
    .values({
      modelId: model.id,
      inputPerMillionE4,
      outputPerMillionE4,
      source: "operator",
    })
    .onConflictDoUpdate({
      target: modelCosts.modelId,
      set: {
        inputPerMillionE4,
        outputPerMillionE4,
        source: "operator",
      },
    })
    .run();
}

export function setModelEnabled(
  db: Executor,
  modelId: string,
  enabled: boolean,
): void {
  db.insert(modelOverrides)
    .values({ modelId, enabled })
    .onConflictDoUpdate({
      target: modelOverrides.modelId,
      set: { enabled },
    })
    .run();
}

export interface BillingRow {
  modelId: string;
  displayName: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  revenue: ReturnType<typeof toMoney>;
  cost: ReturnType<typeof toMoney>;
  margin: ReturnType<typeof toMoney>;
  costSource: "estimate" | "operator" | "missing";
}

/** Settled revenue against the operator cost rate. Estimates are labeled, never presented as invoices. */
export function billingReport(
  db: Executor,
  catalog: Catalog,
): {
  totals: {
    revenue: ReturnType<typeof toMoney>;
    cost: ReturnType<typeof toMoney>;
    margin: ReturnType<typeof toMoney>;
  };
  rows: BillingRow[];
  costNote: string;
} {
  const costs = new Map(
    db
      .select()
      .from(modelCosts)
      .all()
      .map((row) => [row.modelId, row]),
  );
  const grouped = new Map<string, BillingRow>();
  for (const call of db
    .select()
    .from(calls)
    .where(eq(calls.status, "succeeded"))
    .all()) {
    const cost = costs.get(call.modelId);
    const costE4 = cost
      ? priceTokens({
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          inputPerMillionE4: cost.inputPerMillionE4,
          outputPerMillionE4: cost.outputPerMillionE4,
        })
      : 0;
    const current = grouped.get(call.modelId) ?? {
      modelId: call.modelId,
      displayName:
        catalog.models.find((model) => model.id === call.modelId)
          ?.displayName ?? call.modelName,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      revenue: toMoney(0),
      cost: toMoney(0),
      margin: toMoney(0),
      costSource: cost?.source ?? "missing",
    };
    current.calls += 1;
    current.inputTokens += call.inputTokens;
    current.outputTokens += call.outputTokens;
    const revenueE4 = current.revenue.amountE4 + call.chargeE4;
    const nextCost = current.cost.amountE4 + costE4;
    current.revenue = toMoney(revenueE4);
    current.cost = toMoney(nextCost);
    current.margin = toMoney(subtractAmounts(revenueE4, nextCost));
    grouped.set(call.modelId, current);
  }
  const rows = [...grouped.values()].sort((a, b) =>
    a.modelId < b.modelId ? -1 : 1,
  );
  const revenue = rows.reduce((sum, row) => sum + row.revenue.amountE4, 0);
  const cost = rows.reduce((sum, row) => sum + row.cost.amountE4, 0);
  return {
    totals: {
      revenue: toMoney(revenue),
      cost: toMoney(cost),
      margin: toMoney(subtractAmounts(revenue, cost)),
    },
    rows,
    costNote:
      "毛利 = 已结算实际费用 − 上游成本。运营未填写成本的模型按目录价的 50% 估算，并标明「估算」。",
  };
}

export function monitoringSnapshot(
  db: Executor,
  clock: Clock,
): {
  windowHours: number;
  calls: { total: number; succeeded: number; failed: number };
  errorCount: number;
  latencyMs: { p50: number | null; max: number | null };
} {
  const start = new Date(clock.now().getTime() - 24 * 60 * 60 * 1000);
  const recent = db
    .select()
    .from(calls)
    .where(gte(calls.startedAt, start))
    .all();
  const finished = recent.filter((call) => call.status !== "pending");
  const latencies = finished
    .map((call) => call.latencyMs)
    .filter((value): value is number => value != null)
    .sort((a, b) => a - b);
  const p50 = latencies.length
    ? latencies[Math.floor((latencies.length - 1) / 2)]!
    : null;
  return {
    windowHours: 24,
    calls: {
      total: recent.length,
      succeeded: recent.filter((call) => call.status === "succeeded").length,
      failed: recent.filter((call) => call.status === "failed").length,
    },
    errorCount:
      db
        .select({ n: count() })
        .from(errorLogs)
        .where(gte(errorLogs.createdAt, start))
        .get()?.n ?? 0,
    latencyMs: {
      p50,
      max: latencies.length ? latencies[latencies.length - 1]! : null,
    },
  };
}

export function listRecentCalls(db: Executor, limit = 100) {
  return db.select().from(calls).orderBy(desc(calls.id)).limit(limit).all();
}

export function listErrorLogs(db: Executor, limit = 100) {
  return db
    .select()
    .from(errorLogs)
    .orderBy(desc(errorLogs.id))
    .limit(limit)
    .all();
}

export function listAudit(db: Executor, limit = 100) {
  return db
    .select()
    .from(auditEvents)
    .orderBy(desc(auditEvents.id))
    .limit(limit)
    .all();
}

export function listRoutes(db: Executor) {
  return db.select().from(providerRoutes).orderBy(asc(providerRoutes.id)).all();
}
