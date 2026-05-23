/**
 * PliuzClient — the SDK entry point.
 *
 * Reads PLIUZ_API_KEY env var by default (Node only). Apply redaction
 * client-side via `applyRedaction` before passing tool_args; the client
 * does NOT redact for you (separation of concerns — the `gated()` wrapper
 * in Fase 7 will wire them together).
 *
 * @example
 *   import { PliuzClient, applyRedaction } from '@pliuz/sdk'
 *
 *   const pliuz = new PliuzClient()  // reads PLIUZ_API_KEY
 *
 *   const response = await pliuz.createApproval({
 *     tool_name: 'issue_refund',
 *     tool_args: applyRedaction(
 *       { customer: { ssn: '...', id: 'cus_123' }, amount_cents: 5000 },
 *       ['customer.ssn'],
 *     ),
 *     idempotency_key: 'refund-cus_123-2026-05-21-001',
 *   })
 */

import { request } from './_http.js'
import type {
  ApprovalRequest,
  CreateApprovalInput,
  CreateApprovalResponse,
  ExecutionInput,
  ExecutionResult,
} from './types.js'

export const DEFAULT_BASE_URL = 'https://pliuz-dev.vercel.app'
export const DEFAULT_TIMEOUT_MS = 30_000
export const DEFAULT_MAX_RETRIES = 3
export const ENV_API_KEY = 'PLIUZ_API_KEY'
export const ENV_BASE_URL = 'PLIUZ_BASE_URL'

export interface PliuzClientOptions {
  /**
   * Pliuz API key (per-agent). Defaults to `process.env.PLIUZ_API_KEY`.
   * NEVER hardcode in source — read from env or a secrets manager.
   */
  apiKey?: string

  /**
   * Base URL (no trailing slash). Defaults to `process.env.PLIUZ_BASE_URL`
   * or `https://pliuz-dev.vercel.app`.
   */
  baseUrl?: string

  /** Per-request timeout in milliseconds. Default: 30 000. */
  timeoutMs?: number

  /** Max retries for transient failures (network / 5xx / 429). Default: 3. */
  maxRetries?: number

  /**
   * Custom fetch implementation. Defaults to global `fetch` (Node ≥18).
   * Use for testing (MSW, vitest-fetch-mock) or to inject proxy/keepalive.
   */
  fetch?: typeof fetch
}

function resolveApiKey(explicit: string | undefined): string {
  if (explicit) return explicit
  if (typeof process !== 'undefined' && process.env?.[ENV_API_KEY]) {
    return process.env[ENV_API_KEY]
  }
  throw new Error(`Pliuz API key not provided. Pass apiKey or set $${ENV_API_KEY}.`)
}

function resolveBaseUrl(explicit: string | undefined): string {
  if (explicit) return explicit.replace(/\/+$/, '')
  if (typeof process !== 'undefined' && process.env?.[ENV_BASE_URL]) {
    return process.env[ENV_BASE_URL].replace(/\/+$/, '')
  }
  return DEFAULT_BASE_URL
}

function approvalUrl(baseUrl: string, approvalId?: string, suffix?: string): string {
  let path = '/api/v1/approvals'
  if (approvalId) path += `/${encodeURIComponent(approvalId)}`
  if (suffix) path += `/${suffix}`
  return baseUrl + path
}

export class PliuzClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly fetchImpl: typeof fetch

  constructor(options: PliuzClientOptions = {}) {
    this.apiKey = resolveApiKey(options.apiKey)
    this.baseUrl = resolveBaseUrl(options.baseUrl)
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES

    const fetchImpl = options.fetch ?? globalThis.fetch
    if (!fetchImpl) {
      throw new Error(
        'No fetch implementation available. Pliuz requires Node ≥18 or a polyfill.',
      )
    }
    this.fetchImpl = fetchImpl
  }

  /**
   * Create (or idempotently replay) an approval request.
   *
   * With `idempotency_key`, the call retries on network failure without
   * risk of duplicates (backend dedupes within 24h).
   */
  async createApproval(input: CreateApprovalInput): Promise<CreateApprovalResponse> {
    const body = {
      tool_name: input.tool_name,
      tool_args: input.tool_args,
      context_messages: input.context_messages ?? null,
      originator: input.originator ?? { type: 'system' },
      session_id: input.session_id ?? null,
      client_metadata: input.client_metadata ?? null,
      idempotency_key: input.idempotency_key ?? null,
    }
    return request<CreateApprovalResponse>({
      method: 'POST',
      url: approvalUrl(this.baseUrl),
      apiKey: this.apiKey,
      body,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      retryOnPost: Boolean(input.idempotency_key),
      fetchImpl: this.fetchImpl,
    })
  }

  /**
   * Fetch the current state of an approval request.
   * Used by polling in `gated()` to detect status transitions.
   */
  async getApproval(approvalId: string): Promise<ApprovalRequest> {
    return request<ApprovalRequest>({
      method: 'GET',
      url: approvalUrl(this.baseUrl, approvalId),
      apiKey: this.apiKey,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      fetchImpl: this.fetchImpl,
    })
  }

  /**
   * Close the audit loop by reporting the outcome of the gated action.
   *
   * Single-shot: a second call returns 409 (PliuzConflictError).
   * Only the originating agent can report — others get 403 (PliuzForbiddenError).
   */
  async reportExecution(
    approvalId: string,
    input: ExecutionInput,
  ): Promise<ExecutionResult> {
    const body = {
      status: input.status,
      error: input.error ?? null,
      latency_ms: input.latency_ms ?? null,
      target_response_excerpt: input.target_response_excerpt ?? null,
    }
    return request<ExecutionResult>({
      method: 'POST',
      url: approvalUrl(this.baseUrl, approvalId, 'execution'),
      apiKey: this.apiKey,
      body,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      retryOnPost: false,
      fetchImpl: this.fetchImpl,
    })
  }
}
