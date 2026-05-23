/**
 * Bare PliuzClient — create approval, poll, report execution by hand.
 *
 * Use this when you need full control over the flow. For 99% of cases,
 * use gated() — see gated-basic.ts.
 *
 * Run:
 *   export PLIUZ_API_KEY=pli_live_...
 *   npx tsx examples/basic.ts
 */

import { PliuzClient, PliuzPolicyError } from '@pliuz/sdk'

async function main(): Promise<void> {
  const pliuz = new PliuzClient()

  // 1. Submit the approval request.
  let created
  try {
    created = await pliuz.createApproval({
      tool_name: 'example_tool',
      tool_args: { foo: 'bar', value: 42 },
      context_messages: ['Triggered from examples/basic.ts'],
      idempotency_key: 'basic-example-ts-001', // safe to retry
    })
  } catch (e) {
    if (e instanceof PliuzPolicyError) {
      console.log(`No policy matched: ${e.message}`)
      console.log("Create a policy targeting tool_name='example_tool' in the dashboard.")
      return
    }
    throw e
  }

  console.log(`Created approval ${created.id} (status=${created.status})`)

  // 2. Poll if pending. gated() does this for you.
  if (created.status === 'pending') {
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const approval = await pliuz.getApproval(created.id)
      console.log(`  poll #${attempt}: status=${approval.status}`)
      if (approval.status !== 'pending') break
    }
  }

  // 3. Read final state.
  const final = await pliuz.getApproval(created.id)
  if (final.status !== 'approved') {
    console.log(`Not approved: ${final.status} (${final.decision_reason})`)
    return
  }

  // 4. Do the work.
  console.log('Approved — running the gated action.')
  const result = { didSomething: true }

  // 5. Report execution.
  const report = await pliuz.reportExecution(final.id, {
    status: 'success',
    latency_ms: 42,
    target_response_excerpt: JSON.stringify(result),
  })
  console.log(`Reported execution: seq=${report.event_seq}`)
}

main().catch((e) => {
  console.error('Error:', e)
  process.exit(1)
})
