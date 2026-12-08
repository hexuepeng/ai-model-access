import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { findAccountByUid } from "./accounts";
import type { Clock } from "./app";
import type { Database } from "./db";
import { ApiProblem } from "./http";
import type { PaymentEvent } from "./payments";
import {
  practiceKycDecision,
  practiceSmsSend,
  practiceTaxSubmit,
} from "./practice-sandbox";
import { kycCases } from "./schema";

export interface PaymentIntent {
  provider: string;
  providerRef: string;
  clientPayload: Record<string, unknown>;
}

export interface TaxSubmitResult {
  taxStatus: "not_issued" | "submitted_external" | "confirmed";
  providerRef: string | null;
  message: string;
}

export interface KycStartResult {
  status: "not_connected" | "pending" | "verified" | "rejected";
  message: string;
}

export interface PaymentProvider {
  readonly id: string;
  mode(): "sandbox" | "http" | "not_configured";
  configured(): boolean;
  createIntent(input: {
    orderNo: string;
    amountE4: number;
    accountUid: string;
    idempotencyKey: string;
  }): Promise<PaymentIntent>;
  parseWebhook(headers: Headers, rawBody: string): PaymentEvent;
}

export interface RemittanceProvider {
  readonly id: string;
  mode(): "sandbox" | "http" | "not_configured";
  configured(): boolean;
  createIntent(input: {
    orderNo: string;
    amountE4: number;
    accountUid: string;
    idempotencyKey: string;
  }): Promise<PaymentIntent>;
  parseWebhook(headers: Headers, rawBody: string): PaymentEvent;
}

export interface TaxInvoiceProvider {
  readonly id: string;
  mode(): "unconfigured" | "http";
  configured(): boolean;
  submit(input: {
    applicationNo: string;
    amountE4: number;
    headerTitle: string;
    idempotencyKey: string;
  }): Promise<TaxSubmitResult>;
}

export interface KycProvider {
  readonly id: string;
  mode(): "unconfigured" | "http";
  configured(): boolean;
  start(input: { accountUid: string }): Promise<KycStartResult>;
}

export interface SmsProvider {
  readonly id: string;
  mode(): "sandbox" | "http" | "not_configured";
  configured(): boolean;
  send(input: { to: string; body: string; idempotencyKey: string }): Promise<{
    delivered: "sandbox" | "http";
    message: string;
  }>;
}

export interface WechatLoginProvider {
  readonly id: string;
  mode(): "not_connected" | "configured_pending";
  configured(): boolean;
  start(): {
    status: "not_connected" | "configured_pending";
    authorizeUrl: string | null;
    message: string;
  };
}

export interface ExternalServices {
  payments: PaymentProvider;
  remittance: RemittanceProvider;
  taxInvoices: TaxInvoiceProvider;
  kyc: KycProvider;
  sms: SmsProvider;
  wechatLogin: WechatLoginProvider;
}

export interface AdapterStatus {
  id: string;
  label: string;
  mode: string;
  message: string;
}

type Env = Record<string, string | undefined>;

function filled(...values: Array<string | undefined>): boolean {
  return values.every((value) => Boolean(value && value.trim()));
}

async function postJson(
  url: string,
  token: string,
  body: unknown,
  idempotencyKey?: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiProblem(502, "adapter_unreachable", "外部服务没有响应");
  }
  const payload = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!response.ok || !payload) {
    throw new ApiProblem(502, "adapter_rejected", "外部服务拒绝了这次请求");
  }
  return payload;
}

function signedEvent(
  secret: string,
  headers: Headers,
  rawBody: string,
): PaymentEvent {
  const provided = headers.get("x-ama-signature") ?? "";
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new ApiProblem(
      401,
      "invalid_webhook_signature",
      "支付通知签名无法核对",
    );
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBody);
  } catch {
    throw new ApiProblem(400, "invalid_webhook", "支付通知格式无效");
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw new ApiProblem(400, "invalid_webhook", "支付通知格式无效");
  }
  const body = decoded as Record<string, unknown>;
  const orderNo = typeof body.orderNo === "string" ? body.orderNo : "";
  const providerRef =
    typeof body.providerRef === "string" ? body.providerRef : "";
  const status =
    body.status === "succeeded" || body.status === "failed" ? body.status : "";
  const amountE4 = body.amountE4;
  if (!orderNo || !providerRef || !status || typeof amountE4 !== "number") {
    throw new ApiProblem(400, "invalid_webhook", "支付通知缺少必要字段");
  }
  return { orderNo, providerRef, status, amountE4 };
}

