import type { Catalog } from "@ama/catalog";
import { parseYuan, priceTokens } from "@ama/money";
import { findAccountByEmail } from "../accounts";
import { recordAudit, recordError } from "../audit";
import type { Clock } from "../app";
import { beginCall, completeCall, failCall } from "../calls";
import { createCoupon, redeemCoupon } from "../coupons";
import type { Database } from "../db";
import { createInvoiceHeader } from "../invoice-headers";
import {
  invoiceSummary,
  recordTaxResult,
  reviewInvoiceApplication,
  submitInvoiceApplication,
} from "../invoice-applications";
import {
  applyPaymentEvent,
  issueSandboxIntent,
  parseSandboxWebhook,
} from "../payments";
import {
  PRACTICE_MARK,
  practiceKycDecision,
  practiceSmsSend,
  practiceTaxSubmit,
} from "../practice-sandbox";
import { kycCases, smsOutbox } from "../schema";
import { createTopupOrder } from "../topups";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A redeemed, already-expired discount. It does not change today's settlement. */
export const PRACTICE_REDEEMED_COUPON = {
  code: "PRAC-2026-HIST80",
  name: "练习/测试八折",
  payBps: 8000,
} as const;

/** An expired code the fixture tries once, so the failure is a real redemption refusal. */
export const PRACTICE_EXPIRED_COUPON = {
  code: "PRAC-2026-GONE",
  name: "练习/测试过期券",
  payBps: 8500,
} as const;

export const PRACTICE_SANDBOX_TOPUPS = {
  paymentOk: "10.00",
  paymentFail: "8.00",
  remittanceOk: "5.00",
  remittanceFail: "6.00",
} as const;

export const PRACTICE_INVOICE = {
  headerTitle: "练习/测试 · 个人样例",
  email: "billing@practice.example",
  acceptedYuan: "1.00",
  rejectedYuan: "2.00",
} as const;

/**
 * Sample invoice amounts that fit the settled spend. The preferred pair is ¥1 accepted
 * and ¥2 rejected. A smaller catalog still loads: the accepted sample leaves at least
 * one amount unit, and the rejected sample uses only what is left at submit time.
 * One unit of spend becomes a rejected sample only, so the quota stays usable.
 */
export function practiceInvoiceSampleAmounts(availableE4: number): {
  acceptedE4: number;
  rejectedE4: number;
} {
  if (availableE4 <= 0) return { acceptedE4: 0, rejectedE4: 0 };
  if (availableE4 === 1) return { acceptedE4: 0, rejectedE4: 1 };
  const preferredAccepted = parseYuan(PRACTICE_INVOICE.acceptedYuan);
  const preferredRejected = parseYuan(PRACTICE_INVOICE.rejectedYuan);
  if (availableE4 > preferredAccepted + preferredRejected) {
    return {
      acceptedE4: preferredAccepted,
      rejectedE4: preferredRejected,
    };
  }
  const acceptedE4 = Math.min(preferredAccepted, availableE4 - 1);
  return {
    acceptedE4,
    rejectedE4: Math.min(preferredRejected, availableE4 - acceptedE4),
  };
}

export const PRACTICE_SMS_BODY =
  "练习/测试：短信沙箱样例，没有真实发送" as const;

export interface PracticeSandboxOrders {
  paymentOk: string;
  paymentFail: string;
  remittanceOk: string;
  remittanceFail: string;
}

/**
 * Opens four pending top-ups that the fixture later settles through the sandbox
 * webhook. Insert them before the leftover 待支付 order so that order stays newest.
 */
export function createPracticeSandboxOrders(
  database: Database,
  clock: Clock,
  accountId: number,
): PracticeSandboxOrders {
  const { db } = database;
  const at = (days: number): Clock => ({
    now: () => new Date(clock.now().getTime() - days * DAY_MS),
  });
  const open = (days: number, amount: string) =>
    createTopupOrder(db, at(days), {
      accountId,
      amountE4: parseYuan(amount),
    }).orderNo;
  return {
    paymentOk: open(8, PRACTICE_SANDBOX_TOPUPS.paymentOk),
    paymentFail: open(7, PRACTICE_SANDBOX_TOPUPS.paymentFail),
    remittanceOk: open(6, PRACTICE_SANDBOX_TOPUPS.remittanceOk),
    remittanceFail: open(4, PRACTICE_SANDBOX_TOPUPS.remittanceFail),
  };
}

