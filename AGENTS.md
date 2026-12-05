# AGENTS.md

Guidance for coding agents working in this repository.

## Project

Working title: 「AI 模型接入平台（暂名）」. This is a **practice project**, not a commercial launch. The formal brand, legal entity and payment merchant are unset.

- The public summary of the canonical spec is [`docs/prd-v0.2-summary.md`](docs/prd-v0.2-summary.md) (PRD v0.2, 2026-12-05). PRD v0.1 is superseded; do not use it. The summary is not the full private source.
- The acceptance standard for the current phase is the **slice A black-box checklist** (36 cases, 2026-12-05) in [`docs/slice-a-checklist.md`](docs/slice-a-checklist.md).
- Each ticket restates the acceptance criteria it needs and cites PRD sections and checklist case IDs for traceability. If a ticket and the summary seem to disagree, stop and ask rather than guess.
- Work is tracked as GitHub issues; the slice A breakdown and its delivery order are in [`docs/slice-a-tickets.md`](docs/slice-a-tickets.md).
- UI copy is zh-CN. Tickets, `GLOSSARY.md` and ADRs are written in Chinese.

## Rules that always apply

**This repository is public.** Never commit provider API keys, ledger secrets, real credentials, or `.env` files. Operator configuration lives in environment variables, with placeholders only in [`.env.example`](.env.example); the operator-setup doc (`docs/operator-setup.md`, delivered with the LiteLLM gateway ticket) explains each one. Fixture passwords come from the environment or are generated at seed time; they are never written to the repo.

**Decided — do not reopen.** These were settled in the PRD v0.2 review. Implement them; do not relitigate them in a ticket or a PR.

- The inference gateway is LiteLLM Proxy (`BerriAI/litellm`), MIT-licensed parts only. See ADR-0001.
- The console and the CNY prepaid wallet/ledger are self-built. A LiteLLM budget or reservation is a cap only: never the product wallet, never shown as an account balance. See ADR-0002.
- The ledger is an append-only journal with five actions: credit, reserve, settle, release, refund. See ADR-0003.
- Money is the integer `amount_e4` = yuan × 10000; yuan input is `round(yuan × 10000)`; display is zh-CN with two decimals; never accumulate yuan in binary floats. See ADR-0004.
- Wallet invariants: 余额 ≥ 0, 预占 ≥ 0, 可用 = 余额 − 预占 ≥ 0.
- Ledger-changing APIs, and other non-repeatable writes such as creating an API key, honor `Idempotency-Key`: the same caller and key return the first result; the same key with a different body is rejected.
- New API (`QuantumNous/new-api`, AGPL-3.0) is a local reference only. Do not reskin it as the product shell and do not use it as the gateway.
- This phase is CNY only. The currency UI is the static copy 「人民币 (CNY)」, not a working switch and not something that looks clickable.
- 「帮助」 and 「查看接入文档」 open our own maintained docs at a placeholder path such as `/docs`. No dead buttons, no toast that claims a page opened, no wo.link or other third-party doc URLs.
- The practice catalog has at least two chat models that are actually callable through LiteLLM, under our own neutral names. Do not claim we hold vendor accounts or keys; upstream provider keys are an operator setup step.

**Brand and compliance.** This is an independent product in its category. Do not copy any third party's branding, logos, marketing copy, legal entity or bank accounts (this explicitly includes Wolink and 百度千帆). Order numbers and coupon codes must not use the prefixes `WL` or `WLK-`. Marketing copy is original.

**Scope.** Only slice A is being built. Slice B (WeChat Pay, corporate remittance, tax invoices, real KYC) and the admin console (Phase 2) are out of scope. A slice A surface that resembles a slice B capability may exist only as an honest placeholder, labelled as practice or not connected, and must never fake a successful payment or a tax invoice.

**No dead shells.** Every control either does something real or is visibly and honestly disabled. Development placeholders such as 「接口接入后…」 must not ship.

## Working in this codebase

Stack and why: ADR-0005. TypeScript monorepo on pnpm, Node 22.

```
apps/api/        @ama/api      Hono HTTP API, SQLite via Drizzle, SQL migrations, fixtures
apps/console/    @ama/console  Vite + React console (real UI starts with the console-shell ticket)
apps/gateway/    @ama/gateway  prepares a pinned MIT-only LiteLLM venv, then starts LiteLLM Proxy and the local mock upstream; smoke run
packages/money/  @ama/money    the only place that converts or formats money
packages/catalog/ @ama/catalog loads and validates the 模型目录 JSON (catalog/practice.json)
packages/env/    @ama/env      repo root and .env loading
```

**Commands** (run from the repo root):

