/**
 * Internal HTTP layer — shared by PliuzClient.
 *
 * Centralizes: header injection, error mapping, exponential-backoff retries
 * for idempotent operations, and JSON parsing.
 *
 * NOT public API — only `PliuzClient` should import from here.
 */

import { VERSION } from './version.js'
import type { ApiErrorBody } from './types.js'
import {
  PliuzApiError,
  PliuzNetworkError,
  PliuzTimeoutError,
  errorForStatus,
} from './errors.js'

// HTTP methods safe to retry without risking duplicate side-effects.
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'])

// Retry-able status codes — server hiccups, NOT client errors.
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504])

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  url: string
  apiKey: string
  body?: Record<string, unknown> | null
  timeoutMs: number
  maxRetries: number
  retryOnPost?: boolean
  fetchImpl: typeof fetch
}

function userAgent(): string {
  return `pliuz-typescript/${VERSION}`
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    'X-Pliuz-Api-Key': apiKey,
    'User-Agent': userAgent(),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
}

function backoffMs(attempt: number, baseMs = 500, capMs = 8000): number {
  // Exponential with full jitter (AWS architecture blog formula).
  const expo = Math.min(capMs, baseMs * 2 ** (attempt - 1))
  return Math.floor(Math.random() * expo)
}

function isRetryable(method: string, status: number, retryOnPost: boolean): boolean {
  if (!RETRYABLE_STATUS.has(status)) return false
  if (IDEMPOTENT_METHODS.has(method)) return true
  if (method === 'POST' && retryOnPost) return true
  return false
}

async function parseError(response: Response): Promise<PliuzApiError> {
  let body: Partial<ApiErrorBody> = {}
  try {
    body = (await response.json()) as Partial<ApiErrorBody>
  } catch {
    /* non-JSON body — fall through with empty */
  }
  const errorCode = body.error ?? 'unknown_error'
  const message = body.message ?? response.statusText ?? 'Pliuz API error'
  const details = body.details
  return errorForStatus(response.status, errorCode, message, details)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function request<T>(opts: RequestOptions): Promise<T> {
  const { method, url, apiKey, body, timeoutMs, maxRetries, retryOnPost = false, fetchImpl } = opts
  const headers = buildHeaders(apiKey)

  let lastError: Error | null = null

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let response: Response
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: body == null ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (e) {
      clearTimeout(timer)
      const isTimeout =
        e instanceof Error &&
        (e.name === 'AbortError' || /abort|timeout/i.test(e.message))
      lastError = isTimeout
        ? new PliuzTimeoutError(`Pliuz request timed out after ${timeoutMs}ms`)
        : new PliuzNetworkError(
            `Pliuz network error: ${e instanceof Error ? e.message : String(e)}`,
            e,
          )
      if (attempt > maxRetries) throw lastError
      await sleep(backoffMs(attempt))
      continue
    }
    clearTimeout(timer)

    if (response.status >= 200 && response.status < 300) {
      try {
        return (await response.json()) as T
      } catch (e) {
        throw new PliuzApiError(
          response.status,
          'invalid_json',
          `Pliuz returned non-JSON 2xx body: ${e instanceof Error ? e.message : String(e)}`,
        )
      }
    }

    if (isRetryable(method, response.status, retryOnPost)) {
      if (attempt > maxRetries) {
        throw await parseError(response)
      }
      await sleep(backoffMs(attempt))
      continue
    }

    throw await parseError(response)
  }

  // Unreachable — the loop always returns or throws.
  throw lastError ?? new PliuzApiError(0, 'exhausted', 'retry loop exhausted unexpectedly')
}
