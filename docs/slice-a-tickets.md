# 切片 A 工单索引

切片 A 已封板。管理后台和外部连接器见 [`docs/phase2.md`](phase2.md)，不改下面这些已交付工单。

全部工单：<https://github.com/hexuepeng/ai-model-access/issues>

切片 A 被拆成 26 张可独立演示的工单，已全部发布为本仓库的 GitHub Issues，并打上 `ready-for-agent` 标签。本页列出每张工单的编号、标题、阻塞关系与交付内容，以及它们如何覆盖黑盒验收清单的 36 条用例。

- **依据：** [PRD v0.2 摘要](prd-v0.2-summary.md)（2026-12-05）与 [切片 A 黑盒验收清单](slice-a-checklist.md)（36 条，2026-12-05）。PRD v0.1 不是现行稿。摘要不是未公开的全文。每张工单已写入它需要的验收标准。
- **词汇与约束：** 工单使用 [`GLOSSARY.md`](../GLOSSARY.md) 的词汇，遵守 [`AGENTS.md`](../AGENTS.md) 列出的已拍板事项与 [`docs/adr/`](adr/) 的决策。
- **本页是发布时的快照。** 工单的最新状态以 Issues 为准。

## 怎么领工单

- 一张工单的全部阻塞工单都已关闭，它就可以开工。阻塞关系写在每张工单末尾的 `## Blocked by` 一节，第一行是 `Blocked by: #a, #b`（发布时无法写入 GitHub 原生依赖，约定见 [`docs/agents/issue-tracker.md`](agents/issue-tracker.md)）。
- 同时有多张可开工时，先做编号小的。#1 到 #13 的编号就是评审确定的交付顺序。
- 目前只有 #1 可以直接开工。

## 工单一览

交付顺序由 CEO 评审确定：账本与幂等 → 平台密钥与接通 LiteLLM → 控制台壳与模型市场 → 模拟充值 → 未登录页。其余切片 A 验收项在控制台壳之后按各自的依赖展开。

