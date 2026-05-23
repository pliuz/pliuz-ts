/**
 * gated() — the headline API. Wrap a function, call it normally.
 *
 * The wrapper handles create + poll + execute + report internally.
 *
 * Run:
 *   export PLIUZ_API_KEY=pli_live_...
 *   npx tsx examples/gated-basic.ts
 */

import { gated, PliuzRejectedError } from '@pliuz/sdk'

interface Customer {
  id: string
  ssn: string
  dob: string
  email: string
}

const issueRefund = gated(
  {
    policy: 'refund',
    redact: ['customer.ssn', 'customer.dob'], // never leave plaintext
    timeoutMs: 120_000, // give the human 2 minutes
    // toolArgs maps positional args into a named dict for Pliuz audit log
    toolArgs: (customerId: string, amountCents: number, customer: Customer) => ({
      customer_id: customerId,
      amount_cents: amountCents,
      customer,
    }),
  },
  async (customerId: string, amountCents: number, _customer: Customer) => {
    console.log(`  → executing refund for ${customerId} ($${(amountCents / 100).toFixed(2)})`)
    // In a real app: await stripe.refunds.create({ customer: customerId, amount: amountCents })
    return { refund_id: 're_fake', amount: amountCents }
  },
)

async function main(): Promise<void> {
  const customer: Customer = {
    id: 'cus_123',
    ssn: '123-45-6789', // ← redacted before send
    dob: '1990-01-01', // ← redacted before send
    email: 'customer@example.com', // ← visible to approver
  }

  try {
    const result = await issueRefund('cus_123', 5000, customer)
    console.log(`Done: ${JSON.stringify(result)}`)
  } catch (e) {
    if (e instanceof PliuzRejectedError) {
      console.log(`Rejected by approver: ${e.reason}`)
      return
    }
    throw e
  }
}

main().catch((e) => {
  console.error('Error:', e)
  process.exit(1)
})
