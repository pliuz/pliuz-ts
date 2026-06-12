/**
 * The `gated()` wrapper — the headline API of the Pliuz TypeScript SDK.
 *
 * Wraps any function (sync or async) so every call is gated by a Pliuz
 * approval request. The wrapped function always returns `Promise<TResult>`
 * even if the original is synchronous — gating is inherently async because
 * it involves an HTTP call.
 *
 * @example
 *   import { gated } from '@pliuz/sdk'
 *
 *   const issueRefund = gated(
 *     {
 *       policy: 'refund',
 *       redact: ['customer.ssn'],
 *       toolArgs: (customerId: string, amountCents: number) => ({
 *         customer_id: customerId,
 *         amount_cents: amountCents,
 *       }),
 *     },
 *     async (customerId, amountCents) => stripe.refund(customerId, amountCents),
 *   )
 *
 *   const result = await issueRefund('cus_123', 5000)
 */

import { createHash } from 'node:crypto'

import { PliuzClient } from './client.js'
import {
  PliuzApprovalExpiredError,
  PliuzApprovalTimeoutError,
  PliuzEditNotApplicableError,
  PliuzRejectedError,
} from './errors.js'
import { applyRedaction, REDACTED_PLACEHOLDER } from './redaction.js'
import type {
  ApprovalRequest,
  ExecutionStatus,
  Originator,
} from './types.js'

export const DEFAULT_GATED_TIMEOUT_MS = 300_000 // 5 min — matches Pliuz default SLA
export const DEFAULT_GATED_POLL_INTERVAL_MS = 2000

export interface GatedOptions<TArgs extends readonly unknown[]> {
  /** Policy slug to bind this gate to. Default: backend resolves by toolName. */
  policy?: string

  /** Redaction paths applied to tool_args BEFORE sending. */
  redact?: readonly string[]

  /** Override the tool name. Default: `fn.name` (may be empty for anonymous). */
  toolName?: string

  /**
   * Map the wrapped function's args into a tool_args object.
   * Default: `(...args) => ({ args })` — wraps all positional args under
   * a single `args` key. Provide a custom mapper for cleaner audit trails.
   */
  toolArgs?: (...args: TArgs) => Record<string, unknown>

  /** Max ms to poll for the approval to resolve. Throws on timeout. */
  timeoutMs?: number

  /** Ms between GET /approvals/:id polls. */
  pollIntervalMs?: number

  /** Reuse an existing PliuzClient. Default: `new PliuzClient()`. */
  client?: PliuzClient

  /** Optional context for the human approver. */
  contextMessages?: readonly string[]

  /** Optional session id (groups related approvals in the UI). */
  sessionId?: string

  /** Optional originator (default: { type: 'system' }). */
  originator?: Originator

  /**
   * Map human-EDITED args (approval decided with action='edit') back onto
   * the wrapped function's argument tuple. Required to honor edits when a
   * custom `toolArgs` mapper is used (the SDK cannot invert an arbitrary
   * mapper). Without it, an edited approval throws
   * PliuzEditNotApplicableError instead of executing the original args.
   */
  applyFinalArgs?: (finalArgs: Record<string, unknown>, originalArgs: TArgs) => TArgs
}

const TERMINAL_OK = new Set<string>(['approved'])
const TERMINAL_REJECT = new Set<string>(['rejected'])
const TERMINAL_EXPIRED = new Set<string>(['expired'])

/**
 * Wrap a function so every call is gated by Pliuz.
 *
 * The returned function ALWAYS returns a Promise, even if the input is sync.
 * This is intentional — gating necessarily involves async HTTP calls.
 */
