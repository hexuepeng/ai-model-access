# AGENTS.md

## Project

产品名称：**FDE-AI大模型平台**（早期工作标题：「AI 模型接入平台（暂名）」，仓库/UI 存量文案按后续工单对齐）。本阶段仍为练习项目，非商业化上线；中英文简称、法律主体与收款商户未定。

- **规格与语言**：公开摘要见 [`docs/prd-v0.2-summary.md`](docs/prd-v0.2-summary.md)（v0.1 已作废）；切片 A（`v0.28.0`）验收基线与工单见 [`docs/slice-a-checklist.md`](docs/slice-a-checklist.md) 与 [`docs/slice-a-tickets.md`](docs/slice-a-tickets.md)。工单与规格有冲突时先询问。UI、工单、`GLOSSARY.md` 与 ADR 使用 zh-CN。
- **开工必读顺序**：
  1. 本仓库：[`AGENTS.md`](AGENTS.md)、[`GLOSSARY.md`](GLOSSARY.md)、[`docs/adr/`](docs/adr/) 与对应阶段工单。
  2. 若已挂载 Google Drive：读取 `copy_wolink/方案与文档/项目总控索引.md`（https://docs.google.com/document/d/1UfKdsQA-PGAQtW_1cQpT-OhUKnWSDMGtgYTQnQgUyeA/edit），核对第 1 节 `代码基准（HEAD）` 是否与 `main` 一致；完整私有需求以云盘 `FDE-AI大模型平台 PRD（v0.2，2026-12-05）` 为准，工程接口与实现以本仓库为准。

## Rules that always apply

- **公开仓库与安全**：严禁提交密钥、真实凭证、`.env`、未脱敏私有 PRD 原文或未打码截图。运营配置仅在 [`.env.example`](.env.example) 留占位并同步 [`docs/operator-setup.md`](docs/operator-setup.md)（测试校验与代码一致）；夹具密码仅来自环境变量或运行时生成。
- **已拍板架构（勿重议）**：
  - 推理网关仅用 LiteLLM Proxy MIT 部分（ADR-0001）；New API（AGPL-3.0）仅作本地参考，禁用作产品外壳或网关。
  - 控制台与人民币预付钱包/账本自建；网关 budget 仅作额度上限，非产品钱包或余额（ADR-0002）。
  - 账本只追加流水，仅通过 `apps/api/src/ledger.ts` 写入五种动作：`credit / reserve / settle / release / refund`（ADR-0003）。
  - 金额统一由 `@ama/money` 用整数 `amount_e4`（元 × 10000）处理并格式化为 zh-CN 两位小数，禁二进制浮点累计（ADR-0004）；钱包不变量：`余额 ≥ 0`、`预占 ≥ 0`、`可用 = 余额 − 预占 ≥ 0`。
  - 改账本及不可重复写接口须经 `idempotentWrite`（`apps/api/src/idempotency.ts`）遵守 `Idempotency-Key`（同键同体返回首次结果，同键异体拒绝）。
  - 仅支持人民币（静态文案「人民币 (CNY)」，不可点）；「帮助」/「查看接入文档」打开自有 `/docs`；练习目录至少 2 个经 LiteLLM 可调用的中性命名对话模型，不宣称持有供应商密钥。
- **品牌与无空壳**：独立产品，禁抄第三方（含 Wolink、百度千帆）品牌、文案、主体、账号或文档链接，单号与券码禁用 `WL` / `WLK-`。控件须真实可用或诚实禁用，禁出「接口接入后…」等占位文案。
- **Scope**：切片 A（`v0.28.0`）已封板验收，不回头改已交付的开发者控制台。Phase 2 管理后台与外部服务连接层在 `v0.29.0` 按练习口径交付（见 [`docs/phase2.md`](docs/phase2.md)）。`v0.30.0` 只加厚练习夹具：成功和失败样例走现有账本与 Adapter，文案带「练习/测试」；`pnpm fixtures:reset` 会整库重建，仅用于练习环境（见 [`docs/fixtures.md`](docs/fixtures.md)）。`v0.31.0` 做防守加固：API 与控制台补安全响应头，健康检查不返回版本，登录失败和注册发码有频率限制，注册响应不区分邮箱是否已存在，反向代理声明 https 时会话 cookie 带 Secure。公开注册和 `/admin` 登录页保持可用。微信支付、对公汇款认领、税控出票、真实 KYC、微信登录仍是商业门槛：只保留可替换的 Adapter 和沙箱，未接真实商户或上游时必须标明练习/未接入，严禁伪造收款或出票成功。

