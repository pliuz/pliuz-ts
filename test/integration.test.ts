/**
 * End-to-end integration tests against a real Pliuz backend.
 *
 * Skipped unless PLIUZ_INTEGRATION_API_KEY is set. Same convention as the
 * Python integration suite (sdk-python/tests/test_integration.py).
 *
 * Usage locally:
 *   PLIUZ_INTEGRATION_API_KEY=pl_... npm test -- test/integration.test.ts
 */

import { describe, expect, it } from 'vitest'
import { PliuzClient, PliuzPolicyError, gated } from '../src/index.js'

const KEY = process.env.PLIUZ_INTEGRATION_API_KEY
const URL = process.env.PLIUZ_INTEGRATION_BASE_URL ?? 'https://pliuz-dev.vercel.app'

// describe.skipIf returns a no-op describe when condition is true → body never
// registers tests AND the PliuzClient constructor never runs. Critical: without
// this guard, instantiating PliuzClient at module load throws when KEY is unset.
const describeIfKey = KEY ? describe : describe.skip

describeIfKey('integration: real backend', () => {
  // Client constructed lazily inside `it` blocks so module load is safe.
  const makeClient = (): PliuzClient =>
    new PliuzClient({ apiKey: KEY!, baseUrl: URL, timeoutMs: 30_000 })

  it('can create an approval (or get a clean 422 with no matching policy)', async () => {
    const client = makeClient()
    try {
      const response = await client.createApproval({
        tool_name: 'sdk_integration_test',
        tool_args: { probe: 'ok', ts: 'ignore_me' },
        idempotency_key: 'sdk-int-test-ts-001',
        context_messages: ['Automated SDK integration test from TypeScript.'],
      })
      expect(response.id).toBeTruthy()
      expect(['pending', 'approved', 'rejected']).toContain(response.status)

      // Round-trip GET
      const fetched = await client.getApproval(response.id)
      expect(fetched.id).toBe(response.id)
    } catch (e) {
      // Backend has no matching policy → 422. Still proves auth + serialization worked.
      if (!(e instanceof PliuzPolicyError)) throw e
    }
  })

  it('gated() against real backend produces idempotent replay', async () => {
    const client = makeClient()
    const fn = gated(
      { client, timeoutMs: 10_000, pollIntervalMs: 1000 },
      async (probe: string): Promise<{ ok: string; probe: string }> => ({
        ok: 'yes',
        probe,
      }),
    )

    try {
      const r1 = await fn('ok')
      const r2 = await fn('ok')
      expect(r1).toEqual({ ok: 'yes', probe: 'ok' })
      expect(r2).toEqual({ ok: 'yes', probe: 'ok' })
    } catch (e) {
      if (e instanceof PliuzPolicyError) {
        // Skip silently — no matching policy on the test backend.
        return
      }
      throw e
    }
  })
})

// Make sure the file always has at least one test even when KEY is unset.
describe('integration scaffold', () => {
  it('integration suite is reachable', () => {
    // Trivial sanity test so vitest doesn't flag the file as empty
    // when describe.skip evaluates the outer block as no-op.
    expect(true).toBe(true)
  })
})
