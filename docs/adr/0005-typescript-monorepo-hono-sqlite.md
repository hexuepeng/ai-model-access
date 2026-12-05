# TypeScript 单仓：Hono API、Vite + React 控制台、SQLite

PRD 只定了**推理网关**、自建控制台与自建**账本**，没有指定语言、框架和数据库。我们选 pnpm 管理的 TypeScript 单仓：API 用 Node 上的 Hono，控制台用 Vite + React，存储用 SQLite（经 Drizzle 的类型化查询层，驱动是 better-sqlite3）。本地、测试与练习部署都用同一种 SQLite，所以「一条命令启动」不需要另起数据库服务，测试也直接跑在真实数据库文件上。

## Considered Options

- **Fastify 代替 Hono**：两者都够用。选 Hono 是因为 `app.request()` 能让测试在进程内直接驱动真实的 HTTP 接口，而且它基于 Web 标准的流式响应正好适合之后的 OpenAI 兼容调用入口。
- **PostgreSQL**：并发写入能力更强，但本地与 CI 都要多起一个服务。练习阶段不需要。
- **用 drizzle-kit 生成迁移**：没有采用。迁移是手写的、按编号排序的 SQL 文件，启动时自动应用，因为**账本**需要 Drizzle 的表定义表达不了的东西（禁止改写**流水**的触发器、不变量的 CHECK 约束）。

## Consequences

- SQLite 同一时刻只有一个写入者，而 better-sqlite3 的事务是同步执行的。**账本动作**因此天然串行：在一个事务里先读**钱包**再追加**流水**，中间不会被别的写入插队。这是**账本**并发安全的基础；将来换成允许并发写入的数据库时，必须重新设计这一点。
- API 用 tsx 直接运行 TypeScript，没有构建步骤；工作区内的包以源码形式互相引用。
- 表结构同时写在两处：`apps/api/migrations/` 里的 SQL 和 `apps/api/src/schema.ts` 里的 Drizzle 表定义。两者不一致时，跑在真实数据库上的测试会失败。
