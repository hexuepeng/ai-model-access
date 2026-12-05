# ai-model-access

「AI 模型接入平台（暂名）」：面向开发者的模型调用与预付费控制台。

这是一个**练习项目**，不是真实商业化上线：正式品牌、法律主体与收款商户均未确定，充值是模拟充值，不收取真实资金。

切片 A 已交付。后端覆盖登录、钱包与账本、模拟充值、平台密钥、模型目录、运行状态，以及经 LiteLLM 的按量计费调用。未登录首页可以注册和重置密码（练习环境不真实发信，验证码用 `pnpm ops outbox <邮箱>` 查看）。控制台九页都已接通：概览、模型市场、API 密钥、用量与账单、充值、发票、优惠券、消息、账户设置。帮助打开我方 `/docs`。微信支付、对公汇款、税务发票和真实实名认证仍是标明未接通的占位。

## 运行

需要 Node.js 22、pnpm 10，以及 Python 3.12（含 venv 模块）。推理网关 LiteLLM Proxy 是 Python 程序，版本固定在 `apps/gateway/requirements.txt`。先运行 `pnpm gateway:prepare` 装进 `apps/gateway/.venv`；`pnpm dev` 在启动本机网关前会自己做这一步。启动命令本身不会安装或升级 Python 依赖。

```bash
pnpm install
pnpm fixtures:load   # 创建两个练习账户；打印随机生成的密码和有数据账户的平台密钥明文（都只显示一次）
pnpm dev             # 启动 API（:8787）、控制台开发服务器（:5173）、推理网关 LiteLLM Proxy（:4000）与本地 mock 上游
```

`pnpm dev` 会自动创建 SQLite 数据库文件（默认 `data/app.sqlite`）并应用迁移，不需要另外启动数据库。不需要任何供应商密钥：练习目录的两个对话模型默认由本地 mock 上游应答。接真实上游是运营配置，见 [`docs/operator-setup.md`](docs/operator-setup.md)。

根目录的 `Dockerfile` 与 `docker-compose.yml` 只是本地练习镜像的底稿。CI 不构建这张镜像，也不把它推送到任何仓库。

| 命令 | 作用 |
|---|---|
| `pnpm gateway:prepare` | 按固定版本准备 LiteLLM 虚拟环境（不含 `litellm-enterprise`）。`pnpm dev` 和 `pnpm test` 会调用它 |
| `pnpm dev` | 一条命令启动 API、控制台与本机推理网关 |
| `pnpm build` | 生成控制台静态文件，并生成可响应 `/healthz` 的 API 包 |
| `pnpm test` | 一条命令跑全部自动化检查：格式、类型、所有测试。CI 在每个 PR 上运行同一条命令 |
| `pnpm fixtures:load` | 加载练习夹具。重复执行不会改动任何数据 |
| `pnpm fixtures:reset` | 重建数据库并重新加载夹具，回到刚加载的状态。API 运行期间也可以执行 |
| `pnpm ops <命令>` | 运营命令。`pnpm ops outbox <邮箱>` 查看本地发件箱里的验证码邮件；`pnpm ops slow-call` 发起一次慢调用，期间钱包里能看到预占；`pnpm ops ledger-demo` 逐步演示预占 → 结算、预占 → 释放并打印钱包三量；`pnpm ops refund-topup <单号>` 对成功的充值单做模拟退款；`pnpm ops coupon-create` 创建 `PRAC-` 兑换码；`pnpm ops coupon-unlock <邮箱>` 解除兑换锁定；`pnpm ops message-send <邮箱> <类别> <标题> <正文>` 投递站内消息 |
| `pnpm gateway:smoke` | 运营冒烟：经推理网关对目录里每个对话模型各发一次请求 |
| `pnpm format` | 修正代码格式 |

启动后用浏览器打开 <http://localhost:5173>，用下面的练习账户登录控制台。

### 练习账户

