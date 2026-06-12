import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PliuzApprovalExpiredError,
  PliuzApprovalTimeoutError,
  PliuzClient,
  PliuzEditNotApplicableError,
  PliuzRejectedError,
  gated,
} from '../src/index.js'

const BASE_URL = 'https://test.pliuz.local'
const APPROVAL_ID = '11111111-1111-1111-1111-111111111111'

interface MockResponse {
  status: number
  body: unknown
}

function jsonResponse({ status, body }: MockResponse): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function approval(status: string, decisionReason: string | null = null): Record<string, unknown> {
  return {
    id: APPROVAL_ID,
    tenant_id: 'tenant',
    agent_id: 'agent',
    tool_id: null,
    tool_name: 'fake_tool',
    tool_args: {},
    final_args: null,
    context_messages: null,
    originator: { type: 'system', id: null },
    session_id: null,
    client_metadata: null,
    idempotency_key: null,
    status,
    matched_policy_id: null,
    approver_user_id: null,
    decision_reason: decisionReason,
    expires_at: null,
    decided_at: null,
    execution_status: null,
    execution_reported_at: null,
    created_at: '2026-05-21T00:00:00Z',
  }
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

interface RouteCall {
  url: string
  method: string
  body: unknown
}

function makeFetchMock(handlers: Array<(url: string, init: RequestInit) => MockResponse | null>): {
  fetch: typeof fetch
  calls: RouteCall[]
} {
  const calls: RouteCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ url, method, body })
    for (const handler of handlers) {
      const result = handler(url, init ?? {})
      if (result) return jsonResponse(result)
    }
    return new Response('not mocked', { status: 599 })
  }) as unknown as typeof fetch
  return { fetch: fetchImpl, calls }
}

let client: PliuzClient

