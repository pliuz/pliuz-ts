# Changelog

All notable changes to `@pliuz/sdk` (TypeScript SDK) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] — 2026-06-12

Identical in content to 0.2.0 (below), which never reached npm — its release
CI run failed on a monorepo PostCSS config leak into the SDK's vitest, fixed
here. First published version of the 0.2 line.

## [0.2.0] — 2026-06-12 (not published to npm)

Correctness release from an internal security/architecture review. Three of
these are behavior changes you should read before upgrading.

### Fixed (behavior changes)

- **Human edits are now executed.** When an approver decides with
  *Edit & Approve*, the wrapper now runs the edited `final_args` — previously
  it silently ran the ORIGINAL args the agent sent. With the default
  `toolArgs` mapper this is automatic; custom mappers need the new
  `applyFinalArgs` option or the call throws the new
  `PliuzEditNotApplicableError` (the SDK refuses to execute args a human did
  not approve). Redaction placeholders echoed back by the approver are
  restored to the original values.
- **Idempotency keys are now hashed over PRE-redaction args.** Previously two
  calls differing only in a redacted field (e.g. two transfers to different
  IBANs) produced the SAME key, so the second silently replayed the first's
  approval. Keys change across this upgrade: in-flight dedupe windows reset
  (worst case: one extra approval request, never a skipped approval).
- **Execution reports are awaited** before the wrapped call returns.
  Previously they were fire-and-forget, which on serverless (Vercel/Lambda)
  routinely froze before the report was sent — silently losing the audit
  loop's execution record.
- **The execution excerpt is redacted** with the same `redact` paths as
  `tool_args`. Previously a tool that returned the sensitive field it
  received re-leaked it through `target_response_excerpt`.

### Changed

- Default `baseUrl` is now `https://pliuz.com` (was a dev deployment URL).
- README idempotency section rewritten to match real backend semantics
  (24h dedupe window, per-agent, payload-conflict → 409) and to recommend a
  per-run `sessionId` for legitimately repeating calls.
- README no longer claims AbortSignal cancellation or Vercel Edge support
  (neither shipped yet — both on the roadmap).
- Contract tests now FAIL (instead of silently skipping) when the OpenAPI
  spec is missing, and resolve a vendored `api-spec/openapi.yaml` in the
  public mirror.

### Added

- `applyFinalArgs?: (finalArgs, originalArgs) => TArgs` in `GatedOptions`.
- `PliuzEditNotApplicableError` (exported).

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