function httpPayments(env: Env, id: string): PaymentProvider {
  const url = env.PAYMENT_HTTP_URL ?? "";
  const token = env.PAYMENT_HTTP_TOKEN ?? "";
  const secret = env.PAYMENT_WEBHOOK_SECRET ?? "";
  const ready = filled(url, token, secret);
  return {
    id,
    mode: () =>
      env.PAYMENT_PROVIDER === "http"
        ? ready
          ? "http"
          : "not_configured"
        : "sandbox",
    configured: () => ready,
    async createIntent(input) {
      if (!ready) {
        throw new ApiProblem(
          503,
          "payment_not_configured",
          "HTTP 支付连接器尚未配置完整",
        );
      }
      const payload = await postJson(
        `${url.replace(/\/+$/, "")}/intents`,
        token,
        {
          orderNo: input.orderNo,
          amountE4: input.amountE4,
          currency: "CNY",
          accountUid: input.accountUid,
        },
        input.idempotencyKey,
      );
      const providerRef = payload.providerRef;
      if (typeof providerRef !== "string" || !providerRef) {
        throw new ApiProblem(
          502,
          "adapter_rejected",
          "支付连接器没有返回受理号",
        );
      }
      const clientPayload =
        payload.clientPayload !== null &&
        typeof payload.clientPayload === "object" &&
        !Array.isArray(payload.clientPayload)
          ? (payload.clientPayload as Record<string, unknown>)
          : {};
      return { provider: id, providerRef, clientPayload };
    },
    parseWebhook(headers, rawBody) {
      if (!secret) {
        throw new ApiProblem(
          503,
          "payment_not_configured",
          "支付通知密钥尚未配置",
        );
      }
      return signedEvent(secret, headers, rawBody);
    },
  };
}

function httpRemittance(env: Env): RemittanceProvider {
  const url = env.REMITTANCE_HTTP_URL ?? "";
  const token = env.REMITTANCE_HTTP_TOKEN ?? "";
  const secret = env.PAYMENT_WEBHOOK_SECRET ?? "";
  const ready =
    env.REMITTANCE_PROVIDER === "http" && filled(url, token, secret);
  return {
    id: "remittance",
    mode: () =>
      env.REMITTANCE_PROVIDER === "http"
        ? ready
          ? "http"
          : "not_configured"
        : "sandbox",
    configured: () => ready,
    async createIntent(input) {
      if (!ready) {
        throw new ApiProblem(
          503,
          "remittance_not_configured",
          "对公汇款连接器尚未配置完整",
        );
      }
      const { idempotencyKey, ...claim } = input;
      const payload = await postJson(
        `${url.replace(/\/+$/, "")}/claims`,
        token,
        claim,
        idempotencyKey,
      );
      const providerRef = payload.providerRef;
      if (typeof providerRef !== "string" || !providerRef) {
        throw new ApiProblem(
          502,
          "adapter_rejected",
          "汇款连接器没有返回受理号",
        );
      }
      return { provider: "remittance-http", providerRef, clientPayload: {} };
    },
    parseWebhook(headers, rawBody) {
      if (!secret) {
        throw new ApiProblem(
          503,
          "remittance_not_configured",
          "汇款通知密钥尚未配置",
        );
      }
      return signedEvent(secret, headers, rawBody);
    },
  };
}

