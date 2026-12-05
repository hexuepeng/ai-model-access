# 接口说明

控制台与平台服务端之间的接口。随工单逐步补充；当前版本见 `GET /healthz`。

## 约定

- 路径以 `/api` 开头，请求与响应都是 JSON，字段用 camelCase。
- 除登录外都需要会话：登录成功后服务端下发 HttpOnly cookie `ama_session`。
- 出错时返回对应的 HTTP 状态码和 `{ "error": { "code": "...", "message": "..." } }`。
- 金额：响应里是 `{ "amountE4": 整数, "display": "两位小数" }`，其中 `amountE4` = 元 × 10000；请求里用元的十进制字符串（如 `"100.50"`），超过四位小数时四舍五入到万分之一元。
- 时间是 ISO 8601 字符串（UTC）。

## 幂等键

会改变账本的写请求，以及其它不可重复的写请求，必须带请求头 `Idempotency-Key`（不超过 255 个字符）。下文标了「幂等」的接口都适用。

- 缺少请求头：`400 idempotency_key_required`，不执行。
- 同一调用方用同一个键重放同一个请求：返回首次的结果（状态码与响应体相同），并带响应头 `Idempotency-Replayed: true`；不会产生第二次效果。
- 同一个键用于另一个接口，或请求体不同：`409 idempotency_key_conflict`，不执行。
- 幂等键按调用方隔离，不同账户用相同的键互不影响。
- **保留窗口是 24 小时**：从首次成功起 24 小时内保证按上面的规则重放；过了窗口，这个键视同没用过。
- 被拒绝的请求（校验失败等）不占用幂等键，修正后可以用同一个键重试。

## 账户与会话

| 接口 | 说明 |
|---|---|
| `POST /api/auth/login` | `{ email, password }` → `{ account }`；失败 `401 invalid_credentials` |
| `POST /api/auth/logout` | 结束当前会话，`204` |
| `POST /api/auth/verification-codes` | `{ email, purpose: "register" \| "reset" }` → `{ cooldownSeconds: 60, expiresInMinutes: 10 }`，向该邮箱发送 6 位验证码。同一邮箱同一用途 60 秒内只能发一次，否则 `429 verification_code_cooldown`（带 `Retry-After`）。注册用途下邮箱已注册时 `409 email_already_registered`；重置用途下邮箱未注册时照常返回成功但不发信 |
| `POST /api/auth/register` | `{ email, password, code }` → `201 { account }` 并登录。密码至少 8 个字符（`400 weak_password`）；验证码错误、过期、已用过或连续输错 5 次：`400 invalid_verification_code` |
| `POST /api/auth/password-reset` | `{ email, code, newPassword }` → `204`。新密码生效，旧密码失效，该账户已有的会话全部失效 |
| `GET /api/account` | `{ uid, email, displayName, status }` |

## 钱包与账本

| 接口 | 说明 |
|---|---|
| `GET /api/wallet` | `{ currency: "CNY", balance, hold, available }`，可用 = 余额 − 预占 |
| `GET /api/ledger/entries` | 本账户的全部流水，按发生顺序。每笔含 `action`、`amount`、动作前后的余额与预占（`balanceBefore` / `balanceAfter` / `holdBefore` / `holdAfter`）、`ref`（引起它的对象）、`createdAt` |

流水只追加，没有修改或删除流水的接口。`action` 是五种账本动作之一：

| `action` | 对钱包的影响 | `amount` 的含义 |
|---|---|---|
| `credit` 入账 | 余额增加，预占不变 | 入账金额 |
| `reserve` 调用预占 | 预占增加，余额不变。可用不足时被拒绝（`402 insufficient_available`），不写流水 | 预占金额 |
| `settle` 结算 | 撤掉该调用的预占，余额减少。实际费用高于预占时，超出部分从可用再扣，扣到可用为零为止 | 实际从余额扣掉的金额；没扣到的部分在 `shortfall`（缺口）里 |
| `release` 释放 | 撤掉该调用的预占，余额不变 | 归还的预占金额 |
| `refund` 退款 | 余额减少，只能动未被预占的部分 | 退款金额 |

一次调用至多预占一次、结算或释放一次。预占、结算、释放由平台在处理调用时执行，没有面向开发者的接口；退款只有运营命令能触发。

## 充值单（模拟充值）

练习环境的充值是模拟充值：不收取真实资金，但确认后账本真实入账。

| 接口 | 说明 |
|---|---|
| `GET /api/topup-orders` | 本账户的充值单 |
| `POST /api/topup-orders`（幂等） | `{ amount: "100.50" }` → `201 { order }`，状态 `pending`。金额必须大于 0 且不超过 1,000,000 元，否则 `400 invalid_amount` |
| `POST /api/topup-orders/{orderNo}/confirm`（幂等） | 确认模拟支付 → `{ order, wallet }`：订单变为 `succeeded`，账本追加一笔入账。已成功的订单再次确认不会二次入账 |

| `POST /api/topup-orders/{orderNo}/close`（幂等） | 关闭待支付的充值单 → `{ order }`，状态变为 `closed`。已关闭的单不能再确认支付（`409 topup_order_not_payable`）；只有待支付的单可以关闭（否则 `409 topup_order_not_closable`） |

