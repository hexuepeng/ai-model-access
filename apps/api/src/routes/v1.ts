import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppDeps } from "../app";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  beginCall,
  completeCall,
  estimateCharge,
  failCall,
  type Usage,
} from "../calls";
import { ApiProblem, readJsonObject } from "../http";
import { identifyPlatformKey } from "../keys";

/** How long the platform waits for the gateway before giving up on a call. */
const CALL_TIMEOUT_MS = 120_000;

/** OpenAI-style error bodies, so existing client libraries can read them. */
function errorBody(status: number, code: string, message: string) {
  const type =
    status === 401
      ? "authentication_error"
      : status === 402
        ? "insufficient_balance"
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

/**
 * The developer-facing, OpenAI-compatible entry: authenticate the 平台密钥, hold the
 * estimate, forward through the 推理网关, then settle on the reported 用量 or release.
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
      return c.json(
        errorBody(error.status, error.code, error.message),
        error.status,
      );
    }
    console.error(error);
    return c.json(errorBody(500, "internal_error", "服务器内部错误"), 500);
  });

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

    const body = await readJsonObject(c);
    const model = catalog.models.find((entry) => entry.id === body.model);
    if (!model)
      throw new ApiProblem(
        404,
        "model_not_found",
        "模型不存在：请使用模型目录里的调用标识",
      );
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

    const call = beginCall(db, clock, {
      accountId: identity.accountId,
      keyId: identity.key.id,
      model,
      estimateE4: estimateCharge(model, body.messages, maxTokens),
    });
    c.header("x-call-id", call.publicId);
    const fail = (
      status: ContentfulStatusCode,
      code: string,
      message: string,
    ) => {
      failCall(db, clock, { callId: call.publicId, errorCode: code });
      return c.json(errorBody(status, code, message), status);
    };

    const { max_completion_tokens: _unused, ...forwarded } = body;
    const clientGone = c.req.raw.signal;
    let answer: Record<string, unknown>;
    try {
      answer = await gateway.chatCompletion(
        { ...forwarded, max_tokens: maxTokens, stream: false },
        AbortSignal.any([clientGone, AbortSignal.timeout(CALL_TIMEOUT_MS)]),
      );
    } catch (error) {
      if (clientGone.aborted)
        return fail(408, "client_cancelled", "调用已被客户端取消");
      if ((error as Error)?.name === "TimeoutError") {
        return fail(504, "upstream_timeout", "模型响应超时，本次调用未扣费");
      }
      // The gateway's own words may quote upstream details, so they go to the log, not the caller.
      console.error(
        `call ${call.publicId} failed at the gateway:`,
        (error as Error)?.message,
      );
      return fail(502, "upstream_error", "模型服务暂时不可用，本次调用未扣费");
    }

    const usage = readUsage(answer);
    if (!usage)
      return fail(
        502,
        "upstream_usage_missing",
        "模型未返回用量，无法计费，本次调用未扣费",
      );
    const closed = completeCall(db, clock, { callId: call.publicId, usage });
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
