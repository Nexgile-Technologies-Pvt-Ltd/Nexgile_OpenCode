/** An account number with a wrong digit never leaves, also when nobody here can see it, and an old wrong one in a system breaks no read (#2215). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const RIGHT = 'DE89370400440532013000'
const GROUPS = 'DE89 3704 0044 0532 0130 00'
/** One digit is another one, and the groups are those of a letter. */
const WRONG = 'DE89 3704 0044 0532 0138 00'

let w: GatewayWorld
let scope: RunScope
/** Another one for each test, because the same payment is never made twice. */
let invoiceId: string
let tests = 0
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  const pkg = refundsPackage()
  const fieldsOf = (schema: unknown) => (schema as { properties: Record<string, DataSchema> }).properties
  fieldsOf(pkg.actions['book-refund']!.input).account = { type: 'string', format: 'iban' }
  pkg.actions['book-refund']!.key = ['${input.invoiceId}', '${input.account}']
  Object.assign(fieldsOf(pkg.reads['get-invoice']!.output), { account: { type: 'string', format: 'iban' }, letter: { type: 'string' } })
  w.package = pkg
  w.restart()
  w.people.clock.forward(24 * 3_600_000)
  scope = await w.newRun()
  w.finance.writes.length = 0
  invoiceId = `inv-${++tests}`
  await w.people.give('ada', 'finance-lead')
})

const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const pay = (account: string, more: { requestKey?: string; amount?: string; note?: string } = {}): Promise<ActionResult> =>
  act({ ...book(scope, { input: { invoiceId, amount: more.amount ?? '10.00', account, ...(more.note !== undefined && { note: more.note }) } }), requestKey: more.requestKey ?? 'work/1' })
const read = async (): Promise<Record<string, string>> => {
  const result = await act({ scope, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.output as Record<string, string>
}
const said = (result: ActionResult): string => ('message' in result ? String(result.message) : codeOf(result))

describe('an account that an agent hands over', () => {
  test('with a wrong digit: nothing is done, and the agent hears that and not what would be right', async () => {
    const result = await pay(WRONG)
    expect(codeOf(result)).toBe('refused bad_input')
    expect(said(result)).toContain('account: The check digits of this IBAN do not fit, so at least one digit or letter in it is wrong. Look at it again where it comes from, or ask for it again. Nobody can work out which one it is.')
    expect(w.finance.writes).toEqual([])
  })
  test('in groups of four: the system gets it without spaces, and the same one without them is the same work', async () => {
    const first = await pay(GROUPS)
    expect(first.kind).toBe('done')
    expect(w.finance.writes.map(({ input }) => input.account)).toEqual([RIGHT])
    for (const [at, other] of [RIGHT, ` iban: ${GROUPS.toLowerCase()} `].entries()) expect(await pay(other, { requestKey: `again/${at}` })).toEqual(first)
    expect(w.finance.writes).toHaveLength(1)
  })
  test('above the limit of an approval: a wrong one is refused before anybody is asked', async () => {
    expect(codeOf(await pay(WRONG, { amount: '600.00' }))).toBe('refused bad_input')
    expect(await w.people.sql`select id from approvals where run_id = ${scope.runId}`).toHaveLength(0)
    expect(codeOf(await pay(RIGHT, { amount: '600.00', requestKey: 'work/2' }))).toBe('waiting')
  })
})

describe('an account that the area hides', () => {
  test('a wrong one behind the word "IBAN" has a sign as every other one. With it nothing is done, and the agent hears that it has to ask for the number again', async () => {
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '20.00', letter: `Please pay to our new IBAN: ${WRONG}. Yours, Ada` })
    const sign = /\[iban \d+ [a-z]+\]/.exec((await read()).letter!)![0]
    const result = await pay(sign)
    expect(codeOf(result)).toBe('refused bad_input')
    expect(said(result)).toContain('account: the hidden value is not a right IBAN: at least one digit or letter in it is wrong. Ask for it again, and never guess it.')
    expect(JSON.stringify([result, await w.events(scope.runId)])).not.toContain('0138')
    expect(w.finance.writes).toEqual([])
    // with a word around it, it is no account number at all
    expect(said(await pay(`${sign} (new)`, { requestKey: 'work/2' }))).not.toContain('0138')
  })
  test('a right one in groups: the system gets the true value without its spaces', async () => {
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '20.00', letter: `Please pay to ${GROUPS}.` })
    const sign = /\[iban \d+ [a-z]+\]/.exec((await read()).letter!)![0]
    expect((await pay(sign)).kind).toBe('done')
    expect(w.finance.writes.map(({ input }) => input.account)).toEqual([RIGHT])
  })
})

describe('what stands in the system of the company', () => {
  test('an old record with a wrong number is read as it is, and the payment to it is what stops', async () => {
    for (const old of [WRONG, 'see letter', '', 'DE02']) {
      w.finance.invoices.set(invoiceId, { invoiceId, amount: '20.00', account: old })
      const { account } = await read()
      expect([old, account]).toEqual([old, old])
      expect(codeOf(await pay(account!, { requestKey: `pay/${old}` }))).toBe('refused bad_input')
    }
    expect(w.finance.writes).toEqual([])
  })
  test('a right one in groups is the same one as without spaces, so that a workflow can compare the two', async () => {
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '20.00', account: GROUPS })
    const first = (await read()).account
    w.finance.invoices.set(invoiceId, { invoiceId, amount: '20.00', account: RIGHT })
    expect((await read()).account).toBe(first!)
  })
})
