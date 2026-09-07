> # ⚠️ Archived mirror — the code below is out of date
>
> This repository was a public mirror of the Pliuz TypeScript SDK. It stopped being updated on
> **2026-06-12** and no longer reflects the published package.
>
> |  |  |
> |---|---|
> | Version in this repository | **0.2.1** |
> | Version published on npm | **0.5.0** |
>
> **The published package is the source of truth**, not this code:
> **https://www.npmjs.com/package/@pliuz/sdk** — install with `npm install @pliuz/sdk`.
>
> Everything below is kept for reference only. Reading it to judge what the SDK does today will
> give you the wrong answer — which is exactly why this mirror was archived on **2026-09-07**
> instead of being left to drift further.

---

# @pliuz/sdk — TypeScript SDK

[![npm](https://img.shields.io/npm/v/@pliuz/sdk)](https://www.npmjs.com/package/@pliuz/sdk)
[![Node](https://img.shields.io/node/v/@pliuz/sdk)](https://www.npmjs.com/package/@pliuz/sdk)
[![License](https://img.shields.io/npm/l/@pliuz/sdk)](https://github.com/pliuz/pliuz-ts/blob/main/sdk-typescript/LICENSE)

> **Human-in-the-loop approval gates for AI agents.** Wrap any function in `gated()` to pause execution, route the call to a human approver via Pliuz, then resume — or abort — based on the decision. Every call is audited.

```typescript
import { gated } from '@pliuz/sdk'

const issueRefund = gated(
  {
    policy: 'refund',
    redact: ['customer.ssn'],
    toolArgs: (customerId: string, amountCents: number) => ({
      customer_id: customerId,
      amount_cents: amountCents,
    }),
  },
  async (customerId: string, amountCents: number) => {
    return stripe.refunds.create({ customer: customerId, amount: amountCents })
  },
)

// Pauses. A human gets a Slack card. They click approve.
// Then your code runs — and Pliuz records the outcome.
const result = await issueRefund('cus_123', 5000)
```

---

## Install

```bash
npm install @pliuz/sdk
# or, with the Vercel AI SDK adapter
npm install @pliuz/sdk ai
```

Requires Node ≥ 18.17 (uses native `fetch` + `AbortController`).

## Quickstart

### 1. Get an API key

Sign up at [pliuz.com](https://pliuz.com/signup), create an agent in the dashboard, copy the key.

### 2. Set the env var

```bash
export PLIUZ_API_KEY=pli_live_...
```

### 3. Gate a function

```typescript
import { gated } from '@pliuz/sdk'

const runSql = gated(
  { policy: 'risky_query' },
  async (query: string) => db.execute(query),
)

// Blocks until a human approves (or rejects, or it expires).
const rows = await runSql("DELETE FROM users WHERE created_at < '2024-01-01'")
```

That's it. Pliuz handles the rest: idempotency, retries, audit logging, hash-chained event log.

## What `gated()` does

```
yourFn(...args)                                  yourFn(...args)
     │                                                  │
     ▼                                                  ▼
 ┌──────────┐  POST /approvals                    ┌──────────┐
 │  gated   │ ───────────────►  ┌─────────────┐  │  gated   │
 │ wrapper  │                   │   Pliuz API  │  │ wrapper  │
 │          │  ◄─────────────── └─────────────┘  │          │
 └──────────┘     status=pending          ▲      └──────────┘
     │                                    │           │
     │              poll every 2s         │           ▼
     │ ────────────────────────────────► humans  ┌──────────┐
     ▼                                    │      │ original │
 ┌──────────┐  status=approved            │      │   fn()   │
 │ execute  │ ◄──────────────────────────┘      └──────────┘
 │ original │                                         │
 │   fn()   │  POST /:id/execution                    ▼
 └──────────┘ ─────────────────────────►       audit log
     │
     ▼
   result
```

## Features

- **Zero dependencies** — uses native `fetch` + `AbortController`
- **Dual ESM/CJS** — works in any modern Node project
- **First-class TypeScript** — fully typed, including narrow error subclasses
- **Idempotency** via deterministic key hashing — safe to retry from anywhere
- **Client-side redaction** — sensitive fields never leave your process plaintext (applied to tool args AND the execution excerpt)
- **Bounded waiting** via `timeoutMs` (first-class `AbortSignal` cancellation is on the roadmap — not shipped yet)
- **Human edits honored** — if an approver edits the args, the edited args execute (or a typed error is thrown), never the original ones
- **Single-shot execution reporting** — awaited before your call returns, closing the audit loop reliably on serverless
- **Typed errors** — `PliuzRejectedError`, `PliuzApprovalExpiredError`, `PliuzPolicyError`, etc.
- **Vercel AI SDK adapter** — `gatedTool()` wraps `tool({...})` from `ai` so existing AI SDK agents gate transparently

---

## API

### `gated()` — the headline

```typescript
import { gated } from '@pliuz/sdk'

const wrapped = gated(
  {
    policy: 'refund',                  // Pliuz policy slug (optional)
    redact: ['customer.ssn'],          // Dotted paths to strip BEFORE sending
    timeoutMs: 300_000,                // Max polling duration (5 min default)
    pollIntervalMs: 2000,              // Time between status checks
    toolName: 'custom_name',           // Override fn.name
    toolArgs: (...args) => ({ ... }),  // Map positional args → tool_args object
    client: pliuz,                     // Reuse a client (default: lazy from env)
    contextMessages: ['extra info for the human'],
    sessionId: 'trace-abc',
    originator: { type: 'user', id: 'user-42' },
  },
  async (...args) => { ... },
)
```

**Why `toolArgs`**: JS lacks named-parameter introspection. By default, all positional args go to `{ args: [...] }`. Provide a `toolArgs` mapper to get cleaner audit logs.

### Errors

```typescript
import {
  PliuzError,                     // base
  PliuzApiError,                  // any 4xx/5xx from Pliuz API
  PliuzAuthError,                 // 401 — bad/missing key
  PliuzForbiddenError,            // 403 — agent mismatch
  PliuzNotFoundError,             // 404
  PliuzConflictError,             // 409 — duplicate execution report
  PliuzValidationError,           // 400 — invalid body
  PliuzPolicyError,               // 422 — no policy matched
  PliuzRateLimitError,            // 429
  PliuzServerError,               // 5xx
  PliuzNetworkError,              // connection failed
  PliuzTimeoutError,              // request timed out
  PliuzRejectedError,             // human said no
  PliuzApprovalExpiredError,      // SLA expired before human decided
  PliuzApprovalTimeoutError,      // SDK polling gave up
} from '@pliuz/sdk'

try {
  await issueRefund(...)
} catch (e) {
  if (e instanceof PliuzRejectedError) {
    console.log('Human rejected:', e.reason)
    return
  }
  if (e instanceof PliuzApprovalTimeoutError) {
    // Poll later via client.getApproval(e.approvalId)
  }
  throw e
}
```

### Low-level client

```typescript
import { PliuzClient } from '@pliuz/sdk'

const pliuz = new PliuzClient()  // reads PLIUZ_API_KEY

const created = await pliuz.createApproval({
  tool_name: 'refund',
  tool_args: { amount: 100 },
  idempotency_key: 'abc-123',
})

const fetched = await pliuz.getApproval(created.id)

await pliuz.reportExecution(created.id, {
  status: 'success',
  latency_ms: 42,
})
```

### Redaction

```typescript
import { applyRedaction } from '@pliuz/sdk'

const clean = applyRedaction(
  { customer: { ssn: '123-45-6789', id: 'cus_x' } },
  ['customer.ssn'],
)
// { customer: { ssn: '<redacted>', id: 'cus_x' } }
```

Supports dotted paths and `[*]` for array wildcards:

```typescript
applyRedaction({ items: [{ card: '...' }] }, ['items[*].card'])
```

Input is never mutated — returns a deep clone.

### Vercel AI SDK integration (optional)

```bash
npm install ai
```

```typescript
import { tool, generateText } from 'ai'
import { z } from 'zod'
import { gatedTool } from '@pliuz/sdk/adapters/ai'

const issueRefund = gatedTool(
  { policy: 'refund', redact: ['customer.ssn'] },
  tool({
    description: 'Issue a refund to a customer',
    parameters: z.object({
      customer_id: z.string(),
      amount_cents: z.number().int().positive(),
    }),
    execute: async ({ customer_id, amount_cents }) =>
      stripe.refunds.create({ customer: customer_id, amount: amount_cents }),
  }),
)

const { text } = await generateText({
  model: openai('gpt-4o'),
  tools: { issueRefund },
  prompt: 'Refund cus_123 for $50',
})
```

The wrapped tool preserves `description` and `parameters` — the LLM sees it identically. Only the execution path is gated.

---

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PLIUZ_API_KEY` | _(required)_ | Per-agent API key. `pli_live_...` format. |
| `PLIUZ_BASE_URL` | `https://pliuz.com` | Override for self-hosted or staging. |

All env vars can be passed as `PliuzClient` constructor options:

```typescript
new PliuzClient({ apiKey: 'pli_live_...', baseUrl: 'https://pliuz.mycompany.com' })
```

---

## Production tips

### Idempotency — read this before relying on it

`gated()` automatically generates a deterministic `idempotency_key` per call from `(tool_name, args, sessionId)`. The key is hashed over the **pre-redaction** args (only the truncated SHA-256 leaves your process), so two calls that differ only in a redacted field get **different** keys — each needs its own approval.

**Important:** the backend currently dedupes on this key with **no time window** — a `(tool_name, args, sessionId)` combination that was approved once is replayed as approved on every identical future call (and a rejected one stays rejected). The dedupe exists for HTTP-retry safety, but with the default `sessionId: undefined` it also applies across runs and days. **If your agent legitimately repeats identical calls (crons, recurring jobs), set a per-run `sessionId`** so each run gets its own approval:

```typescript
const refund = gated(
  { policy: 'refund', sessionId: runId },  // scope approvals to this run
  async (id: string, cents: number) => { /* ... */ },
)
```

Within one run, retries are then safe: same args → one approval request, one human decision.

> A bounded server-side dedupe window is planned; until then treat the replay semantics above as the contract.

### Cross-language idempotency

The hash algorithm matches the [Python SDK](https://pypi.org/project/pliuz/) for ASCII string/integer payloads. Known divergence: non-ASCII strings and float-typed numbers serialize differently between `JSON.stringify` and Python's `json.dumps`, producing different keys — don't rely on cross-language dedupe for those payloads yet.

### When the approver edits the args

If a human decides with **Edit & Approve**, `gated()` executes the **edited** `final_args`, never the original call. With the default `toolArgs` mapper this is automatic. With a custom `toolArgs` mapper, provide `applyFinalArgs` to map the edited object back onto your function's arguments — otherwise the SDK throws `PliuzEditNotApplicableError` (it refuses to run args the human did not approve):

```typescript
const refund = gated(
  {
    toolArgs: (id: string, cents: number) => ({ customer_id: id, amount_cents: cents }),
    applyFinalArgs: (fa, [id]) => [id, fa.amount_cents as number] as const,
  },
  async (id: string, cents: number) => { /* ... */ },
)
```

### Custom timeouts per call

- **Live user-facing**: `timeoutMs: 30_000`
- **Background jobs**: `timeoutMs: 86_400_000` (24 h)
- **Critical security gates**: don't use `gated()` — use a synchronous Pliuz dashboard flow

### When `gated()` rejects mid-execution

If polling exceeds `timeoutMs`, you get `PliuzApprovalTimeoutError`. **Your wrapped function never runs.** The approval may still resolve later server-side — handle the retry with `pliuz.getApproval(e.approvalId)`.

### Edge / Bun / Deno

The HTTP layer uses native `fetch` + `AbortController`, but `gated()` imports `node:crypto` at module load — so today the SDK requires a Node-compatible runtime: **Node ≥ 18.17, Bun, Deno (via `npm:`), and Cloudflare Workers with `nodejs_compat`**. **Vercel Edge runtime is NOT supported yet** (no `node:crypto` there); use the Node.js runtime for routes that import this SDK. A Web-Crypto build is on the roadmap.

---

## Versioning

This SDK follows [SemVer](https://semver.org). The current line is `0.x.y` — minor versions may include breaking changes until `1.0.0`.

| Surface | Stability |
|---|---|
| `gated`, `PliuzClient` | Stable across 0.x patches |
| `errors.*` | Stable across 0.x patches |
| `adapters/*` | Experimental — may shift before 1.0 |

---

## Examples

See [`examples/`](./examples) for runnable scripts:

- [`basic.ts`](./examples/basic.ts) — bare `PliuzClient` (no wrapper)
- [`gated-basic.ts`](./examples/gated-basic.ts) — `gated()` happy path
- [`vercel-ai-agent.ts`](./examples/vercel-ai-agent.ts) — Vercel AI SDK agent with gated tools

---

## Links

- **Docs**: https://pliuz.com/docs
- **GitHub**: https://github.com/pliuz/pliuz-ts
- **Issues**: https://github.com/pliuz/pliuz-ts/issues
- **Python SDK**: [`pliuz`](https://pypi.org/project/pliuz/)

---

## License

[Apache 2.0](./LICENSE). The Pliuz platform itself is proprietary — this SDK is the public client only.