- `pnpm dev` starts the API (creates the SQLite file, applies migrations), the console dev server, and the local gateway. `pnpm gateway:prepare` installs the pinned LiteLLM virtualenv; `dev` and `test` call it, and the gateway start command does not install or upgrade Python packages.
- `pnpm test` is the single test command: it prepares the gateway virtualenv, then format check, typecheck, and every test suite. CI runs exactly this on every PR, after `pnpm audit:deps` and `pnpm build`.
- `pnpm gateway:smoke` sends one chat request per catalog model through the running gateway.
- `pnpm format` fixes formatting. `pnpm fixtures:load` and `pnpm fixtures:reset` manage the practice fixture.
- `pnpm ops <command>` runs operator commands (`apps/api/src/ops/cli.ts`). Slice A has no admin console, so anything only an operator may do (refunds, and later coupon codes and messages) is a command here.

**Where tests go.** Build test-first (red, then green) and test only at these seams:

1. The public HTTP API of the app. Tests in `apps/api/test/` build the real app on a real SQLite file with `startTestApp()` and call it through `app.request`.
2. The ledger journal, observed through its public write and query API.
3. The console and the unauthenticated pages, in a real browser. Playwright specs in `apps/console/e2e/` drive installed Google Chrome against the real API on a throwaway database (`e2e/server.ts`); only the 推理网关 is a stand-in there. `resetFixture()` in `e2e/support.ts` restores the practice fixture before each test. Run them alone with `pnpm --filter @ama/console test`.

Do not test internals, and do not query the database from a test to verify a result. Mock only system boundaries (the inference gateway and upstream models, time, SMTP); they are passed into `createApp(deps)`. `@ama/money` has unit tests because the ticket that created it asked for them.

**Console conventions.**

- Colours and other design tokens are written once, in `apps/console/src/styles/tokens.css`; a test fails if a colour is hard-coded anywhere else. Shared styles live in `styles/app.css`.
- Build pages from the shared pieces: `PageHeader` and `EmptyState` (`ui/Page.tsx`), `Modal` (focus trap, Esc, `role="dialog"`), `useToast()`. A toast only reports something that really happened.
- The nine pages and their order are data in `shell/nav.tsx`. The console is one page: navigation is state, not URLs. `/docs` and `/site` are the public paths; `/` shows the same public home (`public/LandingPage.tsx`) to a visitor and the console to a logged-in developer.
- Every control does something real or is visibly disabled with a reason. A page that is not delivered yet says so; it never fakes content.

**API conventions.**

- Console endpoints live under `/api`. JSON bodies with camelCase keys.
- Errors: an HTTP status plus `{ "error": { "code": "snake_case", "message": "中文提示" } }`.
- Money in responses is `{ "amountE4": <integer>, "display": "<zh-CN, two decimals>" }`. Money in requests is yuan as a decimal string such as `"100.50"`, parsed by `@ama/money`. Never do money arithmetic outside `@ama/money`.
- The session is an opaque token in the HttpOnly cookie `ama_session`; the server stores only its hash.
- Non-repeatable writes go through `idempotentWrite` (`apps/api/src/idempotency.ts`): the write and the memory of its result commit in one transaction. Business code refuses a request by throwing `ApiProblem`, which also rolls the transaction back.
- Journal entries are written only by the action functions in `apps/api/src/ledger.ts`. Nothing else inserts into `ledger_entries`, and nothing updates or deletes it.
- Endpoints are described for humans in `docs/api.md`; keep it in step with the routes.
- Schema changes are a new numbered SQL file in `apps/api/migrations/` plus the matching Drizzle table in `apps/api/src/schema.ts`. Never edit a migration that has been merged.
- Every environment variable is declared where it is read (`apps/api/src/config.ts`, `GATEWAY_ENV_VARS` in `apps/gateway`, and each catalog model's upstream variables) and listed in `.env.example` and `docs/operator-setup.md`; a test fails when code and `.env.example` differ.
- The 推理网关 is a boundary: the API talks to it only through the `Gateway` interface in `apps/api/src/gateway.ts`. Tests pass a stand-in; `apps/api/test/gateway.integration.test.ts` is the one suite that starts the real LiteLLM Proxy (against the mock upstream).
- Each feature PR bumps the root `package.json` version by one minor.

## Definition of done for a ticket

- Every acceptance criterion in the issue is met and shown in the PR: test output, plus screenshots for UI.
- Automated tests for the new behaviour ship in the same PR and run in CI.
- When acceptance needs data, the fixture seed is extended in the same PR, through real ledger actions and business APIs, never by writing a balance directly.
- New operator configuration is added to `.env.example` as a placeholder and to the operator-setup doc.
- Domain terms follow `GLOSSARY.md`. A new term, or a hard-to-reverse decision, is recorded there or as an ADR in the same PR.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues (`hexuepeng/ai-model-access`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels are used as-is: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` at the repo root and ADRs in `docs/adr/`. See `docs/agents/domain.md`.