function taxProvider(env: Env): TaxInvoiceProvider {
  const url = env.TAX_INVOICE_HTTP_URL ?? "";
  const token = env.TAX_INVOICE_HTTP_TOKEN ?? "";
  const ready = env.TAX_INVOICE_PROVIDER === "http" && filled(url, token);
  return {
    id: "tax-invoice",
    mode: () => (ready ? "http" : "unconfigured"),
    configured: () => ready,
    async submit(input) {
      if (!ready) return practiceTaxSubmit(input);
      const { idempotencyKey, ...application } = input;
      const payload = await postJson(url, token, application, idempotencyKey);
      const status = payload.taxStatus;
      const taxStatus =
        status === "confirmed" || status === "submitted_external"
          ? status
          : "not_issued";
      const providerRef =
        typeof payload.providerRef === "string" ? payload.providerRef : null;
      return {
        taxStatus,
        providerRef,
        message:
          taxStatus === "confirmed"
            ? "税控连接器确认已处理。平台不自行生成票面。"
            : taxStatus === "submitted_external"
              ? "已交给税控连接器，尚未确认出票。"
              : "税控连接器没有确认出票。",
      };
    },
  };
}

function kycProvider(env: Env, database: Database): KycProvider {
  const url = env.KYC_HTTP_URL ?? "";
  const token = env.KYC_HTTP_TOKEN ?? "";
  const ready = env.KYC_PROVIDER === "http" && filled(url, token);
  return {
    id: "kyc",
    mode: () => (ready ? "http" : "unconfigured"),
    configured: () => ready,
    async start(input) {
      if (!ready) {
        const account = findAccountByUid(database.db, input.accountUid);
        const prior = account
          ? database.db
              .select({ id: kycCases.id })
              .from(kycCases)
              .where(eq(kycCases.accountId, account.id))
              .all().length
          : 0;
        return practiceKycDecision(prior);
      }
      const payload = await postJson(url, token, input);
      const status = payload.status;
      if (
        status === "verified" ||
        status === "rejected" ||
        status === "pending"
      ) {
        return {
          status,
          message:
            status === "verified"
              ? "核验连接器返回通过。"
              : status === "rejected"
                ? "核验连接器返回未通过。"
                : "核验连接器已受理，结果未定。",
        };
      }
      return { status: "pending", message: "核验连接器没有返回明确结果。" };
    },
  };
}

function smsProvider(env: Env): SmsProvider {
  const url = env.SMS_HTTP_URL ?? "";
  const token = env.SMS_HTTP_TOKEN ?? "";
  const wantHttp = env.SMS_PROVIDER === "http";
  const ready = wantHttp && filled(url, token);
  return {
    id: "sms",
    mode: () => (wantHttp ? (ready ? "http" : "not_configured") : "sandbox"),
    configured: () => !wantHttp || ready,
    async send(input) {
      if (wantHttp && !ready) {
        throw new ApiProblem(
          503,
          "sms_not_configured",
          "短信连接器尚未配置完整",
        );
      }
      if (wantHttp) {
        const { idempotencyKey, ...message } = input;
        await postJson(url, token, message, idempotencyKey);
        return { delivered: "http", message: "已提交短信连接器" };
      }
      return practiceSmsSend();
    },
  };
}

function wechatLogin(env: Env): WechatLoginProvider {
  const appId = env.WECHAT_OPEN_APP_ID ?? "";
  const secret = env.WECHAT_OPEN_APP_SECRET ?? "";
  const redirect = env.WECHAT_OPEN_REDIRECT_URI ?? "";
  const ready = filled(appId, secret, redirect);
  return {
    id: "wechat-login",
    mode: () => (ready ? "configured_pending" : "not_connected"),
    configured: () => ready,
    start() {
      if (!ready) {
        return {
          status: "not_connected",
          authorizeUrl: null,
          message: "微信登录尚未接通。请使用邮箱登录。",
        };
      }
      const authorizeUrl = `https://open.weixin.qq.com/connect/qrconnect?appid=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&scope=snsapi_login`;
      return {
        status: "configured_pending",
        authorizeUrl,
        message:
          "已配置微信开放平台参数。本构建不完成授权码换票，登录仍走邮箱。",
      };
    },
  };
}

export function createExternalServices(
  env: Env,
  database: Database,
  clock: Clock,
): ExternalServices {
  return {
    payments: httpPayments(env, "payments"),
    remittance: httpRemittance(env),
    taxInvoices: taxProvider(env),
    kyc: kycProvider(env, database),
    sms: smsProvider(env),
    wechatLogin: wechatLogin(env),
  };
}

