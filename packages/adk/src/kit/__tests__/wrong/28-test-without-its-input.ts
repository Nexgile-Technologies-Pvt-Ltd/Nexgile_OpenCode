/** Wrong on purpose. A test starts the workflow with its whole input. The letter is missing. */
import { testCase } from '@nexgile/adk'
import { refund } from '../../../../examples/refund/src/index.ts'

export const wrong = testCase('wrong', {
  workflow: refund,
  // tsc: TS2322 Property 'letter' is missing in type '{ invoiceId: string; }'
  input: { invoiceId: 'INV-1' },
  expect: { result: 'booked' },
})
