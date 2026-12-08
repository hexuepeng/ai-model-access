import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { recordError } from "../audit";
import type { AppDeps } from "../app";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  beginCall,
  completeCall,
  estimateCharge,
  failCall,
  type Usage,
} from "../calls";
import { findAccountById } from "../accounts";
import {
  assertWithinQuota,
  resolveRouteChain,
  takeRateSlot,
} from "../control-plane";
import { GatewayRejectedError } from "../gateway";
import { ApiProblem, readJsonObject } from "../http";
import { identifyPlatformKey } from "../keys";

/** How long the platform waits for one gateway attempt before giving up on that hop. */
const CALL_TIMEOUT_MS = 120_000;

// The control plane owns routing, credentials, and the token cap.
const ALLOWED_CHAT_FIELDS = [
  "messages",
  "temperature",
  "top_p",
  "stop",
  "presence_penalty",
  "frequency_penalty",
  "logit_bias",
  "user",
  "seed",
  "response_format",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "logprobs",
  "top_logprobs",
] as const;

/** OpenAI-style error bodies, so existing client libraries can read them. */
function errorBody(status: number, code: string, message: string) {
  const type =
    status === 401
      ? "authentication_error"
      : status === 402
        ? "insufficient_balance"
        : status === 429
          ? "rate_limit_error"
          : status >= 500
            ? "api_error"
            : "invalid_request_error";
  return { error: { message, type, code } };
}