充值单 `{ orderNo, amount, status, createdAt, paidAt }`。单号以 `SIM` 开头。状态：`pending` 待支付、`succeeded` 成功、`closed` 已关闭、`failed` 失败、`refunded` 已退款。

## 平台密钥

| 接口 | 说明 |
|---|---|
| `GET /api/keys?search=` | 本账户的密钥；`search` 按名称过滤（不区分大小写） |
| `POST /api/keys`（幂等） | `{ name }` → `201 { key, secret }`。`secret` 是完整明文，**只在这一次响应里出现**；平台只保存它的不可逆摘要和掩码。用同一个幂等键重放时返回同一把密钥 `{ key }`，不再包含明文，也不会签发第二把 |
| `PATCH /api/keys/{id}` | `{ enabled: true \| false }` → `{ key }`，停用或重新启用 |
| `DELETE /api/keys/{id}` | 删除，`204`。删除后不可恢复 |

密钥 `{ id, name, mask, status, createdAt, modelScope, rateLimit, expiresAt }`。`status` 为 `enabled` 或 `disabled`。切片 A 不设单把密钥的限额：`modelScope` 与 `rateLimit` 固定为 `platform_default`，`expiresAt` 为 `null`（长期有效）。

明文丢失后无法找回，只能删除后重新签发。

## 模型目录与运行状态

| 接口 | 说明 |
|---|---|
| `GET /api/models` | 模型目录。每个模型：`id`（调用标识）、`displayName`、`provider`、`type` / `typeLabel`、`capabilities`、`contextWindow`、`supportsStreaming`、`billingSource`、`callable`（推理网关此刻能否路由它）、`listPrice` |
| `GET /api/status` | 运行状态：`status` 为 `operational`（全部模型可调用）、`degraded`（部分不可调用）或 `down`（推理网关不可达）；另有 `gateway.reachable`、每个模型的 `callable`、`checkedAt`。结果最多缓存 5 秒 |

目录价 `listPrice` 是人民币单价：`{ unit: "per_million_tokens", input, output }`，即每百万输入 / 输出 Token 的价格。目录里没有配置的价格项（峰时/闲时、缓存等）不会出现。

练习目录的模型都不支持流式（`supportsStreaming: false`）。

## 调用模型（OpenAI 兼容）

开发者用平台密钥调用模型的入口。它不在 `/api` 下，也不使用会话。

```
POST /v1/chat/completions
Authorization: Bearer <平台密钥明文>
Content-Type: application/json

{ "model": "<调用标识>", "messages": [{ "role": "user", "content": "你好" }], "max_tokens": 256 }
```

成功时原样返回模型的应答（OpenAI chat completion 格式，含 `choices` 与 `usage`），并带响应头 `x-call-id`。其它 OpenAI 参数（如 `temperature`）会转给模型。练习目录的模型不支持流式，`stream: true` 会被拒绝。

**计费：先预占、后结算。**

1. 发起时按预估费用做调用预占；可用余额不足则拒绝，不会调用模型。
2. 预估故意偏高：输入按「消息 JSON 的 UTF-8 字节数」计 Token（任何分词结果都不会比字节数多），输出按 `max_tokens` 计。没有给 `max_tokens` 时平台按 4096 处理并以此限制模型输出；给出的值超过模型上下文窗口时按上下文窗口处理。
3. 模型应答后按它报告的用量结算：实际费用 = 输入 Token × 输入目录价 + 输出 Token × 输出目录价（目录价按每百万 Token 计）。只在最终金额上舍入一次，四舍五入到 0.0001 元。多预占的部分回到可用。
4. 模型报错、超时（120 秒）、客户端中途取消，或应答里没有用量：预占全额释放，不扣费。调用进程意外中断时，悬挂超过 5 分钟的预占会被自动释放。

错误体是 OpenAI 风格的 `{ "error": { "message", "type", "code" } }`：

| 状态码 | `code` | 含义 |
|---|---|---|
| 401 | `invalid_api_key` / `api_key_disabled` | 密钥无效、已删除，或已停用 |
| 400 | `invalid_request` / `streaming_not_supported` | 请求体不合法；该模型不支持流式 |
| 404 | `model_not_found` | 调用标识不在模型目录里 |
| 402 | `insufficient_available` | 可用余额不足以预占 |
| 502 | `upstream_error` / `upstream_usage_missing` | 模型服务不可用，或没有返回用量。未扣费 |
| 504 | `upstream_timeout` / `call_timed_out` | 超时。未扣费 |

| 接口 | 说明 |
|---|---|
| `GET /api/calls` | 本账户的调用记录（需要会话）。每条：`id`、`status`（`pending` / `succeeded` / `failed`）、`model`、`key`（名称与掩码）、`inputTokens`、`outputTokens`、调用时的 `listPrice`、`discount`、`charge`（实际费用）、`settled`（结算实际从余额扣掉的金额）、`shortfall`（缺口）、`errorCode`、`startedAt`、`finishedAt`、`ledgerRef`（对应流水的 `ref`） |