| 账户 | 邮箱 | 展示名 |
|---|---|---|
| 有数据账户 | `demo@practice.example` | 练习开发者 |
| 空态账户 | `empty@practice.example` | 空态开发者 |

密码只用于练习环境，不写入仓库。设置环境变量 `FIXTURE_ACCOUNT_PASSWORD` 可以指定密码；不设置时由 `pnpm fixtures:load` 随机生成并打印一次。在控制台里改过密码之后，带上同一个 `FIXTURE_ACCOUNT_PASSWORD` 运行 `pnpm fixtures:reset`，练习账户会回到这个初始密码。忘记密码时也用这条命令。

夹具带一张未兑换的练习券 `PRAC-2026-DEMO90`（练习九折，全部模型 9 折）。每个兑换码全局只能兑换一次。有数据账户还有 3 条站内消息：未读的「模拟充值已到账」和「新的登录」，以及已读的「练习环境说明」。加载、重置和验收就绪检查写在 [docs/fixtures.md](docs/fixtures.md)。

### 用 curl 试一下

```bash
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"email":"demo@practice.example","password":"<练习账户密码>"}' \
  http://localhost:8787/api/auth/login

curl -b cookies.txt http://localhost:8787/api/account
curl -b cookies.txt http://localhost:8787/api/wallet
```

钱包返回余额、预占、可用三个量，每个量既有内部整数 `amountE4`（元 × 10000），也有两位小数的展示值。

模拟充值（写请求必须带 `Idempotency-Key`，同一个键重发只生效一次）：

```bash
curl -b cookies.txt -H 'content-type: application/json' -H 'Idempotency-Key: demo-create-1' \
  -d '{"amount":"100.50"}' http://localhost:8787/api/topup-orders

curl -b cookies.txt -X POST -H 'Idempotency-Key: demo-confirm-1' \
  http://localhost:8787/api/topup-orders/<orderNo>/confirm

curl -b cookies.txt http://localhost:8787/api/ledger/entries
```

用平台密钥调用模型（`pnpm fixtures:load` 打印过有数据账户的密钥明文；也可以用 `POST /api/keys` 新签发一把）：

```bash
curl -H 'content-type: application/json' -H 'Authorization: Bearer <平台密钥明文>' \
  -d '{"model":"ama-chat-standard","messages":[{"role":"user","content":"你好"}],"max_tokens":256}' \
  http://localhost:8787/v1/chat/completions

curl -b cookies.txt http://localhost:8787/api/calls
```

全部接口、计费与幂等规则见 [`docs/api.md`](docs/api.md)。有数据账户加载后自带一笔一个月前的 ¥1,000.00 模拟充值，过去 30 天里 12 次已结算的调用（余额 ¥983.44），以及已退款、已关闭、待支付的充值单各一张。

### 配置

可用的环境变量见 [`.env.example`](.env.example)。复制为 `.env` 后在本地填写；`.env` 已被 git 忽略。

## 文档

- 产品规格摘要：[`docs/prd-v0.2-summary.md`](docs/prd-v0.2-summary.md)（PRD v0.2，2026-12-05）
- 切片 A 黑盒验收：[`docs/slice-a-checklist.md`](docs/slice-a-checklist.md)（36 条）
- 工单与交付顺序：[`docs/slice-a-tickets.md`](docs/slice-a-tickets.md)，全部工单见 [Issues](https://github.com/hexuepeng/ai-model-access/issues)
- 接口说明：[`docs/api.md`](docs/api.md)
- 运营配置：[`docs/operator-setup.md`](docs/operator-setup.md)
- 领域词汇：[`GLOSSARY.md`](GLOSSARY.md)
- 架构决策：[`docs/adr/`](docs/adr/)
- 给编码代理的约定：[`AGENTS.md`](AGENTS.md)

本仓库是公开的：不要提交任何密钥、密码或 `.env` 文件，运营配置只在 [`.env.example`](.env.example) 里留占位。
