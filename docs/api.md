# 接口说明

控制台与平台服务端之间的接口。版本见仓库 `package.json`。`GET /healthz` 只返回 `{ "status": "ok" }`，不包含版本号。

## 约定

- 路径以 `/api` 开头，请求与响应都是 JSON，字段用 camelCase。
- 登录成功后服务端下发 HttpOnly、`SameSite=Lax` 的 cookie `ama_session`。请求本身是 https，或连接来自受信任代理且 `X-Forwarded-Proto` 的最后一个值是 `https` 时，cookie 带 `Secure`。直接连到 API 时，客户端自己写的转发头不生效。受信任代理是 `127.0.0.1`、`::1`，以及 `TRUSTED_PROXIES` 里的地址。下文没有写明公开的 `/api` 接口都需要这个会话。公开的还有 `GET /healthz`、`GET /api/catalog`，以及支付和汇款通知。
- 每个响应都带 `Strict-Transport-Security`、`Content-Security-Policy`、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy` 和 `Permissions-Policy`。控制台页面的同样一组头见[运营配置](operator-setup.md#反向代理与安全响应头)。
- `/api` 请求体上限为 256 KiB，`POST /v1/chat/completions` 上限为 2 MiB。超限返回 413。浏览器标为不同来源的控制台写请求返回 403，支付通知走各自的校验。
- 公开健康检查与公开模型目录以外的响应设置 `Cache-Control: no-store`。
- 出错时返回对应的 HTTP 状态码和 `{ "error": { "code": "...", "message": "..." } }`。
- 金额：响应里是 `{ "amountE4": 整数, "display": "两位小数" }`，其中 `amountE4` = 元 × 10000；请求里用元的十进制字符串（如 `"100.50"`），超过四位小数时四舍五入到万分之一元。
- 时间是 ISO 8601 字符串（UTC）。
- 登录、账户及推理等非公开 API 响应带 `Cache-Control: no-store`；代理不应覆盖此策略。HTTPS 由入口代理终止时，在 API 进程启用 `SESSION_COOKIE_SECURE=true`。
- `/api` 请求体最多 256 KiB，`/v1/chat/completions` 最多 2 MiB，超过时返回 `413 payload_too_large`。除回调外，浏览器发来的跨来源写请求（包括同站不同来源）返回 `403 cross_origin_write`；非浏览器客户端不需要发送 Fetch Metadata。

## 幂等键

会改变账本的写请求，以及其它不可重复的写请求，必须带请求头 `Idempotency-Key`（不超过 255 个字符）。下文标了「幂等」的接口都适用。

- 缺少请求头：`400 idempotency_key_required`，不执行。
- 同一调用方用同一个键重放同一个请求：返回首次的结果（状态码与响应体相同），并带响应头 `Idempotency-Replayed: true`；不会产生第二次效果。
- 同一个键用于另一个接口，或请求体不同：`409 idempotency_key_conflict`，不执行。
- 幂等键按调用方隔离，不同账户用相同的键互不影响。
- **保留窗口是 24 小时**：从首次成功起 24 小时内保证按上面的规则重放；过了窗口，这个键视同没用过。
- 被拒绝的请求（校验失败等）不占用幂等键，修正后可以用同一个键重试。
- 会调用外部连接器的写请求先占住幂等键，再把由该键派生的稳定标识交给连接器。同一个键的并发重放得到 `409 idempotency_in_progress`，不会再发起一次外部调用；完成后的重放仍返回第一次的结果。

## 账户与会话

| 接口 | 说明 |
|---|---|
| `POST /api/auth/login` | `{ email, password }` → `{ account }`。邮箱或密码不正确时 `401 invalid_credentials`，不说明邮箱是否存在。同一邮箱 15 分钟内失败达到 5 次后 `429 login_rate_limited`（带 `Retry-After`），此期间正确密码也不登录；成功登录后失败计数清零。密码超过 128 个字符时同样是 `401`，且不计入失败次数 |
| `POST /api/auth/logout` | 结束当前会话，`204` |
| `POST /api/auth/verification-codes` | `{ email, purpose: "register" \| "reset" }` → `{ cooldownSeconds: 60, expiresInMinutes: 10 }`。成功时的响应不区分邮箱是否已注册。新注册和已注册邮箱的重置会发送 6 位验证码。注册用途下邮箱已注册时不发送可用验证码，只向该邮箱发一封不含验证码的提示。重置用途下邮箱未注册时不发信。两种情况都计入 60 秒冷却：同一邮箱同一用途 60 秒内再请求得到 `429 verification_code_cooldown`（带 `Retry-After`）。同一来源地址每小时最多 30 次，超出为 `429 rate_limited` |
| `POST /api/auth/register` | `{ email, password, code }` → `201 { account }` 并登录。密码为 8 到 128 个字符，否则 `400 weak_password`。验证码错误、过期、已用过、连续输错 5 次，或邮箱已经注册：`400 invalid_verification_code`（不说明是哪一种）。同一来源地址每小时最多 20 次提交，超出为 `429 rate_limited` |
| `POST /api/auth/password-reset` | `{ email, code, newPassword }` → `204`。新密码为 8 到 128 个字符，生效后旧密码失效，该账户已有的会话全部失效 |
| `GET /api/account` | `{ uid, email, displayName, status, role }`。`status` 为 `active` 或 `suspended`；`role` 为 `developer`、`admin`、`operator` 或 `sales`。停用账户无法登录 |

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

`GET /api/catalog` 是公开接口，供帮助页列出练习目录。每个模型只有 `id`、`displayName` 和 `type`，没有上游地址、密钥或目录价。需要登录后的完整目录走 `GET /api/models`。

| 接口 | 说明 |
|---|---|
| `GET /api/catalog` | 公开。练习目录的 `id`、`displayName`、`type` |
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
| 402 | `insufficient_available` / `quota_exceeded` | 可用余额不足以预占，或已达到账户月度配额。未开始调用 |
| 403 | `account_suspended` / `model_disabled` | 账户已停用，或该模型已在控制面关闭 |
| 429 | `rate_limited` | 超过每分钟调用上限。响应带 `Retry-After`。未开始调用 |
| 502 | `upstream_error` / `upstream_usage_missing` | 模型服务不可用，或没有返回用量。未扣费 |
| 504 | `upstream_timeout` / `call_timed_out` | 超时。未扣费 |

控制面在转发前做鉴权、配额和限流。一个模型可以有多条启用路由，按账户的路由层级和优先级排序；当前一跳返回 5xx、429 或不可达时，改走下一跳。都失败才释放预占。成功时仍按开发者请求的目录模型计价。调用日志、错误日志和审计留痕在管理后台查看。

## 沙箱支付与对公汇款

练习环境的模拟充值不变。另外两条路径在通知核对通过后走同一笔入账，且同一充值单最多入账一次：

| 接口 | 说明 |
|---|---|
| `POST /api/topup-orders/{orderNo}/sandbox-payment`（幂等） | 打开支付沙箱。响应含一次性 `sandboxToken` |
| `POST /api/topup-orders/{orderNo}/sandbox-remittance`（幂等） | 打开汇款沙箱。收款账户未定，不核对银行流水 |
| `POST /api/webhooks/payments/sandbox` | `{ orderNo, providerRef, status, amountE4, token }`。`token` 必须与沙箱受理时一致，金额必须与充值单一致 |
| `POST /api/webhooks/remittance/sandbox` | 同上，对应汇款沙箱 |
| `POST /api/topup-orders/{orderNo}/provider-payment`（幂等） | 仅当 `PAYMENT_PROVIDER=http` 且连接器参数完整。否则 `503 payment_not_configured` |
| `POST /api/webhooks/payments/http` | 原始 body 的 HMAC-SHA256（十六进制）放在 `X-Ama-Signature`，密钥为 `PAYMENT_WEBHOOK_SECRET`；连接器须已启用，且受理记录的渠道、充值单、受理号及金额须与通知一致 |
| `POST /api/webhooks/remittance/http` | 同上，给汇款连接器；没有相应的本地汇款受理记录时不入账 |

HTTP 连接器创建受理号时，平台 `POST {PAYMENT_HTTP_URL}/intents`，正文 `{ orderNo, amountE4, currency: "CNY", accountUid }`，期望 `{ providerRef, clientPayload }`。汇款连接器是 `POST {REMITTANCE_HTTP_URL}/claims`。

成功通知才入账。重复通知返回 `credited: false`，不会第二次入账。

## 其它外部连接器

| 接口 | 说明 |
|---|---|
| `GET /api/account/kyc` | 当前账户的核验记录。未配置 HTTP 时 `connected` 为 false |
| `POST /api/account/kyc` | 再记一次尝试，不收集证件。未配置 `KYC_PROVIDER=http` 时，第一次为 `pending`，之后为 `rejected`。文案带「练习/测试」，不是正式实名结论 |
| `POST /api/auth/wechat/start` | 未配置微信开放平台参数时 `{ status: "not_connected", authorizeUrl: null }`。参数齐全时只返回授权地址，不完成换票 |
| `POST /api/admin/messages/sms` | `{ email, body }`。默认写入练习短信发件箱；`SMS_PROVIDER=http` 时转给 `SMS_HTTP_URL` |

税控由管理端 `POST /api/admin/invoices/{applicationNo}/tax-submit` 调用。未配置 HTTP 时走练习沙箱：抬头含「练习」或「测试」则记录申请并保持 `not_issued`，否则拒绝记录。两种结果都带「练习/测试」，都不会变成税控确认，平台不生成票面。配置 `TAX_INVOICE_PROVIDER=http` 后，连接器可返回 `submitted_external` 或 `confirmed`。

## 管理后台

路径都在 `/api/admin` 下，需要已登录的 `admin`、`operator` 或 `sales`。未登录是 `401 unauthenticated`，开发者得到 `403 forbidden`。浏览器里的 `/admin` 仍是运营登录页，不由这些接口拦截。写操作除特别说明外都要 `Idempotency-Key`。

| 权限 | 谁有 | 用来做什么 |
|---|---|---|
| `billing.read` | 管理员、运营、销售 | 运营概览、账单与毛利 |
| `billing.write` | 管理员、运营 | 预留 |
| `users.read` / `users.write` | 读：含销售；写：管理员与运营 | 用户状态、配额、路由层级、密钥启停 |
| `models.read` / `models.write` | 读：含销售；写：管理员与运营 | 模型开关、上游成本、降级路由 |
| `coupons.create` | 含销售 | 创建 `PRAC-` 兑换码 |
| `invoices.read` / `invoices.write` | 读：含销售；写：管理员与运营 | 查看申请、受理或退回、提交税控 |
| `messages.write` | 含销售 | 站内消息与练习短信 |
| `audit.read` | 管理员、运营 | 调用日志、错误日志、监控、审计 |
| `admins.write` | 仅管理员 | 创建运营账号 |

| 接口 | 说明 |
|---|---|
| `GET /api/admin/me` | 当前角色和权限 |
| `GET /api/admin/overview` | 已结算消费、估算毛利、开发者数、网关状态、各连接器状态 |
| `GET /api/admin/users` | 用户列表。`PATCH /api/admin/users/{uid}`（幂等）更新 `governanceStatus`、`monthlyQuota`（元字符串或 `null`）、`rpmLimit`、`routeTier` |
| `GET /api/admin/keys` | 掩码列表。`PATCH /api/admin/keys/{id}` 传 `{ enabled }` |
| `GET /api/admin/routes` | 模型、上游是否已配置（不含密钥）、成本、路由 |
| `POST /api/admin/routes`（幂等） | `{ modelId, upstreamModelId, label, tier, priority, enabled }`。两端都必须是目录里的调用标识 |
| `PATCH /api/admin/models/{id}` | `{ enabled }` 和/或 `{ costInput, costOutput }`（元 / 百万 Token） |
| `GET /api/admin/billing` | 按模型汇总收入、成本和毛利 |
| `GET /api/admin/coupons` / `POST /api/admin/coupons`（幂等） | 列表；创建 `{ code, name, payBps }` |
| `GET /api/admin/invoices` | 全部开票申请，含开发者邮箱 |
| `POST /api/admin/invoices/{applicationNo}/review`（幂等） | `{ decision: "accepted" \| "rejected", note }` |
| `POST /api/admin/messages`（幂等） | `{ audience: "developers" }` 或 `{ accountUid }`，加 `category`、`title`、`body` |
| `GET /api/admin/calls` | 调用日志 |
| `GET /api/admin/error-logs` | 错误日志。正文是平台自己的说明，不含上游响应 |
| `GET /api/admin/audit` | 审计留痕 |
| `GET /api/admin/monitoring` | 近 24 小时调用、延迟、上游配置情况 |
| `GET /api/admin/staff` / `POST /api/admin/staff`（幂等） | 运营账号。创建 `{ email, displayName, password, role }` |

默认每分钟 120 次调用，可用 `rpmLimit` 覆盖。月度配额按 Asia/Shanghai 的自然月、已结算费用加上进行中的预占计算；`null` 表示不限。未填写上游成本时，毛利按目录价的 50% 估算，并在响应里标明 `estimate`。

| 接口 | 说明 |
|---|---|
| `GET /api/calls` | 本账户的调用记录（需要会话）。每条：`id`、`status`（`pending` / `succeeded` / `failed`）、`model`、`key`（名称与掩码）、`inputTokens`、`outputTokens`、调用时的 `listPrice`、`discount`、`charge`（实际费用）、`settled`（结算实际从余额扣掉的金额）、`shortfall`（缺口）、`errorCode`、`startedAt`、`finishedAt`、`ledgerRef`（对应流水的 `ref`） |

## 练习沙箱与管理边界

- 模拟充值和支付沙箱使用支付 Adapter 的沙箱模式，汇款沙箱使用汇款 Adapter 的沙箱模式。对应 Adapter 未处于沙箱模式时，开启、确认和沙箱通知按入口返回 403（`sandbox_disabled`），不产生入账。HTTP 通知仅在对应 HTTP 连接器启用时接收。
- 修改后台人员账号或其平台密钥需要 `admins.write`。停用账号时同步清除已有会话。
- 对话推理仅向网关转发公开对话参数。模型路由、最大输出和流式状态由平台控制。每次调用只支持一条补全，`n` 省略或为 `1`，其他值返回 400。未支持的字段忽略。
