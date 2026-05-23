/**
 * Vercel AI SDK adapter for Pliuz.
 *
 * Wraps any Vercel AI SDK `Tool` so its `execute` is gated by a Pliuz
 * approval request. The wrapped tool preserves `description` and
 * `parameters` so the LLM sees the tool identically — only the
 * execution path is gated.
 *
 * Install requires `ai >= 4.0` as a peer dependency.
 *
 * @example
 *   import { tool } from 'ai'
 *   import { z } from 'zod'
 *   import { gatedTool } from '@pliuz/sdk/adapters/ai'
 *
 *   const issueRefund = gatedTool(
 *     { policy: 'refund', redact: ['customer.ssn'] },
 *     tool({
 *       description: 'Issue a refund to a customer',
 *       parameters: z.object({
 *         customer_id: z.string(),
 *         amount_cents: z.number().int().positive(),
 *       }),
 *       execute: async ({ customer_id, amount_cents }) => {
 *         return stripe.refund(customer_id, amount_cents)
 *       },
 *     }),
 *   )
 */

import { gated } from '../gated.js'
import type { PliuzClient } from '../client.js'
import type { Originator } from '../types.js'

/**
 * Minimal structural type that matches Vercel AI SDK's `Tool<TParams, TResult>`
 * without importing `ai` (it's a peer dep — adapter must work even if absent
 * from a consumer's tsconfig). The shape mirrors the v4 contract.
 */
export interface AITool<TInput, TResult> {
  description?: string
  parameters: unknown
  execute?: (input: TInput, options: unknown) => Promise<TResult> | TResult
  [key: string]: unknown
}

/**
 * Options for `gatedTool`. Mirrors the relevant fields of GatedOptions
 * without the `toolArgs` / `toolName` generic-parametric pieces (the
 * adapter sets toolArgs internally to surface the Vercel-AI input dict
 * directly as the Pliuz tool_args).
 */
export interface GatedToolOptions {
  policy?: string
  redact?: readonly string[]
  /**
   * Override the tool name reported to Pliuz. Defaults to the tool's
   * `description` (first 64 chars) or `'ai_tool'` if neither is set.
   */
  toolName?: string
  timeoutMs?: number
  pollIntervalMs?: number
  client?: PliuzClient
  contextMessages?: readonly string[]
  sessionId?: string
  originator?: Originator
}

export const ADAPTER_NAME = 'vercel-ai' as const

/**
 * Wrap a Vercel AI SDK tool so its `execute` is gated by Pliuz.
 *
 * If the tool has no `execute` (e.g. client-side tools), this is a
 * no-op — gating only makes sense on the server side.
 */
export function gatedTool<TInput, TResult>(
  options: GatedToolOptions,
  tool: AITool<TInput, TResult>,
): AITool<TInput, TResult> {
  if (typeof tool.execute !== 'function') {
    // Client-side tool — nothing to gate.
    return tool
  }

  const toolName =
    options.toolName ??
    (typeof tool.description === 'string' ? tool.description.slice(0, 64) : 'ai_tool')

  const originalExecute = tool.execute
  // We bind the Vercel AI 2-arg `(input, options)` execute into a 1-arg
  // closure for `gated()`, which infers TArgs from the wrapped fn. The
  // closure captures `options` per-call via a mutable holder.
  let pendingOptions: unknown = undefined

  const gatedExecute1Arg = gated(
    {
      policy: options.policy,
      redact: options.redact,
      timeoutMs: options.timeoutMs,
      pollIntervalMs: options.pollIntervalMs,
      client: options.client,
      contextMessages: options.contextMessages,
      sessionId: options.sessionId,
      originator: options.originator,
      toolName,
      // Surface the Vercel-AI input dict directly as Pliuz tool_args
      // instead of wrapping in `{ args: [input] }` for cleaner audit logs.
      toolArgs: (input: TInput) =>
        isPlainObject(input) ? input : ({ input } as Record<string, unknown>),
    },
    async (input: TInput) => originalExecute(input, pendingOptions),
  )

  const wrappedExecute: AITool<TInput, TResult>['execute'] = async (input, opts) => {
    pendingOptions = opts
    return gatedExecute1Arg(input)
  }

  return {
    ...tool,
    execute: wrappedExecute,
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
