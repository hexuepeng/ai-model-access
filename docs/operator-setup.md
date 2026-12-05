# 运营配置

这份文档写给部署和维护练习环境的运营人员。这里的每一步都是运营配置，不是产品功能：产品本身不自带、也不宣称拥有任何上游账号或供应商密钥。

**本仓库是公开的。** 所有配置都通过环境变量提供：本地写在仓库根目录的 `.env`（已被 git 忽略），部署环境用密钥管理服务。供应商密钥、网关主密钥、密码绝不写进任何会被提交的文件。`.env.example` 只列变量名和占位。

## 组成

```
开发者 ──► 平台 API（apps/api）──► 推理网关 LiteLLM Proxy（apps/gateway 启动）──► 上游模型
                                              └─ 未配置上游的模型 ──► 本地 mock 上游
```

- 推理网关是 LiteLLM Proxy，只使用它 MIT 许可的部分（ADR-0001）。`apps/gateway/requirements.txt` 固定已核对的版本，并且不包含专有包 `litellm-enterprise`。运行 `pnpm gateway:prepare` 把它装进 `apps/gateway/.venv`（Python 3.12，含 venv 模块）。准备步骤即使用上一次的环境或 CI 缓存，也会确认企业包不在。`pnpm dev` 在本机启动网关前会先准备；单独的启动命令不会顺便安装或升级依赖。
- 网关只监听本机，只接受平台服务端用主密钥发来的请求。它的管理界面和主密钥不面向开发者。
- 模型目录是一个 JSON 文件（默认 `catalog/practice.json`）。平台 API 按它展示模型，网关按它路由。增删模型、类型或供应商只改这个文件，不改代码。

## 不做任何配置时

`pnpm gateway:prepare` 准备推理网关的 Python 环境，`pnpm dev` 会在启动本机网关前做这一步，并一并启动 LiteLLM Proxy 和一个本地 mock 上游。练习目录里的两个对话模型都指向 mock 上游，它按 OpenAI 兼容协议返回固定格式的模拟回复，不需要任何供应商密钥。这足以完成切片 A 的全部验收。

mock 上游按「每个字符一个 Token」报告用量。消息里带有 `mock-delay-ms=<毫秒>` 时，它会延迟这么久再应答（最长一分钟），用来观察调用中的预占：`pnpm ops slow-call` 就是这样做的。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8787` | 平台 API 端口 |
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
| `FIXTURE_ACCOUNT_PASSWORD` | 留空 | 练习账户密码；留空时加载夹具会随机生成并打印一次 |

`<前缀>` 来自目录里每个模型的 `upstream.envPrefix`。练习目录的两个模型分别是 `PRACTICE_MODEL_A_UPSTREAM` 和 `PRACTICE_MODEL_B_UPSTREAM`。

## 把一个练习模型接到真实上游

只改环境变量，不改代码。以第一个模型为例，在 `.env` 里填写：

```bash
PRACTICE_MODEL_A_UPSTREAM_BASE_URL=<上游的 OpenAI 兼容接口地址>
PRACTICE_MODEL_A_UPSTREAM_API_KEY=<供应商密钥>
PRACTICE_MODEL_A_UPSTREAM_MODEL=<上游模型名>
```

然后重启 `pnpm dev`。启动日志会列出仍由 mock 上游应答的模型；没有列出的模型已指向你配置的上游。

网关生成的 LiteLLM 配置在 `data/litellm.config.json`。它只包含 `os.environ/变量名` 形式的引用，不包含任何密钥。

模型在控制台里的展示名、供应商展示、调用标识和目录价都取自模型目录，与上游是谁无关。目录文件里不认识的字段会被拒绝加载；`supportsStreaming` 目前只能是 `false`，因为平台还没有实现流式调用。目录里使用我方的中性命名，不要写入任何第三方品牌。

## 验证

```bash
pnpm gateway:smoke
```

它以平台服务端的身份对目录里每个对话模型各发一次对话请求，逐个打印「通过」或「失败」，全部通过时退出码为 0。接入真实上游后，这一步会产生真实的上游调用。

另外，登录后的 `GET /api/status` 报告网关是否可达、每个模型是否可路由：`operational`（全部可调用）、`degraded`（部分不可调用）、`down`（网关不可达）。

## 验证码邮件

注册和重置密码需要邮箱验证码（6 位，10 分钟内有效，同一邮箱 60 秒内只能发一次）。平台没有接入第三方图形验证码。

- 不配置 `SMTP_URL` 时不会真实发信：邮件写入数据库里的本地发件箱。用 `pnpm ops outbox <邮箱>` 查看，验证码就在邮件正文里。练习环境的验收用这种方式。
- 配置了 `SMTP_URL` 与 `MAIL_FROM` 后，邮件经该 SMTP 服务器真实发出。SMTP 的账号密码只放环境变量。

## 夹具与运营命令

- `pnpm fixtures:load` / `pnpm fixtures:reset`：加载、重建练习夹具。`reset` 会重建整个数据库，只能用于练习环境。
- `pnpm ops <命令>`：没有管理后台时由运营执行的操作，直接运行 `pnpm ops` 可以看到命令列表。