## Working in this codebase

TypeScript monorepo（pnpm / Node 22，ADR-0005）：`apps/api`（Hono + SQLite/Drizzle）、`apps/console`（Vite + React）、`apps/gateway`（固定版 MIT LiteLLM + 本地 mock 上游）、`packages/{money,catalog,env}`。

- **命令**：`pnpm dev`、`pnpm test`（全量校验，与 CI 一致）、`pnpm build`、`pnpm format` / `pnpm format:check`、`pnpm fixtures:{load,reset}`、`pnpm ops <cmd>`、`pnpm gateway:smoke`。
- **关键契约**：
  - API 位于 `/api`（camelCase JSON）；错误 `{ error: { code, message } }`；金额响应 `{ amountE4, display }`，请求为元字符串；Session 用 `ama_session` HttpOnly cookie（仅存哈希）；Schema 变更仅新增编号迁移 SQL 并同步 `apps/api/src/schema.ts`，禁改已合并迁移；接口变更同步 [`docs/api.md`](docs/api.md)。
  - 前端颜色等设计令牌集中定义于 `apps/console/src/styles/tokens.css`（其他位置硬编码颜色会挂测试）。
- **测试边界**：面向公共契约写测试（`apps/api/test/` 测 HTTP API 与账本公共接口，`apps/console/e2e/` 用 Playwright 测真实界面），不直查数据库断言；仅在 `createApp(deps)` 边界 mock 外部依赖（网关、时间、邮件及切片 B 外部 Adapter）。用例正文在 [`docs/test-cases.md`](docs/test-cases.md)，交付须维护并执行（只交单测不算交付）：
  - 单测
  - 整条用户旅程：端到端跑通真实使用路径，不止一页或一个接口
  - 黑盒：成功 / 失败 / 空态；界面旅程须能附截图
  - 白盒：鉴权、账本入账与结算、幂等、限流、降级回退

## Definition of done for a ticket

- 满足工单验收标准并附自动化测试（UI 变更附截图）；验收数据通过真实账本/业务 API 扩展夹具，禁直写余额。方案与实现提案须写明测试边界所列、将维护并执行的用例；未写明者不算完成，不得进入实现验收。功能变更时，用例清单与方案同改。
- 新增环境变量同步 `.env.example` 与 `docs/operator-setup.md`；新术语或关键决策同步 `GLOSSARY.md` 或 `docs/adr/`。
- **双端状态同步**：功能 PR 递增根 `package.json` 次版本号，同 PR 更新相关工程文档（`docs/api.md`、对应 `docs/slice-*-tickets.md`、`AGENTS.md` 范围说明）；PR 描述或结项汇报附状态变更摘要（`commit`、版本号、变更模块状态），若可访问 Google Drive 则同步更新 `copy_wolink/方案与文档/项目总控索引.md` 的基准指针与状态矩阵，否则提示交由 Gemini 端同步。

## Agent skills

- **Issue tracker**：`hexuepeng/ai-model-access` GitHub Issues（[`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md)）。
- **Triage labels**：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`（[`docs/agents/triage-labels.md`](docs/agents/triage-labels.md)）。
- **Domain docs**：单上下文 `GLOSSARY.md` + `docs/adr/`（[`docs/agents/domain.md`](docs/agents/domain.md)）。

### 跨端文档与外部 Adapter 边界

- **权威源分工**：本公开仓库管代码、API 契约、ADR 与工单正文；Google Drive（`copy_wolink/方案与文档`）管完整私有 PRD、带截图验收/审计归档与总控索引。
- **Adapter 边界（切片 B+）**：沿用 `Gateway`（`apps/api/src/gateway.ts`）与 `Mailer`（`apps/api/src/mailer.ts`）的依赖注入模式，新增外部商业能力（支付、对公汇款、税控发票、真实 KYC、短信）须抽象接口经 `createApp(deps)` 注入，提供离线练习默认实现，确保无外部密钥时 `pnpm test` 全量通过。
