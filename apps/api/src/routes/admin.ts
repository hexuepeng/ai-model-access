import { parseYuan, toMoney, MoneyError } from "@ama/money";
import { and, asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { recordAudit } from "../audit";
import {
  createAccount,
  findAccountByEmail,
  findAccountById,
  findAccountByUid,
  updateAccountControls,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parseEmail,
} from "../accounts";
import type { AppDeps } from "../app";
import {
  billingReport,
  listAudit,
  listErrorLogs,
  listRecentCalls,
  listRoutes,
  monitoringSnapshot,
  setModelEnabled,
  setOperatorCost,
  upstreamPresence,
} from "../control-plane";
import { createCoupon, describeRates } from "../coupons";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { idempotentWrite, runExternalEffect } from "../idempotency";
import {
  listAllInvoiceApplications,
  recordTaxResult,
  reviewInvoiceApplication,
} from "../invoice-applications";
import { setPlatformKeyEnabled } from "../keys";
import { deliverMessage, MESSAGE_CATEGORIES } from "../messages";
import { can, permissionsFor, type Permission } from "../rbac";
import {
  accounts,
  couponRates,
  couponRedemptions,
  coupons,
  kycCases,
  modelCosts,
  modelOverrides,
  platformKeys,
  providerRoutes,
  smsOutbox,
  type AccountRole,
  type RouteTier,
} from "../schema";
import { describeAdapters } from "../services";
import { createStatusReader } from "../status";
import { endAllSessions } from "../sessions";

const TIERS: RouteTier[] = ["standard", "economy", "priority"];
const STAFF: AccountRole[] = ["admin", "operator", "sales"];

function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!can(c.get("account").role, permission)) {
      throw new ApiProblem(403, "forbidden", "没有执行此操作的权限");
    }
    await next();
  });
}

function yuanOrNull(input: unknown): number | null {
  if (input === null) return null;
  if (typeof input !== "string") {
    throw new ApiProblem(
      400,
      "invalid_amount",
      "配额请填写元，或用 null 表示不限",
    );
  }
  try {
    const amount = parseYuan(input);
    if (amount < 0) throw new Error("negative");
    return amount;
  } catch (error) {
    if (error instanceof MoneyError || error instanceof Error) {
      throw new ApiProblem(400, "invalid_amount", "配额必须是不小于 0 的金额");
    }
    throw error;
  }
}

