# ai-model-access

「FDE-AI大模型平台」：面向开发者的模型调用与预付费控制台。

这是一个**练习项目**，不是真实商业化上线：法律主体与收款商户均未确定，充值是模拟充值，不收取真实资金。

切片 A 已交付。后端覆盖登录、钱包与账本、模拟充值、平台密钥、模型目录、运行状态，以及经 LiteLLM 的按量计费调用。未登录首页可以注册和重置密码（练习环境不真实发信，验证码用 `pnpm ops outbox <邮箱>` 查看）。控制台九页都已接通：概览、模型市场、API 密钥、用量与账单、充值、发票、优惠券、消息、账户设置。帮助打开我方 `/docs`。税务发票和实名在练习沙箱里只留下标明「练习/测试」的记录，不出票、不下正式结论。微信支付仍未接通。

Phase 2 管理后台和外部服务沙箱已按练习口径交付。0.31.0 整合认证、支付通知、后台权限和推理网关边界的安全加固。部署配置见 [运营准备](docs/operator-setup.md)，验收用例见 [验收清单](docs/test-cases.md)。

## 本地快速上手

准备 Node.js 22、pnpm 10.33.4 和 Python 3.12（含 `venv` 模块）。克隆仓库后，在项目根目录执行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm fixtures:load
pnpm dev
```

1. `pnpm fixtures:load` 自动建库并应用迁移，默认把练习数据写入 `data/app.sqlite`。首次加载后，终端会显示练习密码和有数据账户的平台密钥明文，请把它们保存在本地。
2. 保持 `pnpm dev` 运行，打开 <http://localhost:5173>，用 `demo@practice.example` 和练习密码登录。控制台、API 和推理网关的默认端口分别是 `5173`、`8787` 和 `4000`。首次启动本地网关时会准备 LiteLLM 的 Python 虚拟环境。
3. 另开终端，在项目根目录执行 `pnpm gateway:smoke`。看到两个模型均显示「通过」，表示网关能完成两次对话调用。

默认使用本机 SQLite 和模拟上游，首次试用无需 `.env`、供应商密钥或 Docker。根目录的 [`docker-compose.yml`](docker-compose.yml) 目前只定义 API 服务，容器说明见[运营配置](docs/operator-setup.md#docker-范围)。

### 配置入口

| 需求 | 配置位置 |
|---|---|
| 使用真实上游模型 | 复制 [`.env.example`](.env.example) 为 `.env`，填写对应模型组的上游地址、密钥和模型 ID。见[上游接入步骤](docs/operator-setup.md#把一个练习模型接到真实上游) |
| 新增模型或修改展示、目录价 | 编辑 [默认模型目录](catalog/practice.json)，也可用 `MODEL_CATALOG_PATH` 指定目录文件 |
| 自定义数据库路径、端口或启用真实邮件 | 在 `.env` 填写相应变量。见[环境变量说明](docs/operator-setup.md#环境变量) |

`.env` 已被 Git 忽略。供应商密钥、网关主密钥和密码只存放在本地 `.env` 或部署环境的密钥管理服务里。

### 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm gateway:prepare` | 按固定版本准备 LiteLLM 虚拟环境（不含 `litellm-enterprise`）。`pnpm dev` 和 `pnpm test` 会调用它 |
| `pnpm dev` | 一条命令启动 API、控制台与本机推理网关 |
| `pnpm build` | 生成控制台静态文件，并生成可响应 `/healthz` 的 API 包 |
| `pnpm test` | 一条命令跑全部自动化检查：格式、类型、所有测试。CI 在每个 PR 上运行同一条命令 |
| `pnpm fixtures:load` | 加载练习夹具。重复执行不会改动任何数据 |
| `pnpm fixtures:reset` | 删除目标数据库中的全部表并重建后重新加载夹具。只用于练习环境，不能用于生产 |
| `pnpm ops <命令>` | 运营命令。`pnpm ops outbox <邮箱>` 查看本地发件箱里的验证码邮件；`pnpm ops slow-call` 发起一次慢调用，期间钱包里能看到预占；`pnpm ops ledger-demo` 逐步演示预占 → 结算、预占 → 释放并打印钱包三量；`pnpm ops refund-topup <单号>` 对成功的充值单做模拟退款；`pnpm ops coupon-create` 创建 `PRAC-` 兑换码；`pnpm ops coupon-unlock <邮箱>` 解除兑换锁定；`pnpm ops message-send <邮箱> <类别> <标题> <正文>` 投递站内消息 |
| `pnpm gateway:smoke` | 运营冒烟：经推理网关对目录里每个对话模型各发一次请求 |
| `pnpm format` | 修正代码格式 |

### 练习账户

| 账户 | 邮箱 | 展示名 |
|---|---|---|
| 有数据账户 | `demo@practice.example` | 练习开发者 |
| 空态账户 | `empty@practice.example` | 空态开发者 |
| 运营管理员 | `admin@practice.example` | 练习管理员，登录 `/admin` |

如需指定练习密码，在首次加载前设置 `FIXTURE_ACCOUNT_PASSWORD`。忘记密码时，可以从未登录首页发起重置，验证码查看方式和完整练习数据清单见[练习夹具文档](docs/fixtures.md)。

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

全部接口、计费与幂等规则见 [`docs/api.md`](docs/api.md)。有数据账户加载后自带模拟充值、沙箱入账和已结算调用（余额 ¥997.64），以及成功、失败、已退款、已关闭、待支付的充值单。明细见 [`docs/fixtures.md`](docs/fixtures.md)。

## 文档

- 产品规格摘要：[`docs/prd-v0.2-summary.md`](docs/prd-v0.2-summary.md)（PRD v0.2，2026-12-05）
- 切片 A 黑盒验收：[`docs/slice-a-checklist.md`](docs/slice-a-checklist.md)（36 条）
- 测试用例清单：[`docs/test-cases.md`](docs/test-cases.md)（可追加）
- 工单与交付顺序：[`docs/slice-a-tickets.md`](docs/slice-a-tickets.md)，全部工单见 [Issues](https://github.com/hexuepeng/ai-model-access/issues)
- 接口说明：[`docs/api.md`](docs/api.md)
- 管理后台与外部连接器：[`docs/phase2.md`](docs/phase2.md)
- 运营配置：[`docs/operator-setup.md`](docs/operator-setup.md)
- 练习夹具：[`docs/fixtures.md`](docs/fixtures.md)
- 领域词汇：[`GLOSSARY.md`](GLOSSARY.md)
- 架构决策：[`docs/adr/`](docs/adr/)
- 给编码代理的约定：[`AGENTS.md`](AGENTS.md)
