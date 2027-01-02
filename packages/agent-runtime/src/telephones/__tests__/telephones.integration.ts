/** The number of a telephone (#2215, docs/agents/telephone-numbers.md): what an agent makes of it, where it is, and what it costs to ring it. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers hear of it. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, path: string, approval: string) => `id: ${id}
title: ${id === 'send-text' ? 'Send a text message' : 'Call somebody'}
object: invoice
connection: ledgerly
call: { method: POST, path: ${path} }
input: { type: object, properties: { to: { type: string }, subject: { type: string }, text: { type: string } }, required: [to, subject, text] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.subject}"]
key_sent_as: { header: Idempotency-Key }
check: { read: read-customer, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`
const NEVER = '{ when: never, reason: It is only a reminder. }'
const ALWAYS = '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'
const files = (approval: string): Array<[path: string, text: string]> => [
  ['ontology/reads/read-customer.yaml', `id: read-customer
title: Read the customer
object: invoice
connection: ledgerly
call: { method: GET, path: /orders }
input: { type: object, properties: { invoiceId: { type: string } } }
output: { type: object, properties: { note: { type: string } } }
${STANDS}`],
  ['ontology/actions/send-text.yaml', action('send-text', '/texts', approval)],
  ['ontology/actions/call.yaml', action('call', '/calls', approval)],
  ['policies/texts.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-customer', 'send-text', 'call'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('')],
]
const texter = ({ approval = NEVER, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-customer', 'action:send-text', 'action:call'], ...more, files: [...files(approval), ...(more.files ?? [])] })
/** The workflow itself sends, and no agent. */
const step = (to: string): AnalystOptions => ({ tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: text, title: Text, kind: action, action: send-text, with: { to: "${to}", subject: Lamps, text: They are here. } }` })

const texts = (to: string, name = 'send-text'): ScriptedAnswer => ({ calls: [{ name, input: { to, subject: 'Your lamps', text: 'They are here.' } }] })
const READS: ScriptedAnswer = { calls: [{ name: 'read-customer', input: {} }] }
const sent = (): Json[] => c.refunds.map(({ to }) => to!)

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], said: string, pkg = texter()) {
  c.says([...script, over('sent')])
  const runId = await c.start(pkg, { invoiceId: said } as JsonObject)
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, yes: () => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer: 'yes', reason: null }) }
}

describe('a number that was written without its country', () => {
  test('gets the one of the area, and the message goes out with nobody asked', async () => {
    const { asked } = await acts([texts('+491712345678')], 'Please text me: 0171 2345678.')
    expect([asked, sent()]).toEqual([null, ['+491712345678']])
  })

  test('with another one in front the agent hears it, and takes the right one', async () => {
    const { asked } = await acts([texts('+11712345678'), texts('+491712345678')], 'Please text me: 0171 2345678.')
    expect([asked, sent()]).toEqual([null, ['+491712345678']])
    expect(c.heard()[0]).toStartWith('Refused (odd_phone): You have read "0171 2345678" without a country, and nothing says that it is the one of "+11712345678" (United States, +1). Most likely "+491712345678" is meant.')
  })

  test('when it stays with that, a person reads both, and where the number is from', async () => {
    const { asked, runId, yes } = await acts([texts('+441712345678'), texts('+441712345678')], 'Please text me: 0171 2345678.')
    expect(asked).toMatchObject({
      askedBy: 'phone-check',
      unread: [{ path: '/to', address: '+441712345678', near: ['+491712345678'], phone: { is: 'added', country: 'GB', read: '0171 2345678' } }],
      phones: [{ path: '/to', country: 'GB', from: { by: 'others' } }],
    })
    expect(sent()).toEqual([])
    await yes()
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual(['+441712345678'])
  })

  test('in the record of a customer in Austria it is a telephone in Austria', async () => {
    c.note = 'Huber, phone 0664 1234567, country: AT'
    const { asked } = await acts([READS, texts('+496641234567'), texts('+436641234567')], 'Tell the customer that the lamps are here.')
    expect([asked, sent()]).toEqual([null, ['+436641234567']])
    expect(c.heard()[1]).toContain('Most likely "+436641234567" is meant.')
  })

  test('the agent is told the country of the area only when somebody has said it', async () => {
    await acts([texts('+491712345678')], 'Please text me: 0171 2345678.')
    expect(c.model.requests[0]!.instructions).not.toContain('A telephone number that says no country')
    c.phones = { said: { home: 'CH' }, timeZone: 'Europe/Berlin' }
    const { asked } = await acts([texts('+41791234567')], 'Please text me: 079 123 45 67.')
    expect([asked, sent()]).toEqual([null, ['+491712345678', '+41791234567']])
    expect(c.model.requests[0]!.instructions).toContain('A telephone number that says no country belongs to Switzerland (+41), unless what stands beside it says another country.')
  })
})

describe('a number that the agent has read nowhere', () => {
  test('is told to it with the one that it has read, when a digit is missing', async () => {
    const { asked } = await acts([texts('+49171234567'), texts('+491712345678')], 'Please text me: +49 171 2345678.')
    expect([asked, sent()]).toEqual([null, ['+491712345678']])
    expect(c.heard()[0]).toContain('Nothing that you have read says "+49171234567". You have read "+491712345678".')
  })

  test('in the answer of an agent a person is asked before a later step sends something there', async () => {
    c.says([over('+49 171 9999999'), over('+49 171 9999999')])
    const runId = await c.start(texter(step('${steps.figures.output.answer}')), { invoiceId: 'The number of the customer is 0171 2345678.' })
    await c.w.until(async () => ((await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open'`) as unknown[]).length > 0, 'an approval')
    const [{ id }] = (await c.w.sql`select id from approvals where run_id = ${runId}`) as [{ id: string }]
    expect((await c.w.approvals.get('finance', id))!.request).toMatchObject({ unread: [{ path: '/to', phone: { is: 'nowhere', country: 'DE' } }], phones: [{ country: 'DE', kind: 'mobile' }] })
    expect(sent()).toEqual([])
  })
})

