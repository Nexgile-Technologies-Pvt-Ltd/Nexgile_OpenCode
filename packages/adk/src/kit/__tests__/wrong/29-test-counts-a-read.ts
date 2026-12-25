/** Wrong on purpose. A test counts how often an action happened. A read is no action. */
import { testCase } from '@nexgile/adk'
import { getInvoice, refund } from '../../../../examples/refund/src/index.ts'

export const wrong = testCase('wrong', {
  workflow: refund,
  input: { invoiceId: 'INV-1', letter: 'I want my money back.' },
  // tsc: TS2322 Type '"reads"' is not assignable to type '"actions"'.
  expect: { actions: [{ action: getInvoice, times: 1 }] },
})
