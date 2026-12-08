# 运营配置

本页面向部署和维护练习环境的运营人员。首次试用从 [README 的本地快速上手](../README.md#本地快速上手)开始。管理后台在 `/admin`，用夹具里的运营管理员登录。上游密钥仍然只放环境变量，不进页面，也不进仓库。

本地需要覆盖默认配置时，将仓库根目录的 [`.env.example`](../.env.example) 复制为 `.env` 再填写。部署时通过环境变量注入配置，密钥值由部署环境的密钥管理服务提供。仓库只跟踪包含占位和本地默认值的模板。模型展示、目录价和路由对应关系由 [模型目录](../catalog/practice.json) 定义。

## 组成

```
开发者 ──► 平台 API（apps/api）──► 推理网关 LiteLLM Proxy（apps/gateway 启动）──► 上游模型
                                              └─ 未配置上游的模型 ──► 本地 mock 上游
```

- 推理网关是 LiteLLM Proxy，只使用它 MIT 许可的部分（ADR-0001）。`apps/gateway/requirements.txt` 固定已核对的版本，并且不包含专有包 `litellm-enterprise`。运行 `pnpm gateway:prepare` 把它装进 `apps/gateway/.venv`（Python 3.12，含 venv 模块）。准备步骤即使用上一次的环境或 CI 缓存，也会确认企业包不在。`pnpm dev` 在本机启动网关前会先准备；单独的启动命令不会顺便安装或升级依赖。
- 网关只监听本机，只接受平台服务端用主密钥发来的请求。它的管理界面和主密钥不面向开发者。
- 模型目录是一个 JSON 文件（默认 `catalog/practice.json`）。平台 API 按它展示模型，网关按它路由。增删模型、类型或供应商只改这个文件，不改代码。

## 本机默认配置

`pnpm dev` 启动 API、控制台、LiteLLM Proxy 和本地模拟上游。两个练习模型默认由模拟上游应答，它按 OpenAI 兼容协议返回模拟回复。API 和夹具命令共用 `DATABASE_PATH` 指向的 SQLite 文件，默认是 `data/app.sqlite`。首次打开时会自动创建文件并应用迁移。

mock 上游按「每个字符一个 Token」报告用量。消息里带有 `mock-delay-ms=<毫秒>` 时，它会延迟这么久再应答（最长一分钟），用来观察调用中的预占：`pnpm ops slow-call` 就是这样做的。

## Docker 范围

仓库中的 [`Dockerfile`](../Dockerfile) 和 [`docker-compose.yml`](../docker-compose.yml) 是练习用的容器构建底稿。Compose 只启动 API，只映射到宿主机回环地址 `127.0.0.1:8787`，并把仓库的 `./data` 挂载到容器的 `/app/data`。容器内的 SQLite 路径是 `/app/data/app.sqlite`。完整的本地试用走 `pnpm dev`，它也会启动控制台和推理网关。CI 构建应用产物并执行测试，容器镜像构建和发布未纳入 CI。 练习环境的模拟充值与沙箱余额不代表真实资产；不要把练习 API、夹具账户或真实上游密钥一起暴露给公网。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8787` | 平台 API 端口 |
| `SESSION_COOKIE_SECURE` | 留空 | 公网 HTTPS 部署时设为 `true`，让代理终止 TLS 后的会话 Cookie 仍带 `Secure`；本机 HTTP 调试留空 |
| `TRUSTED_PROXIES` | 留空 | 除 `127.0.0.1` 和 `::1` 外，允许提供 `X-Forwarded-For` 与 `X-Forwarded-Proto` 的代理地址，逗号分隔。留空时只信任本机回环 |
| `DATABASE_PATH` | `./data/app.sqlite` | SQLite 数据库文件 |
| `MODEL_CATALOG_PATH` | `./catalog/practice.json` | 模型目录文件 |
| `LITELLM_PROXY_BASE_URL` | `http://127.0.0.1:4000` | 平台访问网关的地址。指向本机时由 `pnpm dev` 启动网关；指向别处时本机不启动，由运营自行部署 |
| `LITELLM_MASTER_KEY` | 留空 | 网关主密钥（机密）。留空时每次启动随机生成，写入 `data/litellm-master-key`（仅本机用户可读，已被 git 忽略）供 API 读取 |
| `MOCK_UPSTREAM_PORT` | `4010` | 本地 mock 上游端口 |
| `<前缀>_BASE_URL` | 留空 | 某个模型的上游地址（OpenAI 兼容接口的根地址）。留空 = 该模型使用 mock 上游 |
| `<前缀>_API_KEY` | 留空 | 该上游的供应商密钥（机密） |
| `<前缀>_MODEL` | 留空 | 上游的模型名。只写模型名时按 OpenAI 兼容上游处理；也可以写成 LiteLLM 的 `提供方/模型` 形式 |
| `SMTP_URL` | 留空 | 真实发信用的 SMTP 地址，如 `smtps://账号:密码@主机:465`（机密）。留空 = 不发信，邮件进入本地发件箱 |
| `MAIL_FROM` | 留空 | 发件人地址，配合 `SMTP_URL` 使用 |
| `FIXTURE_ACCOUNT_PASSWORD` | 留空 | 练习账户密码，含运营管理员；留空时加载夹具会随机生成并打印一次 |
| 外部服务变量 | 留空 | 见下文「管理后台与外部服务」。留空即沙箱或未接通 |

`<前缀>` 来自目录里每个模型的 `upstream.envPrefix`。练习目录的两个模型分别是 `PRACTICE_MODEL_A_UPSTREAM` 和 `PRACTICE_MODEL_B_UPSTREAM`。

## 把一个练习模型接到真实上游

以「练习对话 · 标准」为例，在 `.env` 里填写这三项。`BASE_URL` 按供应商提供的 API 根地址填写，例如 `https://api.example.com/v1`。

```bash
PRACTICE_MODEL_A_UPSTREAM_BASE_URL=<上游的 OpenAI 兼容接口地址>
PRACTICE_MODEL_A_UPSTREAM_API_KEY=<供应商密钥>
PRACTICE_MODEL_A_UPSTREAM_MODEL=<上游模型名>
```

保存后重启 `pnpm dev`，再执行[网关验证](#验证)确认实际调用结果。网关启动日志会列出继续使用模拟上游的模型。

OpenAI 兼容的上游都用上面这三项，包括 DeepSeek 这一类服务。把「练习对话 · 标准」接到这类服务时，可以写成：

```bash
PRACTICE_MODEL_A_UPSTREAM_BASE_URL=https://api.deepseek.com/v1
PRACTICE_MODEL_A_UPSTREAM_API_KEY=<供应商密钥>
PRACTICE_MODEL_A_UPSTREAM_MODEL=deepseek-chat
```

`API_KEY` 只放环境变量。管理后台的模型页只显示这三项是否已经填写，不显示值。测试和 CI 不使用真实密钥，默认仍走本地 mock 上游。`pnpm gateway:smoke` 在接上真实上游之后会产生真实调用和费用，练习验收不要为了试跑去花这笔费用。

控制面可以给同一个调用标识加降级路由：前一跳失败时改走目录里的另一个调用标识。计费仍按开发者请求的目录模型。限流默认每分钟 120 次，可在用户管理里按账户覆盖。

## 管理后台与外部服务

运营管理员登录地址是 `/admin`。夹具账号见 [练习夹具](fixtures.md)。页面覆盖运营概览、用户、模型路由、优惠券、账单与毛利、发票申请、消息、调用/错误日志、权限与审计。

外部服务默认不需要密钥：

| 变量 | 留空时 | 接通时 |
|---|---|---|
| `PAYMENT_PROVIDER` | 练习沙箱 | `http`，并填写 `PAYMENT_HTTP_URL`、`PAYMENT_HTTP_TOKEN`、`PAYMENT_WEBHOOK_SECRET` |
| `WECHAT_PAY_MCH_ID` 等 | 显示未配置 | 只在后台显示「已填写」。本构建不直接调用微信支付 |
| `REMITTANCE_PROVIDER` | 练习沙箱，收款账户待定 | `http`，并填写 `REMITTANCE_HTTP_URL`、`REMITTANCE_HTTP_TOKEN` |
| `TAX_INVOICE_PROVIDER` | 不提交税控，申请保持未出票 | `http`，并填写 `TAX_INVOICE_HTTP_URL`、`TAX_INVOICE_HTTP_TOKEN` |
| `KYC_PROVIDER` | 实名保持未接通 | `http`，并填写 `KYC_HTTP_URL`、`KYC_HTTP_TOKEN` |
| `SMS_PROVIDER` | 写入练习短信发件箱 | `http`，并填写 `SMS_HTTP_URL`、`SMS_HTTP_TOKEN` |
| `WECHAT_OPEN_APP_ID` | 微信登录未接通 | 与 `WECHAT_OPEN_APP_SECRET`、`WECHAT_OPEN_REDIRECT_URI` 一起填写后，只返回授权地址，不完成登录 |

连接器的请求和通知格式见 [`docs/api.md`](api.md)。替换实现也可以在进程里通过 `createApp({ services })` 注入，测试就是这样做的。

`data/litellm.config.json` 在本机网关启动时自动生成，使用 `os.environ/变量名` 引用密钥。要调整上游，编辑 `.env` 或部署环境变量，再重启网关。

## 新增模型

在模型目录的 `models` 数组中新增一条，填写唯一的 `id`（调用标识）、展示信息、目录价和独立的 `upstream.envPrefix`。按该前缀配置上游三项环境变量，重启 API 和网关，再运行 `pnpm gateway:smoke`。控制台使用目录里的展示名、供应商展示和目录价。目录使用我方的中性命名，`supportsStreaming` 当前只支持 `false`，目录校验会拒绝未定义的字段。

## 验证

```bash
pnpm gateway:smoke
```

它以平台服务端的身份对目录里每个对话模型各发一次对话请求，逐个打印「通过」或「失败」，全部通过时退出码为 0。接入真实上游后，这一步会产生真实的上游调用。

另外，登录后的 `GET /api/status` 报告网关是否可达、每个模型是否可路由：`operational`（全部可调用）、`degraded`（部分不可调用）、`down`（网关不可达）。

## 反向代理与安全响应头

平台 API 的每个响应都带上下面这些头。`pnpm dev` 的控制台，以及 `vite preview`，也对页面加上同一组头。构建出的 `index.html` 另外写入了 `Content-Security-Policy` 和 `Referrer-Policy` 的 meta。`X-Frame-Options`、`Strict-Transport-Security`、`X-Content-Type-Options` 和 `Permissions-Policy` 不能靠 HTML 设置。托管控制台静态文件的反向代理（首页、`/admin`、`/docs`）需要自己加上：

| 头 | 值 |
|---|---|
| `Strict-Transport-Security` | `max-age=15552000` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` |

部署时将 HTTP 重定向到 HTTPS，按上表给静态页面配置响应头。控制台的 CSP 允许图表使用行内样式，脚本只从本站加载。公网 HTTPS 入口可将 API 的 `SESSION_COOKIE_SECURE` 设为 `true`，统一为写入和清除会话 Cookie 加上 `Secure`。同来源转发 `/api` 和 `/v1`，保留私有响应的 `Cache-Control: no-store`，并将 API 和 LiteLLM 管理端口留在入口后方。

浏览器只在 https 响应上遵守 `Strict-Transport-Security`。这里没有加 `includeSubDomains`，避免把同一域名下还没有 https 的其它主机一并锁住。

代理要把浏览器实际使用的协议写进 `X-Forwarded-Proto`（https 站点就是 `https`），并把 `X-Forwarded-For` 设成自己看到的客户端地址。API 只在连接对端是 `127.0.0.1`、`::1` 或 `TRUSTED_PROXIES` 里的地址时读取这两个头，并采用代理转发链末端的值。代理应覆盖来源头，直连 API 的客户端提供的转发头会被忽略。登录失败限制按邮箱计数，不看这个地址。

`/admin` 页面保持为运营登录页，不要在代理上把整个路径封掉，否则现有登录无法使用。未登录调用 `/api/admin` 仍会得到 401。`GET /api/catalog` 保持公开，帮助页用它列出练习模型的名称和调用标识。`GET /healthz` 只表示进程在应答，不返回版本号。注册保持开放。

## 验证码邮件

注册和重置密码需要邮箱验证码（6 位，10 分钟内有效，同一邮箱同一用途 60 秒内只能发一次）。同一来源地址每小时最多发 30 次验证码、提交 20 次注册。同一邮箱 15 分钟内登录失败 5 次后会被暂时拒绝。平台没有接入第三方图形验证码。注册保持开放；已注册邮箱再申请注册验证码时，接口回答与新邮箱相同，并且不寄出可用验证码。

- 不配置 `SMTP_URL` 时不会真实发信：邮件写入数据库里的本地发件箱。用 `pnpm ops outbox <邮箱>` 查看，验证码就在邮件正文里。练习环境的验收用这种方式。
- 配置了 `SMTP_URL` 与 `MAIL_FROM` 后，邮件经该 SMTP 服务器真实发出。SMTP 的账号密码只放环境变量。

## 夹具与运营命令

- `pnpm fixtures:load` / `pnpm fixtures:reset`：加载、整库重建练习夹具。`reset` 会删除目标数据库中的全部表并按迁移重建，只能用于可丢弃的练习环境，不能用于生产。详见 [练习夹具](fixtures.md)。
- `pnpm ops <命令>`：没有管理后台时由运营执行的操作，直接运行 `pnpm ops` 可以看到命令列表。

## 容器与部署后核对

练习容器以 `node` 用户运行，健康检查访问容器内的 `/healthz`。Compose 将 API 绑定到本机回环。使用默认 `./data:/app/data` 挂载时，确保容器的 `node` 用户能写入该目录。Linux 主机使用镜像内的 UID/GID 1000 预先准备目录权限，并保留已有 SQLite 数据。

部署后使用练习账户核对首页、`/admin` 和 `/docs` 的实际 HTTPS 响应头及登录和退出的 Cookie 属性。核对 API 私有响应的缓存头和公开健康检查。记录状态与响应头名称，隐去 Cookie 值。实测通过后再更新部署状态。