export function adminRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock, catalog, services } = deps;
  const { db } = database;
  const readStatus = createStatusReader(deps);

  routes.use("*", async (c, next) => {
    if (c.get("account").role === "developer") {
      throw new ApiProblem(403, "forbidden", "没有执行此操作的权限");
    }
    await next();
  });

  routes.get("/me", (c) => {
    const account = c.get("account");
    return c.json({
      uid: account.uid,
      email: account.email,
      displayName: account.displayName,
      role: account.role,
      permissions: permissionsFor(account.role),
    });
  });

  routes.get("/overview", requirePermission("billing.read"), async (c) => {
    const billing = billingReport(db, catalog);
    const developers = db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.role, "developer"))
      .all().length;
    const activeKeys = db
      .select({ id: platformKeys.id })
      .from(platformKeys)
      .where(eq(platformKeys.enabled, true))
      .all().length;
    const monitor = monitoringSnapshot(db, clock);
    const gateway = await readStatus();
    return c.json({
      developers,
      activeKeys,
      calls24h: monitor.calls.total,
      settledCalls: billing.rows.reduce((sum, row) => sum + row.calls, 0),
      settled: billing.totals.revenue,
      estimatedCost: billing.totals.cost,
      margin: billing.totals.margin,
      costNote: billing.costNote,
      gateway: { status: gateway.status, reachable: gateway.gateway.reachable },
      adapters: describeAdapters(process.env, services),
    });
  });

  routes.get("/users", requirePermission("users.read"), (c) => {
    const search = (c.req.query("search") ?? "").trim().toLowerCase();
    const users = db
      .select()
      .from(accounts)
      .orderBy(asc(accounts.id))
      .all()
      .filter((account) =>
        search
          ? account.email.toLowerCase().includes(search) ||
            account.displayName.toLowerCase().includes(search) ||
            account.uid.includes(search)
          : true,
      )
      .map((account) => ({
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        governanceStatus: account.governanceStatus,
        monthlyQuota:
          account.monthlyQuotaE4 == null
            ? null
            : toMoney(account.monthlyQuotaE4),
        rpmLimit: account.rpmLimit,
        routeTier: account.routeTier,
        createdAt: account.createdAt.toISOString(),
      }));
    return c.json({ users });
  });

  routes.patch("/users/:uid", requirePermission("users.write"), async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const actor = c.get("account");
      const target = findAccountByUid(tx, c.req.param("uid"));
      if (!target) throw new ApiProblem(404, "account_not_found", "账户不存在");
      if (target.role !== "developer" && !can(actor.role, "admins.write")) {
        throw new ApiProblem(403, "forbidden", "仅管理员可以修改后台人员账户");
      }
      if (target.uid === actor.uid && body.governanceStatus === "suspended") {
        throw new ApiProblem(409, "cannot_suspend_self", "不能停用自己的账户");
      }
      const patch: Parameters<typeof updateAccountControls>[2] = {};
      if (body.governanceStatus !== undefined) {
        if (
          body.governanceStatus !== "active" &&
          body.governanceStatus !== "suspended"
        ) {
          throw new ApiProblem(
            400,
            "invalid_request",
            "状态只能是 active 或 suspended",
          );
        }
        if (target.role === "admin" && body.governanceStatus === "suspended") {
          const admins = tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                eq(accounts.role, "admin"),
                eq(accounts.governanceStatus, "active"),
              ),
            )
            .all();
          if (admins.length <= 1) {
            throw new ApiProblem(409, "last_admin", "至少保留一个启用的管理员");
          }
        }
        patch.governanceStatus = body.governanceStatus;
      }
      if ("monthlyQuota" in body)
        patch.monthlyQuotaE4 = yuanOrNull(body.monthlyQuota);
      if ("rpmLimit" in body) {
        if (body.rpmLimit === null) patch.rpmLimit = null;
        else if (
          typeof body.rpmLimit === "number" &&
          Number.isInteger(body.rpmLimit) &&
          body.rpmLimit >= 1 &&
          body.rpmLimit <= 10_000
        ) {
          patch.rpmLimit = body.rpmLimit;
        } else {
          throw new ApiProblem(
            400,
            "invalid_request",
            "每分钟上限须为 1 到 10000 的整数，或 null",
          );
        }
      }
      if (body.routeTier !== undefined) {
        if (!TIERS.includes(body.routeTier as RouteTier)) {
          throw new ApiProblem(400, "invalid_request", "路由层级无效");
        }
        patch.routeTier = body.routeTier as RouteTier;
      }
      const updated = updateAccountControls(tx, target.uid, patch);
      if (patch.governanceStatus === "suspended") {
        endAllSessions(tx, target.id);
      }
      recordAudit(tx, clock, {
        actorAccountId: actor.id,
        action: "user.update",
        targetType: "account",
        targetId: target.uid,
        summary: `更新了 ${target.email} 的状态、配额或路由`,
      });
      return {
        status: 200,
        body: {
          user: {
            uid: updated.uid,
            email: updated.email,
            governanceStatus: updated.governanceStatus,
            monthlyQuota:
              updated.monthlyQuotaE4 == null
                ? null
                : toMoney(updated.monthlyQuotaE4),
            rpmLimit: updated.rpmLimit,
            routeTier: updated.routeTier,
          },
        },
      };
    });
  });

  routes.get("/keys", requirePermission("users.read"), (c) => {
    const rows = db
      .select({ key: platformKeys, account: accounts })
      .from(platformKeys)
      .innerJoin(accounts, eq(platformKeys.accountId, accounts.id))
      .orderBy(desc(platformKeys.id))
      .all()
      .filter((row) => row.key.deletedAt == null);
    return c.json({
      keys: rows.map(({ key, account }) => ({
        id: key.publicId,
        name: key.name,
        mask: key.mask,
        status: key.enabled ? "enabled" : "disabled",
        accountEmail: account.email,
        accountUid: account.uid,
        createdAt: key.createdAt.toISOString(),
      })),
    });
  });

  routes.patch("/keys/:id", requirePermission("users.write"), async (c) => {
    const body = await readJsonObject(c);
    if (typeof body.enabled !== "boolean") {
      throw new ApiProblem(400, "invalid_request", "请指定 enabled");
    }
    const key = db
      .select()
      .from(platformKeys)
      .where(eq(platformKeys.publicId, c.req.param("id")))
      .get();
    if (!key || key.deletedAt)
      throw new ApiProblem(404, "key_not_found", "密钥不存在");
    const owner = findAccountById(db, key.accountId);
    if (
      owner &&
      owner.role !== "developer" &&
      !can(c.get("account").role, "admins.write")
    ) {
      throw new ApiProblem(403, "forbidden", "仅管理员可以管理后台人员的密钥");
    }
    const updated = setPlatformKeyEnabled(db, {
      accountId: key.accountId,
      publicId: key.publicId,
      enabled: body.enabled,
    });
    recordAudit(db, clock, {
      actorAccountId: c.get("account").id,
      action: "key.update",
      targetType: "platform_key",
      targetId: key.publicId,
      summary: `${body.enabled ? "启用" : "停用"}了密钥 ${key.mask}`,
    });
    return c.json({
      key: {
        id: updated.publicId,
        status: updated.enabled ? "enabled" : "disabled",
        mask: updated.mask,
      },
    });
  });

  routes.get("/routes", requirePermission("models.read"), (c) => {
    const presence = new Map(
      upstreamPresence(catalog).map((item) => [item.modelId, item]),
    );
    const costs = new Map(
      db
        .select()
        .from(modelCosts)
        .all()
        .map((row) => [row.modelId, row]),
    );
    const overrides = new Map(
      db
        .select()
        .from(modelOverrides)
        .all()
        .map((row) => [row.modelId, row.enabled]),
    );
    const routesByModel = new Map<string, ReturnType<typeof listRoutes>>();
    for (const route of listRoutes(db)) {
      const list = routesByModel.get(route.modelId) ?? [];
      list.push(route);
      routesByModel.set(route.modelId, list);
    }
    return c.json({
      models: catalog.models.map((model) => {
        const cost = costs.get(model.id);
        return {
          id: model.id,
          displayName: model.displayName,
          enabled: overrides.get(model.id) ?? true,
          upstream: presence.get(model.id) ?? null,
          cost: cost
            ? {
                input: toMoney(cost.inputPerMillionE4),
                output: toMoney(cost.outputPerMillionE4),
                source: cost.source,
                sourceLabel: cost.source === "operator" ? "运营填写" : "估算",
              }
            : null,
          routes: (routesByModel.get(model.id) ?? []).map((route) => ({
            id: route.id,
            label: route.label,
            upstreamModelId: route.upstreamModelId,
            tier: route.tier,
            priority: route.priority,
            enabled: route.enabled,
          })),
        };
      }),
    });
  });

  routes.post("/routes", requirePermission("models.write"), async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const model = catalog.models.find((item) => item.id === body.modelId);
      const upstream = catalog.models.find(
        (item) => item.id === body.upstreamModelId,
      );
      if (!model || !upstream) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "路由两端都必须是目录中的调用标识",
        );
      }
      if (
        typeof body.label !== "string" ||
        !body.label.trim() ||
        body.label.length > 40
      ) {
        throw new ApiProblem(400, "invalid_request", "请填写路由名称");
      }
      if (!TIERS.includes(body.tier as RouteTier)) {
        throw new ApiProblem(400, "invalid_request", "路由层级无效");
      }
      if (!Number.isInteger(body.priority) || (body.priority as number) < 0) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "优先级须为不小于 0 的整数，数字小的先尝试",
        );
      }
      const route = tx
        .insert(providerRoutes)
        .values({
          modelId: model.id,
          label: body.label.trim(),
          upstreamModelId: upstream.id,
          tier: body.tier as RouteTier,
          priority: body.priority as number,
          enabled: body.enabled !== false,
          createdAt: clock.now(),
        })
        .returning()
        .get();
      recordAudit(tx, clock, {
        actorAccountId: c.get("account").id,
        action: "route.create",
        targetType: "provider_route",
        targetId: String(route.id),
        summary: `为 ${model.id} 增加路由 ${route.label}`,
      });
      return {
        status: 201,
        body: {
          route: {
            id: route.id,
            label: route.label,
            upstreamModelId: route.upstreamModelId,
            tier: route.tier,
            priority: route.priority,
            enabled: route.enabled,
          },
        },
      };
    });
  });

  routes.patch("/routes/:id", requirePermission("models.write"), async (c) => {
    const body = await readJsonObject(c);
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) {
      throw new ApiProblem(404, "route_not_found", "路由不存在");
    }
    const current = db
      .select()
      .from(providerRoutes)
      .where(eq(providerRoutes.id, id))
      .get();
    if (!current) throw new ApiProblem(404, "route_not_found", "路由不存在");
    const enabled =
      typeof body.enabled === "boolean" ? body.enabled : current.enabled;
    const priority =
      body.priority === undefined ? current.priority : body.priority;
    if (!Number.isInteger(priority) || (priority as number) < 0) {
      throw new ApiProblem(400, "invalid_request", "优先级须为不小于 0 的整数");
    }
    const route = db
      .update(providerRoutes)
      .set({ enabled, priority: priority as number })
      .where(eq(providerRoutes.id, id))
      .returning()
      .get();
    recordAudit(db, clock, {
      actorAccountId: c.get("account").id,
      action: "route.update",
      targetType: "provider_route",
      targetId: String(id),
      summary: `更新了路由 ${current.label}`,
    });
    return c.json({
      route: {
        id: route!.id,
        enabled: route!.enabled,
        priority: route!.priority,
      },
    });
  });

  routes.patch("/models/:id", requirePermission("models.write"), async (c) => {
    const body = await readJsonObject(c);
    const model = catalog.models.find((item) => item.id === c.req.param("id"));
    if (!model) throw new ApiProblem(404, "model_not_found", "模型不存在");
    if (typeof body.enabled === "boolean")
      setModelEnabled(db, model.id, body.enabled);
    if (body.costInput !== undefined || body.costOutput !== undefined) {
      const current = db
        .select()
        .from(modelCosts)
        .where(eq(modelCosts.modelId, model.id))
        .get();
      const input =
        body.costInput === undefined
          ? current?.inputPerMillionE4
          : yuanOrNull(body.costInput);
      const output =
        body.costOutput === undefined
          ? current?.outputPerMillionE4
          : yuanOrNull(body.costOutput);
      if (input == null || output == null) {
        throw new ApiProblem(400, "invalid_amount", "请同时填写输入与输出成本");
      }
      setOperatorCost(db, model, input, output);
    }
    recordAudit(db, clock, {
      actorAccountId: c.get("account").id,
      action: "model.update",
      targetType: "model",
      targetId: model.id,
      summary: `更新了模型 ${model.displayName} 的开关或上游成本`,
    });
    return c.json({ ok: true });
  });

  routes.get("/billing", requirePermission("billing.read"), (c) =>
    c.json(billingReport(db, catalog)),
  );

  routes.get("/coupons", requirePermission("coupons.create"), (c) => {
    const rows = db.select().from(coupons).all();
    return c.json({
      coupons: rows.map((coupon) => {
        const rates = db
          .select()
          .from(couponRates)
          .where(eq(couponRates.code, coupon.code))
          .all();
        const redemption = db
          .select()
          .from(couponRedemptions)
          .where(eq(couponRedemptions.code, coupon.code))
          .get();
        const redeemer = redemption
          ? findAccountById(db, redemption.accountId)
          : undefined;
        return {
          code: coupon.code,
          name: coupon.name,
          expiresAt: coupon.expiresAt.toISOString(),
          summary: describeRates(
            rates.map((rate) => ({
              modelId: rate.modelId === "*" ? null : rate.modelId,
              payBps: rate.payBps,
            })),
          ),
          redeemedBy: redeemer?.email ?? null,
        };
      }),
    });
  });

  routes.post("/coupons", requirePermission("coupons.create"), async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const code = typeof body.code === "string" ? body.code.trim() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const payBps = body.payBps;
      if (!name || name.length > 40)
        throw new ApiProblem(400, "invalid_request", "请填写券名称");
      if (
        !Number.isInteger(payBps) ||
        (payBps as number) <= 0 ||
        (payBps as number) > 10_000
      ) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "折扣须为 1 到 10000 的实付万分比",
        );
      }
      createCoupon(tx, {
        code,
        name,
        expiresAt: new Date(clock.now().getTime() + 180 * 24 * 60 * 60 * 1000),
        rates: [{ modelId: null, payBps: payBps as number }],
      });
      recordAudit(tx, clock, {
        actorAccountId: c.get("account").id,
        action: "coupon.create",
        targetType: "coupon",
        targetId: code.toUpperCase(),
        summary: `创建了优惠券 ${code.toUpperCase()}`,
      });
      return { status: 201, body: { code: code.toUpperCase(), name } };
    });
  });

  routes.get("/invoices", requirePermission("invoices.read"), (c) => {
    const applications = listAllInvoiceApplications(db).map((application) => {
      const account = findAccountById(db, application.accountId);
      return {
        applicationNo: application.applicationNo,
        amount: application.amount,
        status: application.status,
        statusLabel: application.statusLabel,
        taxStatus: application.taxStatus,
        taxLabel: application.taxLabel,
        reviewNote: application.reviewNote,
        accountEmail: account?.email ?? "",
        headerTitle: application.header.title,
        submittedAt: application.submittedAt,
      };
    });
    return c.json({ applications });
  });

  routes.post(
    "/invoices/:applicationNo/review",
    requirePermission("invoices.write"),
    async (c) => {
      const body = await readJsonObject(c);
      return idempotentWrite(c, deps, body, (tx) => {
        if (body.decision !== "accepted" && body.decision !== "rejected") {
          throw new ApiProblem(400, "invalid_request", "决定只能是受理或退回");
        }
        const note =
          typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
        const application = reviewInvoiceApplication(tx, clock, {
          applicationNo: c.req.param("applicationNo"),
          decision: body.decision,
          note,
        });
        recordAudit(tx, clock, {
          actorAccountId: c.get("account").id,
          action: "invoice.review",
          targetType: "invoice_application",
          targetId: application.applicationNo,
          summary: `${body.decision === "accepted" ? "受理" : "退回"}了开票申请 ${application.applicationNo}`,
        });
        return { status: 200, body: { application } };
      });
    },
  );

  routes.post(
    "/invoices/:applicationNo/tax-submit",
    requirePermission("invoices.write"),
    async (c) => {
      const applicationNo = c.req.param("applicationNo");
      const existing = listAllInvoiceApplications(db).find(
        (item) => item.applicationNo === applicationNo,
      );
      if (!existing)
        throw new ApiProblem(
          404,
          "invoice_application_not_found",
          "开票申请不存在",
        );
      if (existing.status !== "accepted") {
        throw new ApiProblem(
          409,
          "invoice_not_accepted",
          "请先受理申请，再提交税控",
        );
      }
      return runExternalEffect(
        c,
        deps,
        { applicationNo },
        async (providerKey) => {
          const current = listAllInvoiceApplications(db).find(
            (item) => item.applicationNo === applicationNo,
          );
          if (!current || current.status !== "accepted") {
            throw new ApiProblem(
              409,
              "invoice_not_accepted",
              "请先受理申请，再提交税控",
            );
          }
          if (current.taxStatus !== "not_issued") {
            return {
              status: 200,
              body: {
                application: current,
                message: "税控已经受理过这次申请",
              },
            };
          }
          const result = await services.taxInvoices.submit({
            applicationNo,
            amountE4: current.amount.amountE4,
            headerTitle: current.header.title,
            idempotencyKey: providerKey,
          });
          return {
            status: 200,
            apply(tx) {
              const application = recordTaxResult(tx, {
                applicationNo,
                taxStatus: result.taxStatus,
                taxProviderRef: result.providerRef,
              });
              recordAudit(tx, clock, {
                actorAccountId: c.get("account").id,
                action: "invoice.tax_submit",
                targetType: "invoice_application",
                targetId: applicationNo,
                summary: result.message,
              });
              return { application, message: result.message };
            },
            body: { message: result.message },
          };
        },
      );
    },
  );

  routes.get("/messages", requirePermission("messages.write"), (c) => {
    const sms = db
      .select()
      .from(smsOutbox)
      .orderBy(desc(smsOutbox.id))
      .limit(50)
      .all();
    return c.json({
      sms: sms.map((item) => ({
        id: item.id,
        recipient: item.recipient,
        body: item.body,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  });

  routes.post("/messages", requirePermission("messages.write"), async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const text = typeof body.body === "string" ? body.body.trim() : "";
      if (!title || !text || title.length > 80 || text.length > 1000) {
        throw new ApiProblem(400, "invalid_request", "请填写标题和正文");
      }
      if (
        !MESSAGE_CATEGORIES.includes(
          body.category as (typeof MESSAGE_CATEGORIES)[number],
        )
      ) {
        throw new ApiProblem(400, "invalid_request", "消息类别无效");
      }
      const category = body.category as (typeof MESSAGE_CATEGORIES)[number];
      const targets =
        body.audience === "developers"
          ? tx
              .select()
              .from(accounts)
              .where(eq(accounts.role, "developer"))
              .all()
          : [findAccountByUid(tx, String(body.accountUid ?? ""))].filter(
              (account): account is NonNullable<typeof account> =>
                account != null,
            );
      if (targets.length === 0)
        throw new ApiProblem(404, "account_not_found", "没有可投递的账户");
      for (const target of targets) {
        deliverMessage(tx, clock, {
          accountId: target.id,
          category,
          title,
          body: text,
        });
      }
      recordAudit(tx, clock, {
        actorAccountId: c.get("account").id,
        action: "message.send",
        targetType: "message",
        targetId:
          body.audience === "developers"
            ? "developers"
            : String(body.accountUid),
        summary: `发送了站内消息「${title}」`,
      });
      return {
        status: 201,
        body: {
          delivered: targets.length,
          channel: "in_app",
          recipients: targets.map((target) => ({
            uid: target.uid,
            email: target.email,
          })),
        },
      };
    });
  });

  routes.post(
    "/messages/sms",
    requirePermission("messages.write"),
    async (c) => {
      const body = await readJsonObject(c);
      const email = parseEmail(body.email);
      const text = typeof body.body === "string" ? body.body.trim() : "";
      if (!email || !text || text.length > 300) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "请填写收件邮箱和短信正文",
        );
      }
      if (services.sms.mode() === "not_configured") {
        throw new ApiProblem(
          503,
          "sms_not_configured",
          "短信连接器尚未配置完整",
        );
      }
      return runExternalEffect(
        c,
        deps,
        { email, body: text },
        async (providerKey) => {
          const result = await services.sms.send({
            to: email,
            body: text,
            idempotencyKey: providerKey,
          });
          return {
            status: 200,
            apply(tx) {
              if (result.delivered === "sandbox") {
                tx.insert(smsOutbox)
                  .values({
                    recipient: email,
                    body: text,
                    createdAt: clock.now(),
                  })
                  .run();
              }
              recordAudit(tx, clock, {
                actorAccountId: c.get("account").id,
                action: "sms.send",
                targetType: "sms",
                targetId: email,
                summary: result.message,
              });
            },
            body: result,
          };
        },
      );
    },
  );

  routes.get("/calls", requirePermission("audit.read"), (c) => {
    const rows = listRecentCalls(db);
    return c.json({
      calls: rows.map((call) => {
        const account = findAccountById(db, call.accountId);
        return {
          id: call.publicId,
          accountEmail: account?.email ?? "",
          modelId: call.modelId,
          modelName: call.modelName,
          status: call.status,
          servedModelId: call.servedModelId,
          routeLabel: call.routeLabel,
          attemptCount: call.attemptCount,
          fallbackUsed: call.fallbackUsed,
          latencyMs: call.latencyMs,
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          charge: toMoney(call.chargeE4),
          errorCode: call.errorCode,
          startedAt: call.startedAt.toISOString(),
          finishedAt: call.finishedAt?.toISOString() ?? null,
        };
      }),
    });
  });

  routes.get("/error-logs", requirePermission("audit.read"), (c) =>
    c.json({
      logs: listErrorLogs(db).map((log) => ({
        id: log.id,
        createdAt: log.createdAt.toISOString(),
        source: log.source,
        code: log.code,
        message: log.message,
        callId: log.callPublicId,
        httpStatus: log.httpStatus,
      })),
    }),
  );

  routes.get("/audit", requirePermission("audit.read"), (c) =>
    c.json({
      events: listAudit(db).map((event) => ({
        id: event.id,
        createdAt: event.createdAt.toISOString(),
        action: event.action,
        targetType: event.targetType,
        targetId: event.targetId,
        summary: event.summary,
        actorUid: event.actorAccountId
          ? (findAccountById(db, event.actorAccountId)?.uid ?? null)
          : null,
      })),
    }),
  );

  routes.get("/monitoring", requirePermission("audit.read"), async (c) => {
    const gateway = await readStatus();
    return c.json({
      ...monitoringSnapshot(db, clock),
      gateway,
      upstreams: upstreamPresence(catalog),
      adapters: describeAdapters(process.env, services),
    });
  });

  routes.get("/staff", requirePermission("admins.write"), (c) =>
    c.json({
      staff: db
        .select()
        .from(accounts)
        .all()
        .filter((account) => account.role !== "developer")
        .map((account) => ({
          uid: account.uid,
          email: account.email,
          displayName: account.displayName,
          role: account.role,
          governanceStatus: account.governanceStatus,
        })),
    }),
  );

  routes.post("/staff", requirePermission("admins.write"), async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const email = parseEmail(body.email);
      const displayName =
        typeof body.displayName === "string" ? body.displayName.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!email)
        throw new ApiProblem(400, "invalid_email", "请填写有效的邮箱地址");
      if (!displayName || displayName.length > 40)
        throw new ApiProblem(400, "invalid_request", "请填写展示名");
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw new ApiProblem(
          400,
          "weak_password",
          `密码至少 ${MIN_PASSWORD_LENGTH} 个字符`,
        );
      }
      if (password.length > MAX_PASSWORD_LENGTH) {
        throw new ApiProblem(
          400,
          "weak_password",
          `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符`,
        );
      }
      if (!STAFF.includes(body.role as AccountRole)) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "角色只能是 admin、operator 或 sales",
        );
      }
      if (findAccountByEmail(tx, email)) {
        throw new ApiProblem(
          409,
          "email_already_registered",
          "这个邮箱已经注册",
        );
      }
      const account = createAccount(tx, clock, {
        email,
        displayName,
        password,
        role: body.role as AccountRole,
      });
      recordAudit(tx, clock, {
        actorAccountId: c.get("account").id,
        action: "staff.create",
        targetType: "account",
        targetId: account.uid,
        summary: `创建了${account.role}账户 ${account.email}`,
      });
      return {
        status: 201,
        body: {
          staff: {
            uid: account.uid,
            email: account.email,
            role: account.role,
            displayName: account.displayName,
          },
        },
      };
    });
  });

  routes.get("/kyc", requirePermission("users.read"), (c) =>
    c.json({
      cases: db
        .select()
        .from(kycCases)
        .orderBy(desc(kycCases.id))
        .limit(50)
        .all()
        .map((item) => ({
          id: item.id,
          accountUid: findAccountById(db, item.accountId)?.uid ?? "",
          status: item.status,
          provider: item.provider,
          message: item.message,
          createdAt: item.createdAt.toISOString(),
        })),
    }),
  );

  return routes;
}