export function describeAdapters(
  env: Env,
  services: ExternalServices,
): AdapterStatus[] {
  const wechatPay = filled(
    env.WECHAT_PAY_MCH_ID,
    env.WECHAT_PAY_APP_ID,
    env.WECHAT_PAY_API_V3_KEY,
    env.WECHAT_PAY_MCH_SERIAL,
  );
  const wechatNotify = Boolean(env.WECHAT_PAY_NOTIFY_URL?.trim());
  return [
    {
      id: "payments",
      label: "支付",
      mode: services.payments.mode(),
      message:
        services.payments.mode() === "http"
          ? "HTTP 支付连接器已配置。入账仍以通知核对后的账本动作为准。"
          : services.payments.mode() === "not_configured"
            ? "PAYMENT_PROVIDER=http，但地址、令牌或通知密钥不完整。"
            : "练习沙箱。通知核对通过后真实入账，不向微信或银行扣款。",
    },
    {
      id: "wechat-pay",
      label: "微信支付",
      mode: wechatPay ? "credentials_present" : "not_configured",
      message: wechatPay
        ? `商户参数已填写${wechatNotify ? "，通知地址已填写" : "，通知地址未填写"}。本构建不直接调用微信支付，请通过 HTTP 支付连接器接入。`
        : "未配置微信支付商户参数。",
    },
    {
      id: "remittance",
      label: "对公汇款",
      mode: services.remittance.mode(),
      message:
        services.remittance.mode() === "http"
          ? "对公汇款连接器已配置。认领入账走同一账本钩子。"
          : services.remittance.mode() === "not_configured"
            ? "REMITTANCE_PROVIDER=http，但连接器参数不完整。"
            : "练习沙箱可凭回执入账。没有银行流水自动认领，收款账户显示为待定。",
    },
    {
      id: "tax-invoice",
      label: "税控发票",
      mode: services.taxInvoices.mode(),
      message:
        services.taxInvoices.mode() === "http"
          ? "税控连接器已配置。未收到确认前不会显示为已出票。"
          : "练习沙箱只记录带「练习/测试」标记的申请，并保持未出票。不会出具税务发票。",
    },
    {
      id: "kyc",
      label: "实名核验",
      mode: services.kyc.mode(),
      message:
        services.kyc.mode() === "http"
          ? "核验连接器已配置。平台不自行宣布认证通过。"
          : "练习沙箱只记录尝试。第一次为待处理，再次尝试为拒绝，都不是正式实名结论。",
    },
    {
      id: "sms",
      label: "短信",
      mode: services.sms.mode(),
      message:
        services.sms.mode() === "http"
          ? "短信连接器已配置。"
          : services.sms.mode() === "not_configured"
            ? "SMS_PROVIDER=http，但地址或令牌不完整。"
            : "练习短信写入本地发件箱，不真实发送。",
    },
    {
      id: "wechat-login",
      label: "微信登录",
      mode: services.wechatLogin.mode(),
      message: services.wechatLogin.start().message,
    },
  ];
}

/** Environment variables the external-service layer reads. Kept in sync with `.env.example`. */
export const ADAPTER_ENV_VARS = [
  "PAYMENT_PROVIDER",
  "PAYMENT_HTTP_URL",
  "PAYMENT_HTTP_TOKEN",
  "PAYMENT_WEBHOOK_SECRET",
  "WECHAT_PAY_MCH_ID",
  "WECHAT_PAY_APP_ID",
  "WECHAT_PAY_API_V3_KEY",
  "WECHAT_PAY_MCH_SERIAL",
  "WECHAT_PAY_NOTIFY_URL",
  "REMITTANCE_PROVIDER",
  "REMITTANCE_HTTP_URL",
  "REMITTANCE_HTTP_TOKEN",
  "TAX_INVOICE_PROVIDER",
  "TAX_INVOICE_HTTP_URL",
  "TAX_INVOICE_HTTP_TOKEN",
  "KYC_PROVIDER",
  "KYC_HTTP_URL",
  "KYC_HTTP_TOKEN",
  "SMS_PROVIDER",
  "SMS_HTTP_URL",
  "SMS_HTTP_TOKEN",
  "WECHAT_OPEN_APP_ID",
  "WECHAT_OPEN_APP_SECRET",
  "WECHAT_OPEN_REDIRECT_URI",
] as const;
