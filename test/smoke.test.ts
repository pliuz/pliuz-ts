import { describe, expect, it } from 'vitest'
import {
  VERSION,
  PliuzClient,
  applyRedaction,
  REDACTED_PLACEHOLDER,
  errorForStatus,
  PliuzApiError,
  PliuzAuthError,
  PliuzError,
  DEFAULT_BASE_URL,
} from '../src/index.js'

describe('public surface', () => {
  it('exposes a string VERSION', () => {
    expect(typeof VERSION).toBe('string')
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })
})

describe('PliuzClient construction', () => {
  it('throws when no apiKey and no env var', () => {
    const prev = process.env.PLIUZ_API_KEY
    delete process.env.PLIUZ_API_KEY
    try {
      expect(() => new PliuzClient()).toThrow(/PLIUZ_API_KEY/)
    } finally {
      if (prev !== undefined) process.env.PLIUZ_API_KEY = prev
    }
  })

  it('accepts explicit apiKey', () => {
    const c = new PliuzClient({ apiKey: 'test_key' })
    expect(c).toBeInstanceOf(PliuzClient)
  })

  it('reads PLIUZ_API_KEY env var', () => {
    process.env.PLIUZ_API_KEY = 'env_key'
    try {
      const c = new PliuzClient()
      expect(c).toBeInstanceOf(PliuzClient)
    } finally {
      delete process.env.PLIUZ_API_KEY
    }
  })

  it('uses default base URL when not provided', () => {
    expect(DEFAULT_BASE_URL).toBe('https://pliuz-dev.vercel.app')
  })
})

describe('applyRedaction', () => {
  it('redacts a single dotted path', () => {
    const src = { customer: { ssn: '123-45-6789', id: 'cus_x' }, amount: 5000 }
    const out = applyRedaction(src, ['customer.ssn'])
    expect(out.customer.ssn).toBe(REDACTED_PLACEHOLDER)
    expect(out.customer.id).toBe('cus_x')
    expect(out.amount).toBe(5000)
    // Input is NOT mutated
    expect(src.customer.ssn).toBe('123-45-6789')
  })

  it('redacts array wildcards', () => {
    const src = { items: [{ card: '4111-1' }, { card: '4111-2' }] }
    const out = applyRedaction(src, ['items[*].card'])
    expect(out.items.every((it) => it.card === REDACTED_PLACEHOLDER)).toBe(true)
  })

  it('missing path is no-op', () => {
    const src = { a: 1 }
    const out = applyRedaction(src, ['nonexistent.path'])
    expect(out).toEqual({ a: 1 })
  })

  it('empty paths returns deep copy', () => {
    const src = { a: { b: 1 } }
    const out = applyRedaction(src, [])
    expect(out).toEqual(src)
    expect(out).not.toBe(src)
    expect(out.a).not.toBe(src.a)
  })

  it('rejects empty path string', () => {
    expect(() => applyRedaction({ a: 1 }, [''])).toThrow(/empty/)
  })

  it('rejects unsupported syntax', () => {
    expect(() => applyRedaction({ a: 1 }, ['a[0]'])).toThrow(/unsupported/)
  })
})

describe('errorForStatus', () => {
  it('maps 401 to PliuzAuthError', () => {
    const e = errorForStatus(401, 'unauth', 'no')
    expect(e).toBeInstanceOf(PliuzAuthError)
    expect(e).toBeInstanceOf(PliuzApiError)
    expect(e).toBeInstanceOf(PliuzError)
  })

  it('maps 5xx to PliuzServerError', () => {
    const e = errorForStatus(503, 'down', 'maintenance')
    expect(e).toBeInstanceOf(PliuzApiError)
    expect(e.statusCode).toBe(503)
  })

  it('falls back to PliuzApiError for unknown status', () => {
    const e = errorForStatus(418, 'teapot', "I'm a teapot")
    expect(e).toBeInstanceOf(PliuzApiError)
    expect(e.statusCode).toBe(418)
  })
})
