/** What the company has below each email goes from the gateway to the connector (docs/agents/below-emails.md): also with a call that goes once more, and with the yes of whoever is asked. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { BelowEmails } from '../../below-emails/index.ts'
import { DEFAULT_CONTENT_POLICY, parseContentPolicy } from '../../content-checks/index.ts'
import type { ToolConnector } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

const LETTER = 'Dear Otto, we have looked at your invoice once more. The second position was counted twice, and we are sorry for it.'
const [OLD, NEW] = ['Example GmbH, registered in Musterstadt, HRB 12345', 'Example GmbH, registered in Neustadt, HRB 777']
let w: GatewayWorld
const says = (belowEmails: unknown): void => void (w.content = parseContentPolicy({ belowEmails }))
beforeAll(async () => {
  w = await gatewayWorld()
  w.package = refundsPackage()
  Object.assign((w.package.actions['send-letter']!.input as { properties: object }).properties, { text: { type: 'string', maxLength: 5_000 } })
  // an action of the catalogue, whose system takes a key, so that a lost call goes once more
  Object.assign(w.package.connections!.connections.ledgerly!, { kind: 'app', app: 'google-workspace' })
  Object.assign(w.package.actions['send-letter']!, { call: { action: 'send-mail', version: '1' } })
  Object.assign(w.finance, { kind: 'app' })
  w.parts.belowEmails = new BelowEmails({ isOn: () => true, policyOf: async () => w.content })
  const emailOf: NonNullable<ToolConnector['emailOf']> = ({ input }) => (typeof input.text === 'string' ? { text: input.text, to: [] } : null)
  Object.assign(w.finance, { emailOf })
  w.restart()
})
afterEach(() => {
  w.finance.writes.length = 0
  w.finance.onWrite = async () => {}
  w.content = DEFAULT_CONTENT_POLICY
})
afterAll(() => w.drop())

const letter = async (input: object = { text: LETTER }) => {
  const request = book(await w.newRun(), { tool: { kind: 'action', id: 'send-letter' } })
  return { ...request, input: { invoiceId: request.input.invoiceId!, ...input } }
}
const below = () => w.finance.writes.map((call) => call.below)

test('the connector gets the words, and only for an email', async () => {
  says({ text: OLD })
  const request = await letter()
  const notes = [`Below it stands what the company has below each of its emails: ${OLD}`]
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'done', notes })
  expect((await w.events(request.scope.runId)).find(({ type }) => type === 'action.done')).toMatchObject({ notes })
  expect(await w.gateway.act(await letter({}))).not.toHaveProperty('notes')
  expect(below()).toEqual([OLD, undefined])
})

test('a call that goes once more has the same words, also when the company writes others in between', async () => {
  says({ text: OLD })
  w.finance.next = ['loses_call']
  w.finance.onWrite = async () => says({ text: NEW })
  expect(await w.gateway.act(await letter())).toMatchObject({ kind: 'done' })
  expect(below()).toEqual([OLD, OLD])
  expect(await w.gateway.act(await letter())).toMatchObject({ kind: 'done' })
  expect(below()).toEqual([OLD, OLD, NEW])
})

test('a rule that cannot be read stops the letter, and nothing goes out without the words', async () => {
  w.parts.belowEmails = new BelowEmails({ isOn: () => true, policyOf: async () => { throw new Error('The database does not answer.') } })
  expect((await w.gateway.act(await letter()).then(({ kind }) => kind, () => 'thrown'))).not.toBe('done')
  expect(below()).toEqual([])
})
