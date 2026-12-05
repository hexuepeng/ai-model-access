import { createServer, type IncomingMessage, type Server } from "node:http";

/**
 * A local stand-in for an upstream model provider, speaking just enough of the OpenAI
 * chat-completions protocol for LiteLLM to route to it. It lets the practice catalog be
 * called without any 供应商密钥. Replies are deterministic; nothing here is a real model.
 */
export interface MockUpstream {
  url: string;
  /** What LiteLLM actually sent: the upstream model name and the key it authenticated with. */
  seen: { model: string; authorization: string | undefined }[];
  close(): Promise<void>;
}

interface ChatMessage {
  role?: string;
  content?: unknown;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

async function readJson(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const parsed: unknown = JSON.parse(
    Buffer.concat(chunks).toString("utf8") || "{}",
  );
  return parsed !== null && typeof parsed === "object"
    ? (parsed as Record<string, unknown>)
    : {};
}

/** A message containing `mock-delay-ms=<n>` makes the mock answer that much later (at most a minute). */
function requestedDelayMs(body: Record<string, unknown>): number {
  const messages = Array.isArray(body.messages)
    ? (body.messages as ChatMessage[])
    : [];
  const marker = /mock-delay-ms=(\d+)/.exec(
    messages.map((message) => textOf(message.content)).join(" "),
  );
  return marker ? Math.min(Number(marker[1]), 60_000) : 0;
}

function completion(body: Record<string, unknown>) {
  const messages = Array.isArray(body.messages)
    ? (body.messages as ChatMessage[])
    : [];
  const lastUser = messages.findLast((message) => message.role === "user");
  const reply = `（模拟上游回复）已收到：${textOf(lastUser?.content).slice(0, 200)}`;
  // One token per character: crude, but stable, so the same request always costs the same.
  const promptTokens = messages.reduce(
    (sum, message) => sum + textOf(message.content).length,
    0,
  );
  return {
    id: `mockcmpl-${Date.now().toString(36)}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: String(body.model ?? "mock"),
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: reply },
        finish_reason: "stop",
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: reply.length,
      total_tokens: promptTokens + reply.length,
    },
  };
}

export function startMockUpstream(port = 0): Promise<MockUpstream> {
  const seen: MockUpstream["seen"] = [];
  const server: Server = createServer(async (request, response) => {
    const send = (status: number, payload: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(payload));
    };
    try {
      if (
        request.method === "POST" &&
        request.url?.endsWith("/chat/completions")
      ) {
        const body = await readJson(request);
        seen.push({
          model: String(body.model),
          authorization: request.headers.authorization,
        });
        if (body.stream) {
          return send(400, {
            error: {
              message: "the mock upstream does not stream",
              type: "invalid_request_error",
            },
          });
        }
        await new Promise((wait) => setTimeout(wait, requestedDelayMs(body)));
        return send(200, completion(body));
      }
      return send(404, {
        error: { message: "not found", type: "invalid_request_error" },
      });
    } catch {
      return send(400, {
        error: { message: "malformed request", type: "invalid_request_error" },
      });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const boundPort =
        typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://127.0.0.1:${boundPort}/v1`,
        seen,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