describe('gated()', () => {
  beforeEach(() => {
    // recreated per test in body
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // -------------------------------------------------------------------------
  // Immediate approval
  // -------------------------------------------------------------------------
  it('executes wrapped fn and reports success when approved immediately', async () => {
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith(`/api/v1/approvals/${APPROVAL_ID}/execution`)
          ? { status: 200, body: executionResponse() }
          : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client }, (x: number, y: number) => x + y)
    const result = await fn(2, 3)
    expect(result).toBe(5)

    expect(calls).toHaveLength(2)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.body).toMatchObject({
      tool_args: { args: [2, 3] },
    })
    expect(calls[1]?.body).toMatchObject({ status: 'success' })
  })

  it('works with async wrapped fn', async () => {
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client }, async (name: string) => `hello ${name}`)
    expect(await fn('world')).toBe('hello world')
  })

  // -------------------------------------------------------------------------
  // Rejected at create
  // -------------------------------------------------------------------------
  it('throws PliuzRejectedError when rejected at create', async () => {
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('rejected', 'not allowed') }
          : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client }, () => 'never')
    await expect(fn()).rejects.toBeInstanceOf(PliuzRejectedError)
  })

  // -------------------------------------------------------------------------
  // Polling: pending → approved
  // -------------------------------------------------------------------------
  it('polls until approved then executes', async () => {
    let pollCount = 0
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) => {
        if (u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET') {
          pollCount += 1
          return { status: 200, body: approval(pollCount === 1 ? 'pending' : 'approved') }
        }
        return null
      },
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      { client, pollIntervalMs: 5, timeoutMs: 2000 },
      () => 'done',
    )
    expect(await fn()).toBe('done')
    expect(pollCount).toBe(2)
  })

  // -------------------------------------------------------------------------
  // Polling: expired
  // -------------------------------------------------------------------------
  it('throws PliuzApprovalExpiredError when poll returns expired', async () => {
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) =>
        u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET'
          ? { status: 200, body: approval('expired') }
          : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client, pollIntervalMs: 5, timeoutMs: 1000 }, () => 'never')
    await expect(fn()).rejects.toBeInstanceOf(PliuzApprovalExpiredError)
  })

  // -------------------------------------------------------------------------
  // Polling: SDK timeout
  // -------------------------------------------------------------------------
  it('throws PliuzApprovalTimeoutError when polling deadline exceeded', async () => {
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) =>
        u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET'
          ? { status: 200, body: approval('pending') }
          : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client, pollIntervalMs: 5, timeoutMs: 30 }, () => 'never')
    await expect(fn()).rejects.toBeInstanceOf(PliuzApprovalTimeoutError)
  })

  // -------------------------------------------------------------------------
  // Wrapped fn raises
  // -------------------------------------------------------------------------
  it('reports error and re-throws when wrapped fn throws', async () => {
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client }, () => {
      throw new Error('boom')
    })
    await expect(fn()).rejects.toThrow('boom')

    const execCall = calls.find((c) => c.url.endsWith('/execution'))
    expect(execCall?.body).toMatchObject({ status: 'error' })
    expect((execCall?.body as { error: string }).error).toContain('boom')
  })

  // -------------------------------------------------------------------------
  // Redaction
  // -------------------------------------------------------------------------
  it('applies redaction to tool_args before send', async () => {
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      {
        client,
        redact: ['payload.ssn'],
        toolArgs: (payload: { ssn: string; id: string }) => ({ payload }),
      },
      (payload: { ssn: string; id: string }) => payload.id,
    )

    await fn({ ssn: '123-45-6789', id: 'cus_x' })

    const createCall = calls.find((c) => c.url.endsWith('/api/v1/approvals'))
    const body = createCall?.body as { tool_args: { payload: { ssn: string; id: string } } }
    expect(body.tool_args.payload.ssn).toBe('<redacted>')
    expect(body.tool_args.payload.id).toBe('cus_x')
  })

  // -------------------------------------------------------------------------
  // Idempotency key determinism
  // -------------------------------------------------------------------------
  it('uses deterministic idempotency_key for same args', async () => {
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated({ client }, (x: number) => x)
    await fn(42)
    await fn(42)

    const creates = calls.filter((c) => c.url.endsWith('/api/v1/approvals'))
    expect(creates).toHaveLength(2)
    const key1 = (creates[0]?.body as { idempotency_key: string }).idempotency_key
    const key2 = (creates[1]?.body as { idempotency_key: string }).idempotency_key
    expect(key1).toBe(key2)
    expect(key1).toMatch(/^g_/)
  })

  it('derives DIFFERENT keys for calls differing only in a redacted field', async () => {
    // Regression: hashing the redacted payload collapsed two transfers to
    // different IBANs into one key — the second replayed the first's approval.
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      {
        client,
        redact: ['iban'],
        toolArgs: (iban: string, cents: number) => ({ iban, cents }),
      },
      (_iban: string, cents: number) => cents,
    )
    await fn('DE89-ALICE', 9000)
    await fn('DE89-MALLORY', 9000)

    const creates = calls.filter((c) => c.url.endsWith('/api/v1/approvals'))
    expect(creates).toHaveLength(2)
    const bodies = creates.map((c) => c.body as { idempotency_key: string; tool_args: { iban: string } })
    // Both payloads redacted on the wire…
    expect(bodies[0]?.tool_args.iban).toBe('<redacted>')
    expect(bodies[1]?.tool_args.iban).toBe('<redacted>')
    // …but the keys MUST differ (hashed pre-redaction).
    expect(bodies[0]?.idempotency_key).not.toBe(bodies[1]?.idempotency_key)
  })

  // -------------------------------------------------------------------------
  // Human edits (final_args)
  // -------------------------------------------------------------------------
  it('executes EDITED args when the approver edited (default toolArgs mapper)', async () => {
    let pollCount = 0
    const editedApproval = {
      ...approval('approved'),
      final_args: { args: [50] }, // human cut 5000 → 50
    }
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) => {
        if (u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET') {
          pollCount += 1
          return { status: 200, body: pollCount === 1 ? approval('pending') : editedApproval }
        }
        return null
      },
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const executedWith: number[] = []
    const fn = gated({ client, pollIntervalMs: 5, timeoutMs: 2000 }, (cents: number) => {
      executedWith.push(cents)
      return cents
    })

    const result = await fn(5000)
    expect(result).toBe(50)
    expect(executedWith).toEqual([50]) // NOT the original 5000
  })

  it('throws PliuzEditNotApplicableError on edit with custom toolArgs mapper (no applyFinalArgs)', async () => {
    let pollCount = 0
    const editedApproval = {
      ...approval('approved'),
      final_args: { amount_cents: 50 },
    }
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) => {
        if (u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET') {
          pollCount += 1
          return { status: 200, body: pollCount === 1 ? approval('pending') : editedApproval }
        }
        return null
      },
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      {
        client,
        pollIntervalMs: 5,
        timeoutMs: 2000,
        toolArgs: (cents: number) => ({ amount_cents: cents }),
      },
      (cents: number) => cents,
    )
    // Refuses to run the ORIGINAL (unapproved) args.
    await expect(fn(5000)).rejects.toBeInstanceOf(PliuzEditNotApplicableError)
  })

  it('honors applyFinalArgs for custom mappers on edited approvals', async () => {
    let pollCount = 0
    const editedApproval = {
      ...approval('approved'),
      final_args: { amount_cents: 50 },
    }
    const { fetch: f } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('pending') }
          : null,
      (u, init) => {
        if (u.includes(`/api/v1/approvals/${APPROVAL_ID}`) && init.method === 'GET') {
          pollCount += 1
          return { status: 200, body: pollCount === 1 ? approval('pending') : editedApproval }
        }
        return null
      },
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      {
        client,
        pollIntervalMs: 5,
        timeoutMs: 2000,
        toolArgs: (cents: number) => ({ amount_cents: cents }),
        applyFinalArgs: (finalArgs) => [finalArgs.amount_cents as number] as const,
      },
      (cents: number) => cents,
    )
    expect(await fn(5000)).toBe(50)
  })

  // -------------------------------------------------------------------------
  // Excerpt redaction + awaited report
  // -------------------------------------------------------------------------
  it('redacts the execution excerpt with the same paths as tool_args', async () => {
    const { fetch: f, calls } = makeFetchMock([
      (u, init) =>
        u.endsWith('/api/v1/approvals') && init.method === 'POST'
          ? { status: 201, body: createResponse('approved') }
          : null,
      (u) =>
        u.endsWith('/execution') ? { status: 200, body: executionResponse() } : null,
    ])
    client = new PliuzClient({ apiKey: 'k', baseUrl: BASE_URL, fetch: f })

    const fn = gated(
      {
        client,
        redact: ['ssn'],
        toolArgs: (ssn: string) => ({ ssn }),
      },
      (ssn: string) => ({ ssn, ok: true }), // tool echoes the sensitive field back
    )
    await fn('123-45-6789')

    // Report is AWAITED, so the call is guaranteed to be recorded by now.
    const execCall = calls.find((c) => c.url.endsWith('/execution'))
    expect(execCall).toBeDefined()
    const excerpt = (execCall?.body as { target_response_excerpt: string }).target_response_excerpt
    expect(excerpt).toContain('<redacted>')
    expect(excerpt).not.toContain('123-45-6789')
  })
})