describe('a number that costs, and a country that nobody has named', () => {
  test('a person decides about a number that costs more, also for a step of the workflow', async () => {
    const { asked } = await acts([texts('+49 900 1234567', 'call')], 'Call me: 0900 1234567.')
    expect(asked).toMatchObject({ askedBy: 'phone-check', checks: [{ check: 'telephone numbers', reason: 'It reaches a telephone that costs more than an ordinary call: Germany (DE). A person decides.' }], phones: [{ country: 'DE', kind: 'costly' }] })
    c.fresh()
    const flow = await acts([], 'x', texter(step('0900 1234567')))
    expect(flow.asked).toMatchObject({ askedBy: 'phone-check', phones: [{ country: 'DE', kind: 'costly', isHome: true, from: { by: 'package' } }] })
    expect(sent()).toEqual([])
  })

  test('with "refuse" nothing goes out, and one that is named goes out all the same', async () => {
    c.phones = { said: { costly: 'refuse', countries: ['DE'], beyond: 'refuse', numbers: ['+49 900 7654321'] }, timeZone: 'Europe/Berlin' }
    const { asked } = await acts([texts('+49 900 1234567', 'call'), texts('+371 2 1234567'), texts('+49 900 7654321', 'call')], 'Call 0900 1234567, +371 2 1234567 and +49 900 7654321.')
    expect([asked, sent()]).toEqual([null, ['+49 900 7654321']])
    expect(c.heard().slice(0, 2)).toEqual([
      expect.stringContaining('Refused (phone_not_allowed): It would reach a telephone that costs more than an ordinary call: Germany (DE). It does not go out.'),
      expect.stringContaining('It would reach a telephone in a country that this area has not named: Latvia (LV). It does not go out.'),
    ])
  })
})

describe('a landline', () => {
  test('gets no text message: the agent hears it, and a call goes out', async () => {
    const { asked } = await acts([texts('+49 30 1234567'), texts('+49 30 1234567', 'call')], 'My number is +49 30 1234567.')
    expect([asked, sent()]).toEqual([null, ['+49 30 1234567']])
    expect(c.heard()[0]).toContain('"+49 30 1234567" is a landline (Germany), and nobody reads a text message there.')
  })

  test('gets one when the agent stays with it and a person says yes', async () => {
    const { asked } = await acts([texts('+49 30 1234567'), texts('+49 30 1234567')], 'My number is +49 30 1234567.')
    expect(asked).toMatchObject({ unread: [{ phone: { is: 'landline', country: 'DE' } }] })
  })

  test('what whoever says yes reads about any other number', async () => {
    const { asked } = await acts([texts('+49 171 2345678')], 'Text +49 171 2345678.', texter({ approval: ALWAYS }))
    expect(asked).toMatchObject({ askedBy: 'action:send-text', phones: [{ path: '/to', country: 'DE', kind: 'mobile', from: { by: 'others' } }] })
    expect(asked).not.toHaveProperty('unread')
  })
})
