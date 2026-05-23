# Changelog

All notable changes to `@pliuz/sdk` (TypeScript SDK) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] — 2026-05-21

### Added

- **`gated(options, fn)`** — the headline wrapper. Pauses any function for
  human approval via Pliuz before executing. Always returns
  `Promise<TResult>`. Auto-generates deterministic idempotency keys.
- **`PliuzClient`** — low-level client for the 3 SDK-facing endpoints
  (`POST /approvals`, `GET /:id`, `POST /:id/execution`). Uses native
  `fetch` + `AbortController`. Configurable retries, timeouts, custom
  fetch injection for testing.
- **`applyRedaction(payload, paths)`** — client-side field redaction with
  dotted-path + `[*]` array-wildcard syntax. Sensitive fields never
  leave the caller's process plaintext.
- **Typed error hierarchy** — `PliuzError` base + 12 specific subclasses
  (`PliuzAuthError`, `PliuzPolicyError`, `PliuzRejectedError`,
  `PliuzApprovalExpiredError`, `PliuzApprovalTimeoutError`, etc.).
  Each preserves `instanceof` correctness across ESM and CJS targets.
- **`gatedTool()`** (Vercel AI SDK adapter, optional) — wraps `tool({...})`
  from `ai` so any Vercel AI agent can gate execution. Surfaces input
  dict directly as Pliuz `tool_args` for clean audit logs.
- **Dual ESM/CJS output** via tsup, with `.d.ts` + `.d.cts` for both.
- **Cross-language idempotency** — same algorithm as the Python SDK,
  so a call from Python and TS with same args produces the same key.
- **49 unit/contract/retry tests + 3 integration tests**.

### Requirements

- Node ≥ 18.17 (uses native `fetch` + `AbortController`)
- Optional peer: `ai >= 4.0` for the Vercel AI SDK adapter

### Stability

- `gated`, `PliuzClient`, `errors.*` — stable across 0.x patches
- `adapters/*` — experimental, may shift before 1.0

## [0.0.1] — 2026-05-21

Placeholder release — reserved the `@pliuz/sdk` name on npm. Not functional.