### 交付顺序 1 · 账本与幂等

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#1](https://github.com/hexuepeng/ai-model-access/issues/1) | 走通骨架：练习账户登录并查询钱包三量 | 无，可直接开工 | 项目骨架（一条命令启动与测试、CI）、开发者账户与会话接口、由流水推导的钱包只读查询、金额模块（`amount_e4`）、夹具加载与重置机制。技术栈在此选定并记 ADR。 |
| [#2](https://github.com/hexuepeng/ai-model-access/issues/2) | 模拟充值单与入账：带幂等键的写接口 | [#1](https://github.com/hexuepeng/ai-model-access/issues/1) | 创建充值单并确认模拟支付 → 账本追加入账流水，余额与可用增加。确立 `Idempotency-Key` 规则：重放返回首次结果，同键不同请求体被拒绝。 |
| [#3](https://github.com/hexuepeng/ai-model-access/issues/3) | 账本动作补全：调用预占、结算、释放、退款与不变量 | [#2](https://github.com/hexuepeng/ai-model-access/issues/2) | 账本其余四个动作、缺口记录、三条不变量与并发安全；钱包查询可见预占。 |

### 交付顺序 2 · 平台密钥与接通 LiteLLM

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#4](https://github.com/hexuepeng/ai-model-access/issues/4) | 平台密钥生命周期（接口）：签发、掩码、搜索、启停、删除 | [#3](https://github.com/hexuepeng/ai-model-access/issues/3) | 签发平台密钥（明文仅一次、带幂等键）、掩码列表、搜索、启停、删除，以及按明文判断密钥身份与状态的能力。 |
| [#5](https://github.com/hexuepeng/ai-model-access/issues/5) | 推理网关落地：LiteLLM Proxy、练习目录与运营配置文档 | [#3](https://github.com/hexuepeng/ai-model-access/issues/3) | LiteLLM Proxy 随本地环境启动；练习目录 ≥ 2 个对话模型经网关可调用（默认 mock 上游）；模型目录接口、运行状态接口；`docs/operator-setup.md`。 |
| [#6](https://github.com/hexuepeng/ai-model-access/issues/6) | 持钥调用通路：鉴权、调用预占、经网关转发、结算或释放 | [#4](https://github.com/hexuepeng/ai-model-access/issues/4)、[#5](https://github.com/hexuepeng/ai-model-access/issues/5) | 开发者用平台密钥调用我方 OpenAI 兼容对话接口：可用不足拒绝；成功按用量与目录价结算；失败释放；留下调用记录。 |

### 交付顺序 3 · 控制台壳与模型市场

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 控制台壳：九项导航、顶栏、Toast 与最小登录 | [#6](https://github.com/hexuepeng/ai-model-access/issues/6) | 自建单页控制台外壳：九项导航、系统状态、帮助打开 `/docs`、访问官网不掉会话、退出登录、Toast 与模态基础组件、设计令牌与断点、最小登录表单。 |
| [#8](https://github.com/hexuepeng/ai-model-access/issues/8) | 账户设置：四个子页、基本资料与实名认证诚实说明 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 账户设置四个子页签；基本资料只读展示；实名认证页诚实说明真实实名属于商业门槛，不拦截任何切片 A 能力。 |
| [#9](https://github.com/hexuepeng/ai-model-access/issues/9) | 模型市场：搜索、动态筛选与详情 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 模型市场列表、搜索、由目录数据驱动的类型与供应商筛选、计数、详情模态、复制调用标识。 |

### 交付顺序 4 · 模拟充值

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#10](https://github.com/hexuepeng/ai-model-access/issues/10) | 充值页：模拟充值真实入账，余额、预占、可用可见 | [#8](https://github.com/hexuepeng/ai-model-access/issues/8)、[#9](https://github.com/hexuepeng/ai-model-access/issues/9) | 充值页金额选择 → 模拟支付模态 → 账本入账 → 成功模态；余额、预占、可用与充值历史来自账本，刷新后仍在；界面诚实标明模拟。 |
| [#11](https://github.com/hexuepeng/ai-model-access/issues/11) | 充值单状态：继续支付、关闭订单与切片 B 诚实占位 | [#10](https://github.com/hexuepeng/ai-model-access/issues/10) | 待支付单可「继续支付」或「关闭订单」；五种状态展示正确；微信支付与对公汇款为诚实占位。 |

### 交付顺序 5 · 未登录页

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#12](https://github.com/hexuepeng/ai-model-access/issues/12) | 未登录页：营销落地与登录 | [#11](https://github.com/hexuepeng/ai-model-access/issues/11) | 50/50 营销落地加登录页（原创文案）、登录成功与错误态、访问官网保持会话；取代最小登录表单。 |
| [#13](https://github.com/hexuepeng/ai-model-access/issues/13) | 注册与重置密码：邮箱验证码、冷却与时效 | [#12](https://github.com/hexuepeng/ai-model-access/issues/12) | 注册（邮箱 + 密码 + 验证码）与重置密码全流程；验证码冷却与 10 分钟时效；练习环境验证码投递到本地发件箱。 |

### 切片 A 其余验收

| # | 标题 | 阻塞于 | 交付什么 |
|---|---|---|---|
| [#14](https://github.com/hexuepeng/ai-model-access/issues/14) | API 密钥页：创建提交、一次性明文、启停、删除、搜索 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | API 密钥页：创建弹窗、一次性明文展示、掩码列表、启停、删除确认、搜索。 |
| [#15](https://github.com/hexuepeng/ai-model-access/issues/15) | 概览页：账本 KPI、快速接入、运行状态与静态币种 | [#9](https://github.com/hexuepeng/ai-model-access/issues/9)、[#14](https://github.com/hexuepeng/ai-model-access/issues/14) | 概览页 KPI（来自账本与调用记录）、近 30 天趋势、静态「人民币 (CNY)」、快速接入（创建密钥、查看接入文档、更多示例、复制示例代码）、真实运行状态。 |
| [#16](https://github.com/hexuepeng/ai-model-access/issues/16) | 用量与账单页：费用、Token、调用次数 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 用量与账单页 KPI、三个分段的图表与明细，数字与已结算调用和账本一致。 |
| [#17](https://github.com/hexuepeng/ai-model-access/issues/17) | 导出明细：真实 CSV 下载 | [#16](https://github.com/hexuepeng/ai-model-access/issues/16) | 点击「导出明细」直接下载 CSV，内容与页面明细同口径。 |
| [#18](https://github.com/hexuepeng/ai-model-access/issues/18) | 优惠券兑换：成功模态、兑换记录、规则与失败锁定 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 优惠券页：兑换成功模态与记录、5 条规则与副标题、失败提示、锁定与封禁；运营命令创建兑换码。 |
| [#19](https://github.com/hexuepeng/ai-model-access/issues/19) | 结算采用最优折扣（不叠加）并在界面可见 | [#9](https://github.com/hexuepeng/ai-model-access/issues/9)、[#17](https://github.com/hexuepeng/ai-model-access/issues/17)、[#18](https://github.com/hexuepeng/ai-model-access/issues/18) | 结算自动取当前有效的最优折扣且不叠加；模型市场折扣徽标、详情说明、用量明细与导出的折扣列。 |
| [#20](https://github.com/hexuepeng/ai-model-access/issues/20) | 消息：筛选、正文、已读与侧栏徽标 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 消息页空态、类别筛选、打开正文、已读持久化、侧栏未读徽标、全部标为已读。 |
| [#21](https://github.com/hexuepeng/ai-model-access/issues/21) | 消息偏好：站内渠道可保存并生效 | [#10](https://github.com/hexuepeng/ai-model-access/issues/10)、[#20](https://github.com/hexuepeng/ai-model-access/issues/20) | 消息偏好页：站内消息开关可保存并真实影响「模拟充值成功」通知的投递；其它渠道标注「即将开放」。 |
| [#22](https://github.com/hexuepeng/ai-model-access/issues/22) | 登录与安全：修改密码真实生效 | [#8](https://github.com/hexuepeng/ai-model-access/issues/8) | 修改密码表单与真实改密；成功后要求重新登录，新密码可用、旧密码失效。 |
| [#23](https://github.com/hexuepeng/ai-model-access/issues/23) | 发票抬头管理：企业与个人抬头持久化 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | 发票页分页框架与抬头管理：企业与个人抬头的添加、编辑、删除、默认，保存在服务端。 |
| [#24](https://github.com/hexuepeng/ai-model-access/issues/24) | 开票申请记录（练习）：可开票额与可追踪申请 | [#23](https://github.com/hexuepeng/ai-model-access/issues/23) | 累计已消费、已申请、可开票三个 KPI；提交开票申请生成可查询的记录；不以实名为前置；不出具税务发票。 |
| [#25](https://github.com/hexuepeng/ai-model-access/issues/25) | 帮助与接入文档：我方 `/docs` | [#15](https://github.com/hexuepeng/ai-model-access/issues/15)、[#17](https://github.com/hexuepeng/ai-model-access/issues/17) | 我方自维护的 `/docs`：接入文档与帮助；「帮助」「查看接入文档」都在新标签真实打开它。 |
| [#26](https://github.com/hexuepeng/ai-model-access/issues/26) | 夹具收口与切片 A 总验收：六条客观签收路径 | [#13](https://github.com/hexuepeng/ai-model-access/issues/13)、[#19](https://github.com/hexuepeng/ai-model-access/issues/19)、[#21](https://github.com/hexuepeng/ai-model-access/issues/21)、[#22](https://github.com/hexuepeng/ai-model-access/issues/22)、[#24](https://github.com/hexuepeng/ai-model-access/issues/24)、[#25](https://github.com/hexuepeng/ai-model-access/issues/25) | 完整可重复的夹具（有数据账户与空态账户）、`docs/fixtures.md`、六条客观签收路径的端到端自动化、对照 36 条用例的自检结果表、全站合规扫描。 |

## 依赖图

箭头从阻塞方指向被阻塞方。虚线表示这条依赖只是为了保证交付顺序，技术上并不需要。

```mermaid
flowchart TD
    T1["#1 骨架与钱包只读"]
    T2["#2 充值单与入账"]
    T3["#3 预占 / 结算 / 释放 / 退款"]
    T4["#4 平台密钥接口"]
    T5["#5 LiteLLM 与练习目录"]
    T6["#6 持钥调用通路"]
    T7["#7 控制台壳"]
    T8["#8 账户设置子页"]
    T9["#9 模型市场"]
    T10["#10 充值页：模拟充值"]
    T11["#11 充值单状态与占位"]
    T12["#12 落地页与登录"]
    T13["#13 注册与重置"]
    T14["#14 API 密钥页"]
    T15["#15 概览页"]
    T16["#16 用量与账单页"]
    T17["#17 导出明细"]
    T18["#18 优惠券兑换"]
    T19["#19 最优折扣结算"]
    T20["#20 消息"]
    T21["#21 消息偏好"]
    T22["#22 修改密码"]
    T23["#23 发票抬头"]
    T24["#24 开票申请记录"]
    T25["#25 帮助与接入文档"]
    T26["#26 夹具收口与总验收"]
    T1 --> T2
    T2 --> T3
    T3 -.-> T4
    T3 -.-> T5
    T4 --> T6
    T5 --> T6
    T6 -.-> T7
    T7 --> T8
    T7 --> T9
    T8 -.-> T10
    T9 -.-> T10
    T10 --> T11
    T11 -.-> T12
    T12 --> T13
    T7 --> T14
    T9 --> T15
    T14 --> T15
    T7 --> T16
    T16 --> T17
    T7 --> T18
    T9 --> T19
    T17 --> T19
    T18 --> T19
    T7 --> T20
    T10 --> T21
    T20 --> T21
    T8 --> T22
    T7 --> T23
    T23 --> T24
    T15 --> T25
    T17 --> T25
    T13 --> T26
    T19 --> T26
    T21 --> T26
    T22 --> T26
    T24 --> T26
    T25 --> T26
```

### 只为交付顺序而设的依赖

下面这些依赖在技术上不是必需的，它们存在是为了让五个交付阶段严格按顺序完成。如果之后想并行推进，可以放宽它们；工单正文里写明了各自真正的技术依赖。

| 工单 | 顺序依赖 | 技术上真正需要的 |
|---|---|---|
| [#4](https://github.com/hexuepeng/ai-model-access/issues/4) | [#3](https://github.com/hexuepeng/ai-model-access/issues/3) | #1 的账户与会话、#2 的幂等规则 |
| [#5](https://github.com/hexuepeng/ai-model-access/issues/5) | [#3](https://github.com/hexuepeng/ai-model-access/issues/3) | #1 的项目骨架 |
| [#7](https://github.com/hexuepeng/ai-model-access/issues/7) | [#6](https://github.com/hexuepeng/ai-model-access/issues/6) | #1 的会话接口、#5 的运行状态接口 |
| [#10](https://github.com/hexuepeng/ai-model-access/issues/10) | [#8](https://github.com/hexuepeng/ai-model-access/issues/8)、[#9](https://github.com/hexuepeng/ai-model-access/issues/9) | #7 的控制台壳、#2 的充值单接口 |
| [#12](https://github.com/hexuepeng/ai-model-access/issues/12) | [#11](https://github.com/hexuepeng/ai-model-access/issues/11) | #7 的控制台壳、#1 的会话接口 |

## 验收清单覆盖

36 条用例中，32 条纳入切片 A，4 条属于切片 B（记 N/A）。「阻塞」一列照抄清单：「否*」表示默认非阻塞，但触发用例正文里的升级条件时按阻塞计。

| 用例 | 标题 | 阻塞 | 由哪些工单交付 |
|---|---|---|---|
| A-FIX-01 | 有数据态夹具就绪确认 | 是 | [#1](https://github.com/hexuepeng/ai-model-access/issues/1)、[#26](https://github.com/hexuepeng/ai-model-access/issues/26) |
| A-LAND-01 | 正确凭证登录 | 是 | [#12](https://github.com/hexuepeng/ai-model-access/issues/12) |
| A-LAND-02 | 错误凭证失败态 | 是 | [#12](https://github.com/hexuepeng/ai-model-access/issues/12) |
| A-LAND-03 | 注册可走通 | 是 | [#13](https://github.com/hexuepeng/ai-model-access/issues/13) |
| A-LAND-04 | 重置密码可走通 | 是 | [#13](https://github.com/hexuepeng/ai-model-access/issues/13) |
| A-LAND-05 | 营销区品牌合规抽检 | 否* | [#12](https://github.com/hexuepeng/ai-model-access/issues/12) |
| A-NAV-01 | 九导航均可进入 | 是 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7) |
| A-NAV-02 | 帮助与接入文档 | 是 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7)、[#15](https://github.com/hexuepeng/ai-model-access/issues/15)、[#25](https://github.com/hexuepeng/ai-model-access/issues/25) |
| A-NAV-03 | 币种静态 CNY | 是 | [#15](https://github.com/hexuepeng/ai-model-access/issues/15) |
| A-NAV-04 | 访问官网会话 / 退出 | 是 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7)、[#12](https://github.com/hexuepeng/ai-model-access/issues/12) |
| A-NAV-05 | 系统状态非开发占位 | 否 | [#5](https://github.com/hexuepeng/ai-model-access/issues/5)、[#7](https://github.com/hexuepeng/ai-model-access/issues/7) |
| A-OVR-01 | 概览 KPI 与快速接入 | 是 | [#15](https://github.com/hexuepeng/ai-model-access/issues/15) |
| A-MKT-01 | 市场列表筛选详情 | 是 | [#9](https://github.com/hexuepeng/ai-model-access/issues/9) |
| A-MKT-02 | 两模型可调用 | 是 | [#5](https://github.com/hexuepeng/ai-model-access/issues/5)、[#6](https://github.com/hexuepeng/ai-model-access/issues/6) |
| A-KEY-01 | 密钥创建提交 | 是 | [#4](https://github.com/hexuepeng/ai-model-access/issues/4)、[#14](https://github.com/hexuepeng/ai-model-access/issues/14) |
| A-KEY-02 | 密钥开关删除搜索 | 是 | [#4](https://github.com/hexuepeng/ai-model-access/issues/4)、[#14](https://github.com/hexuepeng/ai-model-access/issues/14) |
| A-LLM-01 | LiteLLM 持钥调用 | 是 | [#6](https://github.com/hexuepeng/ai-model-access/issues/6) |
| A-LLM-02 | 可用不足拒绝与预占结算 | 是 | [#3](https://github.com/hexuepeng/ai-model-access/issues/3)、[#6](https://github.com/hexuepeng/ai-model-access/issues/6) |
| A-USG-01 | 用量三 Tab | 是 | [#16](https://github.com/hexuepeng/ai-model-access/issues/16) |
| A-USG-02 | 导出明细 | 是 | [#17](https://github.com/hexuepeng/ai-model-access/issues/17) |
| A-WAL-01 | 模拟充值入账 | 是 | [#2](https://github.com/hexuepeng/ai-model-access/issues/2)、[#10](https://github.com/hexuepeng/ai-model-access/issues/10) |
| A-WAL-02 | 余额预占可用 | 是 | [#10](https://github.com/hexuepeng/ai-model-access/issues/10)、[#15](https://github.com/hexuepeng/ai-model-access/issues/15) |
| A-WAL-03 | 充值历史状态 | 是 | [#11](https://github.com/hexuepeng/ai-model-access/issues/11) |
| A-WAL-B01 | 微信真实收款 | N/A | 不做真实能力。诚实占位由 [#11](https://github.com/hexuepeng/ai-model-access/issues/11) 保证，[#26](https://github.com/hexuepeng/ai-model-access/issues/26) 核对 |
| A-WAL-B02 | 对公认领 | N/A | 不做真实能力。诚实占位由 [#11](https://github.com/hexuepeng/ai-model-access/issues/11) 保证，[#26](https://github.com/hexuepeng/ai-model-access/issues/26) 核对 |
| A-INV-01 | 抬头持久化 | 是 | [#23](https://github.com/hexuepeng/ai-model-access/issues/23) |
| A-INV-02 | 开票申请记录 | 是 | [#24](https://github.com/hexuepeng/ai-model-access/issues/24) |
| A-INV-B01 | 税控出票 | N/A | 不做真实能力。诚实占位由 [#24](https://github.com/hexuepeng/ai-model-access/issues/24) 保证，[#26](https://github.com/hexuepeng/ai-model-access/issues/26) 核对 |
| A-CPN-01 | 兑券成功 | 是 | [#18](https://github.com/hexuepeng/ai-model-access/issues/18)、[#19](https://github.com/hexuepeng/ai-model-access/issues/19) |
| A-CPN-02 | 兑券失败反馈 | 否 | [#18](https://github.com/hexuepeng/ai-model-access/issues/18) |
| A-MSG-01 | 打开消息已读 | 是 | [#20](https://github.com/hexuepeng/ai-model-access/issues/20) |
| A-ACC-01 | 改密提交 | 是 | [#22](https://github.com/hexuepeng/ai-model-access/issues/22) |
| A-ACC-02 | 资料与消息偏好 | 是 | [#8](https://github.com/hexuepeng/ai-model-access/issues/8)、[#21](https://github.com/hexuepeng/ai-model-access/issues/21) |
| A-ACC-03 | 实名页诚实说明 | 否* | [#8](https://github.com/hexuepeng/ai-model-access/issues/8) |
| A-ACC-B01 | 真实 KYC | N/A | 不做真实能力。诚实占位由 [#8](https://github.com/hexuepeng/ai-model-access/issues/8) 保证，[#26](https://github.com/hexuepeng/ai-model-access/issues/26) 核对 |
| A-VIS-01 | 视觉抽检 | 否 | [#7](https://github.com/hexuepeng/ai-model-access/issues/7)、[#26](https://github.com/hexuepeng/ai-model-access/issues/26) |

### 六条客观签收路径（PRD §4.8.3）

每条路径在交付它的工单里就带有端到端自动化测试，最后由 [#26](https://github.com/hexuepeng/ai-model-access/issues/26) 在加载了夹具的环境上统一运行。

| 路径 | 对应用例 | 交付工单 |
|---|---|---|
| 密钥创建提交 | A-KEY-01 | [#4](https://github.com/hexuepeng/ai-model-access/issues/4)、[#14](https://github.com/hexuepeng/ai-model-access/issues/14) |
| 模拟充值成功 | A-WAL-01 | [#2](https://github.com/hexuepeng/ai-model-access/issues/2)、[#10](https://github.com/hexuepeng/ai-model-access/issues/10) |
| 优惠券兑换成功 | A-CPN-01 | [#18](https://github.com/hexuepeng/ai-model-access/issues/18)、[#19](https://github.com/hexuepeng/ai-model-access/issues/19) |
| 打开消息 | A-MSG-01 | [#20](https://github.com/hexuepeng/ai-model-access/issues/20) |
| 修改密码提交 | A-ACC-01 | [#22](https://github.com/hexuepeng/ai-model-access/issues/22) |
| 导出明细点击 | A-USG-02 | [#17](https://github.com/hexuepeng/ai-model-access/issues/17) |

## 过渡验收的取法（清单 §5 / PRD §10.2）

这六项在 PRD 里仍是开放问题，清单给出了「可接受的过渡」。工单按下面的取法实现，都没有扩大到切片 B。

| # | 主题 | 工单里的取法 | 工单 |
|---|---|---|---|
| 1 | 待支付订单 | 充值历史里每条「待支付」记录都有「继续支付」，重新打开该单的模拟支付模态并可完成；× 只关模态不关单；「关闭订单」把它变为「已关闭」。 | [#11](https://github.com/hexuepeng/ai-model-access/issues/11) |
| 2 | 注册验证码 | 只做冷却倒计时与 10 分钟有效期的文案和行为，不接入第三方图形验证码。练习环境把邮箱验证码投递到本地发件箱。 | [#13](https://github.com/hexuepeng/ai-model-access/issues/13) |
| 3 | 消息偏好 | 「站内消息」开关可保存并真实生效；邮件、短信逐个标注「即将开放」。 | [#21](https://github.com/hexuepeng/ai-model-access/issues/21) |
| 4 | 导出 | 同步下载一个 CSV 文件。 | [#17](https://github.com/hexuepeng/ai-model-access/issues/17) |
| 5 | 模拟充值的视觉 | 模拟支付模态可以与扫码模态是同一类视觉，但写明练习环境、模拟支付，不渲染可付款的二维码；确认后账本真实入账。 | [#10](https://github.com/hexuepeng/ai-model-access/issues/10) |
| 6 | 单号与兑换码前缀 | 模拟充值单以 `SIM` 开头，兑换码以 `PRAC-` 开头，开票申请编号用我方前缀；都不是 `WL` 或 `WLK-`。 | [#2](https://github.com/hexuepeng/ai-model-access/issues/2)、[#18](https://github.com/hexuepeng/ai-model-access/issues/18)、[#24](https://github.com/hexuepeng/ai-model-access/issues/24) |

## 需要产品知悉的取舍

拆工单时，下面几处规格没有给出唯一答案。工单里选了不需要切片 B、也不需要管理后台的最小做法，并在此列明，方便之后调整。

- **模拟充值单没有失效倒计时。** 30 分钟失效是切片 B 微信订单的行为。（[#11](https://github.com/hexuepeng/ai-model-access/issues/11)）
- **充值单的「失败」在切片 A 没有产生来源，「已退款」只能由运营或夹具产生。** 没有真实支付通道就不会有支付失败；退款是账本动作，但不提供面向开发者的退款入口，真实支付退款属于切片 B。两种状态只保证展示正确。（[#3](https://github.com/hexuepeng/ai-model-access/issues/3)、[#11](https://github.com/hexuepeng/ai-model-access/issues/11)）
- **开票申请只有「已提交」一种状态。** 审核、开具、驳回需要管理后台（Phase 2）或税务资质（切片 B）。已提交的申请会一直占用可开票额。（[#24](https://github.com/hexuepeng/ai-model-access/issues/24)）
- **实名认证页不保留提交入口。** PRD 允许「最多形成内部申请记录」，这里选择不做，只展示诚实说明与「未认证」状态。（[#8](https://github.com/hexuepeng/ai-model-access/issues/8)）
- **缺口只记录、不追收。** PRD 要求记录缺口并在再次入账前拒绝新的调用预占，没有要求从之后的入账里扣回。（[#3](https://github.com/hexuepeng/ai-model-access/issues/3)）
- **签发密钥的请求被重放时不再返回明文。** 「明文只展示一次」优先于「重放返回完全相同的响应」：重放得到的是同一把密钥的标识与掩码。（[#4](https://github.com/hexuepeng/ai-model-access/issues/4)）
- **导出文件里的金额是四位小数的精确值。** 界面仍是两位小数。这样导出文件可以与账本对账。（[#17](https://github.com/hexuepeng/ai-model-access/issues/17)）
- **「站内消息」开关只管系统事件通知。** 本切片里这类通知只有「模拟充值成功」一种；运营或夹具投递的系统公告与安全通知不受开关影响。（[#21](https://github.com/hexuepeng/ai-model-access/issues/21)）
- **技术栈由第一张工单的实现者选定并记 ADR。** PRD 只定了推理网关、自建控制台与自建账本，没有指定语言、框架与数据库。（[#1](https://github.com/hexuepeng/ai-model-access/issues/1)）
- **走查截图不在仓库里。** 界面工单把设计令牌与度量写成了文字（见 [#7](https://github.com/hexuepeng/ai-model-access/issues/7)）；需要逐图对照时，要另外向实现者提供截图。

## 不在切片 A 里的东西

- **切片 B：** 微信支付、对公汇款与认领入账、税控或数电发票、真实实名。对应的四条用例（A-WAL-B01、A-WAL-B02、A-INV-B01、A-ACC-B01）在验收时记 N/A；切片 A 只保留诚实占位，不伪造付款成功或开票成功。
- **Phase 2：** 管理后台。因此切片 A 里的兑换码、站内消息、退款都由运营命令或夹具产生。
