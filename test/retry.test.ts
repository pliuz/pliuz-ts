/**
 * Tests that explicitly exercise the HTTP retry / backoff logic.
 *
 * We can't easily monkey-patch backoffMs (private), but we can use very
 * short pollIntervalMs and many quick failures — total runtime stays in
 * the low-hundreds-of-ms.
 */

import { describe, expect, it } from 'vitest'
import {
  PliuzClient,
  PliuzNetworkError,
  PliuzServerError,
  PliuzValidationError,
} from '../src/index.js'

const BASE_URL = 'https://test.pliuz.local'

const APPROVAL_FIXTURE = {
  id: 'x',
  tenant_id: 't',
  agent_id: 'a',
  tool_id: null,
  tool_name: 'x',
  tool_args: {},
  final_args: null,
  context_messages: null,
  originator: { type: 'system', id: null },
  session_id: null,
  client_metadata: null,
  idempotency_key: null,
  status: 'approved',
  matched_policy_id: null,
  approver_user_id: null,
  decision_reason: null,
  expires_at: null,
  decided_at: null,
  execution_status: null,
  execution_reported_at: null,
  created_at: '2026-05-21T00:00:00Z',
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function sequenceFetch(responses: Array<() => Response | Promise<Response>>): {
  fetch: typeof fetch
  callCount: () => number
} {
  let i = 0
  const fetchImpl = (async () => {
    const handler = responses[i]
    i += 1
    if (!handler) throw new Error('sequenceFetch exhausted')
    return handler()
  }) as unknown as typeof fetch
  return { fetch: fetchImpl, callCount: () => i }
}

describe('HTTP retry', () => {
  it('GET retries on 503 then succeeds', async () => {
    const { fetch: f, callCount } = sequenceFetch([
      () => jsonResponse(503, { error: 'down', message: 'maint' }),
      () => jsonResponse(503, { error: 'down', message: 'maint' }),
      () => jsonResponse(200, APPROVAL_FIXTURE),
    ])
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: f,
    })
    const result = await client.getApproval('x')
    expect(result.status).toBe('approved')
    expect(callCount()).toBe(3)
  })

  it('GET exhausts retries then raises PliuzServerError', async () => {
    const responses = Array.from({ length: 6 }, () => () =>
      jsonResponse(503, { error: 'down', message: 'still down' }),
    )
    const { fetch: f, callCount } = sequenceFetch(responses)
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: f,
    })
    await expect(client.getApproval('x')).rejects.toBeInstanceOf(PliuzServerError)
    // initial + 3 retries = 4 calls
    expect(callCount()).toBe(4)
  })

  it('POST without idempotency_key does NOT retry 503', async () => {
    const { fetch: f, callCount } = sequenceFetch([
      () => jsonResponse(503, { error: 'down', message: 'x' }),
      () => jsonResponse(503, { error: 'down', message: 'x' }),
    ])
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: f,
    })
    await expect(
      client.createApproval({ tool_name: 'x', tool_args: {} }),
    ).rejects.toBeInstanceOf(PliuzServerError)
    expect(callCount()).toBe(1)
  })

  it('POST WITH idempotency_key DOES retry 503', async () => {
    const { fetch: f, callCount } = sequenceFetch([
      () => jsonResponse(503, { error: 'down', message: 'x' }),
      () =>
        jsonResponse(201, {
          id: 'i',
          status: 'approved',
          expires_at: null,
          matched_policy_id: null,
          is_replay: false,
          message: 'ok',
        }),
    ])
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: f,
    })
    const result = await client.createApproval({
      tool_name: 'x',
      tool_args: {},
      idempotency_key: 'k',
    })
    expect(result.status).toBe('approved')
    expect(callCount()).toBe(2)
  })

  it('400 client errors never retry', async () => {
    const { fetch: f, callCount } = sequenceFetch([
      () =>
        jsonResponse(400, {
          error: 'invalid_body',
          message: 'tool_name required',
          details: { field: 'tool_name' },
        }),
    ])
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: f,
    })
    let caught: unknown
    try {
      await client.createApproval({
        tool_name: 'x',
        tool_args: {},
        idempotency_key: 'k',
      })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(PliuzValidationError)
    expect((caught as PliuzValidationError).details).toEqual({ field: 'tool_name' })
    expect(callCount()).toBe(1)
  })

  it('Network errors trigger retry path', async () => {
    let i = 0
    const fetchImpl = (async () => {
      i += 1
      if (i < 3) throw new TypeError('fetch failed') // simulates network error
      return jsonResponse(200, APPROVAL_FIXTURE)
    }) as unknown as typeof fetch
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 3,
      fetch: fetchImpl,
    })
    const result = await client.getApproval('x')
    expect(result.status).toBe('approved')
    expect(i).toBe(3)
  })

  it('Network errors exhaust retries', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const client = new PliuzClient({
      apiKey: 'k',
      baseUrl: BASE_URL,
      maxRetries: 2,
      fetch: fetchImpl,
    })
    await expect(client.getApproval('x')).rejects.toBeInstanceOf(PliuzNetworkError)
  })
})