function readUsage(answer: Record<string, unknown>): Usage | undefined {
  const usage = answer.usage as
    { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
  const inputTokens = usage?.prompt_tokens;
  const outputTokens = usage?.completion_tokens;
  const whole = (value: unknown): value is number =>
    Number.isSafeInteger(value) && (value as number) >= 0;
  return whole(inputTokens) && whole(outputTokens)
    ? { inputTokens, outputTokens }
    : undefined;
}

function retryable(error: unknown): boolean {
  if ((error as Error)?.name === "TimeoutError") return true;
  if (error instanceof GatewayRejectedError)
    return error.status >= 500 || error.status === 429;
  return true;
}

/**
 * The developer-facing, OpenAI-compatible entry: authenticate the 平台密钥, hold the
 * estimate, forward through the 推理网关, then settle on the reported 用量 or release.
 * Routing, rate limit, and fallback live in the control plane, not in LiteLLM defaults.
 */
export function v1Routes({
  database,
  clock,
  gateway,
  catalog,
}: Required<AppDeps>) {
  const routes = new Hono();
  const { db } = database;

  routes.onError((error, c) => {
    if (error instanceof ApiProblem) {
      for (const [name, value] of Object.entries(error.headers)) {
        c.header(name, value);
      }
      return c.json(
        errorBody(error.status, error.code, error.message),
        error.status,
      );
    }
    console.error(error);
    return c.json(errorBody(500, "internal_error", "服务器内部错误"), 500);
  });

  routes.use(
    "/chat/completions",
    bodyLimit({
      maxSize: 2 * 1024 * 1024,
      onError: (c) =>
        c.json(errorBody(413, "payload_too_large", "请求体超过大小限制"), 413),
    }),
  );

  routes.post("/chat/completions", async (c) => {
    const secret =
      c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const identity = identifyPlatformKey(db, secret);
    if (identity.status === "invalid") {
      throw new ApiProblem(401, "invalid_api_key", "API 密钥无效");
    }
    if (identity.status === "disabled") {
      throw new ApiProblem(401, "api_key_disabled", "API 密钥已停用");
    }
    const account = findAccountById(db, identity.accountId);
    if (!account || account.governanceStatus === "suspended") {
      recordError(db, clock, {
        source: "api",
        code: "account_suspended",
        message: "账户已停用，调用被拒绝",
        accountId: identity.accountId,
        httpStatus: 403,
      });
      throw new ApiProblem(403, "account_suspended", "账户已停用");
    }

    const body = await readJsonObject(c);
    if (body.n !== undefined && body.n !== 1) {
      throw new ApiProblem(400, "invalid_request", "当前仅支持 n = 1");
    }
    const model = catalog.models.find((entry) => entry.id === body.model);
    if (!model) {
      throw new ApiProblem(
        404,
        "model_not_found",
        "模型不存在：请使用模型目录里的调用标识",
      );
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      throw new ApiProblem(400, "invalid_request", "messages 必须是非空数组");
    }
    if (body.stream && !model.supportsStreaming) {
      throw new ApiProblem(
        400,
        "streaming_not_supported",
        "该模型不支持流式调用，请去掉 stream 参数",
      );
    }
    const requested =
      body.max_tokens ??
      body.max_completion_tokens ??
      DEFAULT_MAX_OUTPUT_TOKENS;
    if (!Number.isSafeInteger(requested) || (requested as number) <= 0) {
      throw new ApiProblem(400, "invalid_request", "max_tokens 必须是正整数");
    }
    const maxTokens = Math.min(requested as number, model.contextWindow);
    const estimateE4 = estimateCharge(model, body.messages, maxTokens);
    const chain = resolveRouteChain(db, model.id, account.routeTier);
    if (chain.length === 0) {
      recordError(db, clock, {
        source: "api",
        code: "model_disabled",
        message: "模型已在控制面停用",
        accountId: account.id,
        httpStatus: 403,
      });
      throw new ApiProblem(403, "model_disabled", "该模型已停用");
    }
    try {
      assertWithinQuota(db, clock, account, estimateE4);
      takeRateSlot(db, clock, account);
    } catch (error) {
      if (error instanceof ApiProblem) {
        recordError(db, clock, {
          source: "api",
          code: error.code,
          message: error.message,
          accountId: account.id,
          httpStatus: error.status,
        });
      }
      throw error;
    }

    let call;
    try {
      call = beginCall(db, clock, {
        accountId: identity.accountId,
        keyId: identity.key.id,
        model,
        estimateE4,
      });
    } catch (error) {
      if (error instanceof ApiProblem) {
        recordError(db, clock, {
          source: "api",
          code: error.code,
          message: error.message,
          accountId: account.id,
          httpStatus: error.status,
        });
      }
      throw error;
    }
    c.header("x-call-id", call.publicId);

    const forwarded: Record<string, unknown> = {};
    for (const field of ALLOWED_CHAT_FIELDS) {
      if (body[field] !== undefined) forwarded[field] = body[field];
    }
    const clientGone = c.req.raw.signal;
    let answer: Record<string, unknown> | undefined;
    let servedModelId = model.id;
    let routeLabel = chain[0]!.label;
    let attempts = 0;
    let lastError: unknown;

    const fail = (
      status: ContentfulStatusCode,
      code: string,
      message: string,
    ) => {
      failCall(db, clock, {
        callId: call.publicId,
        errorCode: code,
        servedModelId,
        routeLabel,
        attemptCount: Math.max(attempts, 1),
        fallbackUsed: attempts > 1,
      });
      recordError(db, clock, {
        source: "gateway",
        code,
        message,
        callPublicId: call.publicId,
        accountId: account.id,
        httpStatus: status,
      });
      return c.json(errorBody(status, code, message), status);
    };

    for (const hop of chain) {
      attempts += 1;
      servedModelId = hop.upstreamModelId;
      routeLabel = hop.label;
      try {
        answer = await gateway.chatCompletion(
          {
            ...forwarded,
            model: hop.upstreamModelId,
            max_tokens: maxTokens,
            stream: false,
          },
          AbortSignal.any([clientGone, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
        );
      } catch (error) {
        lastError = error;
        if (clientGone.aborted)
          return fail(408, "client_cancelled", "调用已被客户端取消");
        const timedOut = (error as Error)?.name === "TimeoutError";
        const more = attempts < chain.length && retryable(error);
        if (more) {
          recordError(db, clock, {
            source: "gateway",
            code: timedOut ? "upstream_timeout" : "upstream_error",
            message: "本跳上游失败，控制面改走下一条路由",
            callPublicId: call.publicId,
            accountId: account.id,
            httpStatus: timedOut ? 504 : 502,
          });
          continue;
        }
        if (timedOut)
          return fail(504, "upstream_timeout", "模型响应超时，本次调用未扣费");
        console.error(
          `call ${call.publicId} failed at the gateway:`,
          (error as Error)?.message,
        );
        return fail(
          502,
          "upstream_error",
          "模型服务暂时不可用，本次调用未扣费",
        );
      }
      if (!readUsage(answer)) {
        lastError = new Error("usage missing");
        if (attempts < chain.length) {
          recordError(db, clock, {
            source: "gateway",
            code: "upstream_usage_missing",
            message: "本跳没有返回用量，控制面改走下一条路由",
            callPublicId: call.publicId,
            accountId: account.id,
            httpStatus: 502,
          });
          answer = undefined;
          continue;
        }
        return fail(
          502,
          "upstream_usage_missing",
          "模型未返回用量，无法计费，本次调用未扣费",
        );
      }
      break;
    }

    if (!answer) {
      console.error(
        `call ${call.publicId} failed at the gateway:`,
        (lastError as Error)?.message,
      );
      return fail(502, "upstream_error", "模型服务暂时不可用，本次调用未扣费");
    }
    const usage = readUsage(answer);
    if (!usage) {
      return fail(
        502,
        "upstream_usage_missing",
        "模型未返回用量，无法计费，本次调用未扣费",
      );
    }
    const closed = completeCall(db, clock, {
      callId: call.publicId,
      usage,
      servedModelId,
      routeLabel,
      attemptCount: attempts,
      fallbackUsed: attempts > 1,
    });
    if (closed.status !== "succeeded") {
      return c.json(
        errorBody(
          504,
          "call_timed_out",
          "调用超时，预占已释放，本次调用未扣费",
        ),
        504,
      );
    }
    return c.json(answer);
  });

  return routes;
}