function notifySandbox(
  database: Database,
  clock: Clock,
  input: {
    accountId: number;
    orderNo: string;
    provider: string;
    status: "succeeded" | "failed";
    title: string;
    failureMessage: string;
  },
): void {
  const { db } = database;
  const intent = issueSandboxIntent(db, clock, {
    accountId: input.accountId,
    orderNo: input.orderNo,
    provider: input.provider,
  });
  const event = parseSandboxWebhook(
    db,
    {
      orderNo: intent.orderNo,
      providerRef: intent.providerRef,
      token: intent.sandboxToken,
      status: input.status,
      amountE4: intent.amountE4,
    },
    input.provider,
  );
  applyPaymentEvent(db, clock, {
    ...event,
    provider: input.provider,
    notifyTitle: input.title,
  });
  if (input.status === "failed") {
    recordError(db, clock, {
      source: input.provider,
      code: "payment_failed",
      message: input.failureMessage,
      accountId: input.accountId,
    });
  }
}

/**
 * Success and failure samples for the funded practice account. Balances only move
 * through ledger credits, settlements, and releases. The empty account is never passed here.
 */
export function enrichPracticeAccount(
  database: Database,
  clock: Clock,
  input: {
    accountId: number;
    keyId: number;
    catalog?: Catalog;
    sandboxOrders: PracticeSandboxOrders;
  },
): void {
  const { db } = database;
  const at = (days: number): Clock => ({
    now: () => new Date(clock.now().getTime() - days * DAY_MS),
  });
  const lite = input.catalog?.models.find(
    (model) => model.id === "ama-chat-lite",
  );

  createCoupon(db, {
    code: PRACTICE_REDEEMED_COUPON.code,
    name: PRACTICE_REDEEMED_COUPON.name,
    expiresAt: at(5).now(),
    rates: [{ modelId: null, payBps: PRACTICE_REDEEMED_COUPON.payBps }],
  });
  const redeemed = redeemCoupon(db, at(20), {
    accountId: input.accountId,
    code: PRACTICE_REDEEMED_COUPON.code,
  });
  if (!redeemed.ok) {
    throw new Error("practice coupon sample could not be redeemed");
  }

  if (lite) {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 };
    const discounted = beginCall(db, at(14), {
      accountId: input.accountId,
      keyId: input.keyId,
      model: lite,
      estimateE4: priceTokens({ ...usage, ...lite.listPrice }, "up"),
    });
    completeCall(db, at(14), {
      callId: discounted.publicId,
      usage,
      routeLabel: PRACTICE_MARK,
    });

    const failedUsage = { inputTokens: 1_000, outputTokens: 0 };
    const failed = beginCall(db, at(0), {
      accountId: input.accountId,
      keyId: input.keyId,
      model: lite,
      estimateE4: priceTokens({ ...failedUsage, ...lite.listPrice }, "up"),
    });
    failCall(db, at(0), {
      callId: failed.publicId,
      errorCode: "upstream_error",
      routeLabel: PRACTICE_MARK,
    });
    recordError(db, at(0), {
      source: "gateway",
      code: "upstream_error",
      message: "练习/测试：模型服务暂时不可用，本次调用未扣费",
      callPublicId: failed.publicId,
      accountId: input.accountId,
      httpStatus: 502,
    });
  }

  notifySandbox(database, at(8), {
    accountId: input.accountId,
    orderNo: input.sandboxOrders.paymentOk,
    provider: "sandbox-payment",
    status: "succeeded",
    title: "练习/测试：沙箱支付已入账",
    failureMessage: "",
  });
  notifySandbox(database, at(7), {
    accountId: input.accountId,
    orderNo: input.sandboxOrders.paymentFail,
    provider: "sandbox-payment",
    status: "failed",
    title: "练习/测试：沙箱支付未入账",
    failureMessage: "练习/测试：沙箱支付通知失败，未入账。",
  });
  notifySandbox(database, at(6), {
    accountId: input.accountId,
    orderNo: input.sandboxOrders.remittanceOk,
    provider: "remittance-sandbox",
    status: "succeeded",
    title: "练习/测试：沙箱汇款已入账",
    failureMessage: "",
  });
  notifySandbox(database, at(4), {
    accountId: input.accountId,
    orderNo: input.sandboxOrders.remittanceFail,
    provider: "remittance-sandbox",
    status: "failed",
    title: "练习/测试：沙箱汇款未入账",
    failureMessage: "练习/测试：沙箱汇款通知失败，未入账。",
  });

  const available = invoiceSummary(db, input.accountId).available.amountE4;
  const sample = practiceInvoiceSampleAmounts(available);
  if (sample.acceptedE4 > 0 || sample.rejectedE4 > 0) {
    const header = createInvoiceHeader(db, at(3), {
      accountId: input.accountId,
      draft: {
        kind: "personal",
        title: PRACTICE_INVOICE.headerTitle,
        taxId: null,
        addressPhone: null,
        bankAccount: null,
        email: PRACTICE_INVOICE.email,
        isDefault: true,
      },
    });
    const admin = findAccountByEmail(db, "admin@practice.example");
    if (sample.acceptedE4 > 0) {
      const accepted = submitInvoiceApplication(db, at(3), {
        accountId: input.accountId,
        headerId: header.id,
        amountE4: sample.acceptedE4,
      });
      reviewInvoiceApplication(db, at(2), {
        applicationNo: accepted.applicationNo,
        decision: "accepted",
        note: "练习/测试：受理样例，不是税务发票",
      });
      const tax = practiceTaxSubmit({
        applicationNo: accepted.applicationNo,
        headerTitle: accepted.header.title,
      });
      recordTaxResult(db, {
        applicationNo: accepted.applicationNo,
        taxStatus: tax.taxStatus,
        taxProviderRef: tax.providerRef,
      });
      recordAudit(db, at(2), {
        actorAccountId: admin?.id ?? null,
        action: "invoice.tax_submit",
        targetType: "invoice_application",
        targetId: accepted.applicationNo,
        summary: tax.message,
      });
    }
    if (sample.rejectedE4 > 0) {
      const rejected = submitInvoiceApplication(db, at(1), {
        accountId: input.accountId,
        headerId: header.id,
        amountE4: sample.rejectedE4,
      });
      reviewInvoiceApplication(db, at(1), {
        applicationNo: rejected.applicationNo,
        decision: "rejected",
        note: "练习/测试：退回样例，不是税务发票",
      });
    }
  }

  for (const prior of [0, 1]) {
    const result = practiceKycDecision(prior);
    db.insert(kycCases)
      .values({
        accountId: input.accountId,
        status: result.status,
        provider: "unconfigured",
        message: result.message,
        createdAt: at(prior === 0 ? 2 : 1).now(),
      })
      .run();
  }

  const sms = practiceSmsSend();
  if (sms.delivered === "sandbox") {
    db.insert(smsOutbox)
      .values({
        recipient: "demo@practice.example",
        body: PRACTICE_SMS_BODY,
        createdAt: at(1).now(),
      })
      .run();
  }

  createCoupon(db, {
    code: PRACTICE_EXPIRED_COUPON.code,
    name: PRACTICE_EXPIRED_COUPON.name,
    expiresAt: at(1).now(),
    rates: [{ modelId: null, payBps: PRACTICE_EXPIRED_COUPON.payBps }],
  });
  const expired = redeemCoupon(db, clock, {
    accountId: input.accountId,
    code: PRACTICE_EXPIRED_COUPON.code,
  });
  if (expired.ok) {
    throw new Error("expired practice coupon sample was redeemed");
  }
}
