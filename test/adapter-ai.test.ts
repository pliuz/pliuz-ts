/**
 * Tests for the Vercel AI SDK adapter.
 *
 * The adapter uses a structural type (AITool) so we don't need to import
 * `ai` itself in tests — we hand-roll matching shapes. This also keeps
 * tests independent of `ai` version churn.
 */

import { describe, expect, it } from 'vitest'
import { gatedTool, type AITool } from '../src/adapters/ai.js'
import { PliuzClient, PliuzRejectedError } from '../src/index.js'

const BASE_URL = 'https://test.pliuz.local'
const APPROVAL_ID = '11111111-1111-1111-1111-111111111111'

interface MockResp {
  status: number
  body: unknown
}

function jsonResp({ status, body }: MockResp): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createResponse(status: string, message = 'ok'): Record<string, unknown> {
  return {
    id: APPROVAL_ID,
    status,
    expires_at: null,
    matched_policy_id: null,
    is_replay: false,
    message,
  }
}

function executionResponse(): Record<string, unknown> {
  return {
    approval_id: APPROVAL_ID,
    execution_status: 'success',
    reported_at: '2026-05-21T00:00:01Z',
    event_seq: 42,
  }
}

function makeFetch(handlers: Array<(url: string, init: RequestInit) => MockResp | null>): {
  fetch: typeof fetch
  calls: Array<{ url: string; method: string; body: unknown }>
} {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ url, method, body })
    for (const h of handlers) {
      const r = h(url, init ?? {})
      if (r) return jsonResp(r)
    }
    return new Response('not mocked', { status: 599 })
  }) as unknown as typeof fetch
  return { fetch: fetchImpl, calls }
}

describe('gatedTool (Vercel AI SDK adapter)', () => {
  it('gates execute() — happy path', async () => {
    const { fetch: f, calls } = makeFetch([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    const client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    interface RefundInput {
      customer_id: string
      amount_cents: number
    }
    const original: AITool<RefundInput, { refunded: number }> = {
      description: 'Issue a refund',
      parameters: { schema: 'placeholder' }, // would be a Zod schema in real use
      execute: async ({ customer_id, amount_cents }) => {
        void customer_id
        return { refunded: amount_cents }
      },
    }

    const wrapped = gatedTool({ client, policy: 'refund' }, original)

    expect(wrapped.description).toBe('Issue a refund')
    expect(wrapped.parameters).toBe(original.parameters)
    expect(typeof wrapped.execute).toBe('function')

    const result = await wrapped.execute!(
      { customer_id: 'cus_123', amount_cents: 500 },
      { messages: [] },
    )
    expect(result).toEqual({ refunded: 500 })

    const createCall = calls.find((c) => c.url.endsWith('/api/v1/approvals'))
    expect((createCall?.body as { tool_name: string }).tool_name).toBe('Issue a refund')
    // tool_args should be the input dict, NOT wrapped in {args:[...]}
    expect((createCall?.body as { tool_args: unknown }).tool_args).toEqual({
      customer_id: 'cus_123',
      amount_cents: 500,
    })
  })

  it('redaction is applied through the adapter', async () => {
    const { fetch: f, calls } = makeFetch([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    const client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const original: AITool<{ ssn: string; name: string }, string> = {
      description: 'do thing',
      parameters: {},
      execute: async ({ name }) => `hello ${name}`,
    }

    const wrapped = gatedTool({ client, redact: ['ssn'] }, original)

    await wrapped.execute!({ ssn: '123-45-6789', name: 'Ada' }, {})

    const createCall = calls.find((c) => c.url.endsWith('/api/v1/approvals'))
    expect((createCall?.body as { tool_args: { ssn: string; name: string } }).tool_args).toEqual({
      ssn: '<redacted>',
      name: 'Ada',
    })
  })

  it('rejection propagates as PliuzRejectedError', async () => {
    const { fetch: f } = makeFetch([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('rejected', 'vetoed') }
          : null,
    ])
    const client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const original: AITool<{ x: number }, number> = {
      description: 'op',
      parameters: {},
      execute: async ({ x }) => x * 2,
    }
    const wrapped = gatedTool({ client }, original)

    await expect(wrapped.execute!({ x: 5 }, {})).rejects.toBeInstanceOf(PliuzRejectedError)
  })

  it('client-side tool (no execute) returns unchanged', () => {
    const clientSideTool: AITool<unknown, unknown> = {
      description: 'client tool',
      parameters: {},
      // no execute
    }
    // PliuzClient instantiation requires env; use explicit key in the call
    const c = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: globalThis.fetch })
    const wrapped = gatedTool({ client: c }, clientSideTool)
    expect(wrapped).toBe(clientSideTool)
  })

  it('uses explicit toolName when provided', async () => {
    const { fetch: f, calls } = makeFetch([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    const client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const original: AITool<{ x: number }, number> = {
      description: 'a very long description that would otherwise become the tool name',
      parameters: {},
      execute: async ({ x }) => x,
    }
    const wrapped = gatedTool({ client, toolName: 'short_name' }, original)
    await wrapped.execute!({ x: 1 }, {})

    const createCall = calls.find((c) => c.url.endsWith('/api/v1/approvals'))
    expect((createCall?.body as { tool_name: string }).tool_name).toBe('short_name')
  })
})
