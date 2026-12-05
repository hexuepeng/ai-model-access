# AGENTS.md

Guidance for coding agents working in this repository.

## Project

Working title: 「AI 模型接入平台（暂名）」. This is a **practice project**, not a commercial launch. The formal brand, legal entity and payment merchant are unset.

- The canonical product spec is **PRD v0.2 (2026-12-05)**. PRD v0.1 is superseded; do not use it.
- The acceptance standard for the current phase is the **slice A black-box checklist** (36 cases, 2026-12-05).
- Neither document is committed to this repository. Each ticket restates the acceptance criteria it needs and cites PRD sections and checklist case IDs for traceability. If a ticket and the PRD seem to disagree, stop and ask rather than guess.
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
