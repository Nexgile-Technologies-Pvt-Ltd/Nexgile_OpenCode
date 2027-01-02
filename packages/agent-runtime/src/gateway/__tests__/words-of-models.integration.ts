/** Which calls say that a model wrote their text, so that an email can say so (docs/agents/written-by-ai.md). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

const LETTER = 'Dear Otto, we have looked at your invoice once more. The second position was counted twice, and we are sorry for it.'
let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
  w.package = refundsPackage()
  for (const id of ['send-letter', 'close-month']) Object.assign((w.package.actions[id]!.input as { properties: object }).properties, { text: { type: 'string', maxLength: 5_000 } })
  // a system with keys gets a lost call once more
  Object.assign(w.package.actions['send-letter']!, { key_sent_as: { header: 'Idempotency-Key' } })
  w.restart()
})
afterAll(() => w.drop())

/** What the call of this letter said, and the one that went after it when it was lost. */
async function said(text: string, change: Partial<ActionRequest>, next: typeof w.finance.next = []): Promise<Array<true | undefined>> {
  w.finance.writes.length = 0
  w.finance.next = next
  const ofStep = change.agentId === null
  const request = book(await w.newRun(undefined, ofStep ? 'workflow' : undefined), { tool: { kind: 'action', id: ofStep ? 'close-month' : 'send-letter' }, ...change })
  expect(await w.gateway.act({ ...request, input: { ...(!ofStep && { invoiceId: request.input.invoiceId! }), text } })).toMatchObject({ kind: 'done' })
  return w.finance.writes.map(({ aiWords }) => aiWords)
}

test('a letter that an agent writes says so, and a number or a name that it gives does not', async () => {
  expect(await said(LETTER, {})).toEqual([true])
  expect(await said('Otto Otter', {})).toEqual([undefined])
})
test('a step says it itself: the words of a template are those of the company', async () => {
  expect(await said(LETTER, { agentId: null })).toEqual([undefined])
  expect(await said(LETTER, { agentId: null, aiWords: true })).toEqual([true])
})
test('a call that goes once more because the first one was lost says the same', async () => {
  expect(await said(LETTER, {}, ['loses_call'])).toEqual([true, true])
})