export function gated<TArgs extends readonly unknown[], TResult>(
  options: GatedOptions<TArgs>,
  fn: (...args: TArgs) => Promise<TResult> | TResult,
): (...args: TArgs) => Promise<TResult> {
  const toolName = options.toolName ?? (fn.name || 'anonymous')
  const toolArgsMapper =
    options.toolArgs ??
    ((...args: TArgs): Record<string, unknown> => ({ args: args as unknown as unknown[] }))
  const timeoutMs = options.timeoutMs ?? DEFAULT_GATED_TIMEOUT_MS
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_GATED_POLL_INTERVAL_MS
  const redactPaths = options.redact

  return async (...args: TArgs): Promise<TResult> => {
    const activeClient = options.client ?? new PliuzClient()
    const rawArgs = toolArgsMapper(...args)
    const sendArgs = redactPaths && redactPaths.length > 0
      ? applyRedaction(rawArgs, redactPaths)
      : rawArgs
    // Key over PRE-redaction args: hashing the redacted payload collapses
    // calls that differ only in a redacted field (two transfers to different
    // IBANs) into one key — the second would replay the first's approval.
    // Only the truncated SHA-256 leaves the process, never the raw values.
    const idempotencyKey = idempotencyKeyFor(toolName, rawArgs, options.sessionId)
    const metadata: Record<string, unknown> = {}
    if (options.policy) metadata.policy = options.policy

    const response = await activeClient.createApproval({
      tool_name: toolName,
      tool_args: sendArgs,
      context_messages: options.contextMessages ?? null,
      originator: options.originator,
      session_id: options.sessionId ?? null,
      client_metadata: Object.keys(metadata).length > 0 ? metadata : null,
      idempotency_key: idempotencyKey,
    })

    const approvalId = response.id

    if (TERMINAL_REJECT.has(response.status)) {
      throw new PliuzRejectedError(approvalId, response.message ?? null)
    }
    if (TERMINAL_EXPIRED.has(response.status)) {
      throw new PliuzApprovalExpiredError(approvalId)
    }

    let approval: ApprovalRequest | null = null
    if (!TERMINAL_OK.has(response.status)) {
      // Poll
      const deadline = Date.now() + timeoutMs
      while (true) {
        if (Date.now() >= deadline) {
          throw new PliuzApprovalTimeoutError(approvalId, timeoutMs)
        }
        await sleep(pollIntervalMs)
        approval = await activeClient.getApproval(approvalId)
        if (terminalOrThrow(approval)) break
      }
    } else if (response.is_replay) {
      // Replayed already-approved request: a human may have EDITED the args
      // (final_args). Fresh auto-approvals can't carry edits — skip the fetch.
      approval = await activeClient.getApproval(approvalId)
    }

    // Honor human edits: execute final_args, NEVER the original args when
    // the approver changed them.
    let callArgs = args
    const finalArgs = approval?.final_args ?? null
    if (finalArgs) {
      callArgs = resolveEditedArgs(approvalId, rawArgs, finalArgs, args, options)
    }

    // Execute + report. The report is AWAITED: on serverless (Vercel/Lambda)
    // the runtime freezes once the handler resolves, so a fire-and-forget
    // report is routinely never sent — silently losing the audit loop.
    const started = Date.now()
    try {
      const result = await fn(...callArgs)
      const latencyMs = Date.now() - started
      await safeReport(activeClient, approvalId, 'success', null, latencyMs, result, redactPaths)
      return result
    } catch (e) {
      const latencyMs = Date.now() - started
      const errMsg = e instanceof Error ? e.message : String(e)
      await safeReport(activeClient, approvalId, 'error', errMsg.slice(0, 2000), latencyMs, null, redactPaths)
      throw e
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function idempotencyKeyFor(
  toolName: string,
  toolArgs: Record<string, unknown>,
  sessionId: string | undefined,
): string {
  const payload = JSON.stringify(
    { tool: toolName, args: toolArgs, session: sessionId ?? null },
    Object.keys({ tool: 0, args: 0, session: 0 }).sort(),
  )
  // Canonicalize via sorted-key JSON stringify for deterministic hash
  const canonical = canonicalJSON({ tool: toolName, args: toolArgs, session: sessionId ?? null })
  void payload // silence unused
  return 'g_' + createHash('sha256').update(canonical).digest('hex').slice(0, 30)
}

function canonicalJSON(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJSON).join(',') + ']'
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return (
    '{' +
    keys.map((k) => JSON.stringify(k) + ':' + canonicalJSON(obj[k])).join(',') +
    '}'
  )
}

/**
 * Merge human-edited final_args over the original raw args. final_args is
 * authoritative (the edit modal pre-fills the FULL tool_args JSON), except
 * values left as the redaction placeholder — those are echoes of what we
 * sent; restore the original raw value rather than executing '<redacted>'.
 */
function mergeFinalArgs(raw: unknown, final: unknown): unknown {
  if (isPlainRecord(raw) && isPlainRecord(final)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(final)) {
      out[k] = k in raw ? mergeFinalArgs(raw[k], v) : v
    }
    return out
  }
  if (final === REDACTED_PLACEHOLDER) return raw
  return final
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Map human-edited args back onto the wrapped function's argument tuple.
 *
 * - custom `applyFinalArgs` mapper → caller decides.
 * - default toolArgs mapper ({ args: [...] }) → use the edited array.
 * - custom toolArgs mapper without applyFinalArgs → PliuzEditNotApplicableError:
 *   executing the ORIGINAL args after a human approved something ELSE would
 *   make the audit trail misrepresent what was approved vs executed.
 */
function resolveEditedArgs<TArgs extends readonly unknown[]>(
  approvalId: string,
  rawArgs: Record<string, unknown>,
  finalArgs: Record<string, unknown>,
  originalArgs: TArgs,
  options: GatedOptions<TArgs>,
): TArgs {
  const merged = mergeFinalArgs(rawArgs, finalArgs) as Record<string, unknown>
  if (options.applyFinalArgs) {
    return options.applyFinalArgs(merged, originalArgs)
  }
  if (options.toolArgs === undefined && Array.isArray(merged.args)) {
    return merged.args as unknown as TArgs
  }
  throw new PliuzEditNotApplicableError(approvalId, merged)
}

function terminalOrThrow(approval: ApprovalRequest): boolean {
  if (TERMINAL_OK.has(approval.status)) return true
  if (TERMINAL_REJECT.has(approval.status)) {
    throw new PliuzRejectedError(approval.id, approval.decision_reason)
  }
  if (TERMINAL_EXPIRED.has(approval.status)) {
    throw new PliuzApprovalExpiredError(approval.id)
  }
  return false
}

async function safeReport(
  client: PliuzClient,
  approvalId: string,
  status: ExecutionStatus,
  errorMessage: string | null,
  latencyMs: number,
  result: unknown,
  redactPaths: readonly string[] | undefined,
): Promise<void> {
  let excerpt: string | null = null
  if (result != null) {
    // The caller's redact paths apply to the RESULT too: a tool that
    // receives a redacted SSN often returns it. Without this the excerpt
    // re-leaked exactly the fields marked as never-leave-process.
    const toDump = redactPaths && redactPaths.length > 0 && isPlainRecord(result)
      ? applyRedaction(result, redactPaths)
      : result
    try {
      excerpt = JSON.stringify(toDump).slice(0, 2000)
    } catch {
      excerpt = String(toDump).slice(0, 2000)
    }
  }
  try {
    await client.reportExecution(approvalId, {
      status,
      error: errorMessage,
      latency_ms: latencyMs,
      target_response_excerpt: excerpt,
    })
  } catch {
    // Intentionally swallow — if reporting fails the audit log surfaces
    // 'execution unreported' but we don't want to crash the caller's flow.
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
