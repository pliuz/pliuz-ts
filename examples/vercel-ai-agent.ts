/**
 * Vercel AI SDK agent with a gated tool — drop-in for any AI SDK agent.
 *
 * gatedTool() wraps tool({...}) from `ai`. The LLM sees the tool
 * identically (same description, parameters); only execute() is gated.
 *
 * Install:
 *   npm install @pliuz/sdk ai @ai-sdk/openai zod
 *
 * Run:
 *   export PLIUZ_API_KEY=pli_live_...
 *   export OPENAI_API_KEY=sk-...
 *   npx tsx examples/vercel-ai-agent.ts
 */

import { tool, generateText } from 'ai'
import { openai } from '@ai-sdk/openai'
import { z } from 'zod'
import { gatedTool } from '@pliuz/sdk/adapters/ai'

const issueRefund = gatedTool(
  {
    policy: 'refund',
    redact: ['customer_id'], // strip from audit log
  },
  tool({
    description: 'Issue a refund to a customer. Requires human approval.',
    parameters: z.object({
      customer_id: z.string().describe('The Stripe customer ID'),
      amount_cents: z.number().int().positive().describe('Amount to refund in cents'),
    }),
    execute: async ({ customer_id, amount_cents }) => {
      // In a real app: stripe.refunds.create({ customer: customer_id, amount: amount_cents })
      return { refund_id: 're_fake', customer: customer_id, amount: amount_cents }
    },
  }),
)

const getCustomerEmail = tool({
  description: "Look up a customer's email by ID. Safe to run without approval.",
  parameters: z.object({
    customer_id: z.string(),
  }),
  execute: async ({ customer_id }) => {
    void customer_id
    return { email: 'customer@example.com' }
  },
})

async function main(): Promise<void> {
  const { text, toolCalls } = await generateText({
    model: openai('gpt-4o'),
    tools: { issueRefund, getCustomerEmail },
    prompt: 'Refund customer cus_123 for $50. Look up their email first.',
    maxSteps: 5,
  })

  console.log('Final response:', text)
  console.log('Tool calls:', JSON.stringify(toolCalls, null, 2))
}

main().catch((e) => {
  console.error('Error:', e)
  process.exit(1)
})
