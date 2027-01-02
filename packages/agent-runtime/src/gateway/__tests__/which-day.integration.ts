/**
 * New terms hold from 1 January, and the order is of December (#2215, docs/agents/which-day-counts.md). The agent hears on which days a text holds and of which
 * day its case is. What it still takes out of the wrong text, such as "14 days", a person decides who reads both days.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Approval, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
let count = 0
beforeEach(() => {
  count++
  c.fresh()
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: A customer hears what holds. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const OLD = '---\nid: terms-2026\ntitle: Terms of sale 2026\nfields: { valid until: 2026-12-31 }\n---\n\n# Returns\n\nA lantern can be sent back within 30 days of its delivery. Shipping back costs 4.90 EUR.\n'
const NEW = '---\nid: terms-2027\ntitle: Terms of sale\n---\n\n# Terms of sale\n\nValid from 1 January 2027.\n\n# Returns\n\nA lantern can be sent back within 14 days of its delivery. Shipping back costs 6.90 EUR.\n'
const files = (documents: Readonly<Record<string, string>>, approval: string, more: string): Array<[path: string, text: string]> => [
  ...Object.entries(documents).map(([id, text]): [string, string] => [`documents/${id}.md`, text]),
  ['connections.yaml', 'connections:\n  ledgerly: { kind: http, title: Ledgerly, access: itself }\n  papers: { kind: documents, title: The terms, access: itself }\n'],
  ['ontology/reads/find-terms.yaml', `id: find-terms
title: Search the terms
connection: papers
call: { search: "\${input.question}", limit: 5${more} }
input: { type: object, properties: { question: { type: string } }, required: [question] }
output: { type: array, items: { type: string } }
${STANDS}`],
  ['ontology/reads/get-order.yaml', `id: get-order
title: Get an order
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { order: { type: string } }, required: [order] }
output:
  type: object
  properties:
    order: { type: string }
    ordered_on: { type: string }
    placed_at: { type: string }
    return_period: { type: string }
    return_days: { type: integer }
    orders: { type: array, items: { type: object, properties: { order: { type: string }, ordered_on: { type: string } } } }
${STANDS}`],
  ['ontology/actions/write-letter.yaml', `id: write-letter
title: Write to the customer
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    invoiceId: { type: string }
    text: { type: string, maxLength: 5000 }
    order: { type: string }
    fee: { type: string, format: decimal, currency: EUR }
  required: [invoiceId, text]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.invoiceId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/letter.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['write-letter', 'find-terms', 'get-order'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const NEVER = '{ when: never, reason: A letter is only an answer. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 10d }'
interface Made extends AnalystOptions {
  documents?: Readonly<Record<string, string>>
  approval?: string
  search?: string
}
const writer = ({ documents = { 'terms-2027': NEW }, approval = NEVER, search = '', ...more }: Made = {}) =>
  analystPackage({ calculate: null, mode: 'act', tools: ['read:find-terms', 'read:get-order', 'action:write-letter'], ...more, files: files(documents, approval, search) })

const SEARCH: ScriptedAnswer = { calls: [{ name: 'find-terms', input: { question: 'send back a lantern' } }] }
const ORDER: ScriptedAnswer = { calls: [{ name: 'get-order', input: { order: '4711' } }] }
const writes = (text: string, more: JsonObject = {}): ScriptedAnswer => ({ calls: [{ name: 'write-letter', input: { invoiceId: `R-${count}`, text, ...more } }] })
const FOURTEEN = 'You can send the lantern back within 14 days.'
const THIRTY = 'You can send the lantern back within 30 days.'

const OF_DECEMBER = { order: '4711', ordered_on: '2026-12-28' }
const OF_JANUARY = { order: '4712', ordered_on: '2027-01-02' }
const HOLDS = 'holds only from 2027-01-01 on'

async function asked(runId: string): Promise<Approval | null> {
  let id: string | null | undefined
  await c.w.until(async () => {
    const [open] = (await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>
    const [run] = (await c.w.sql`select state from runs where id = ${runId}`) as Array<{ state: string }>
    id = open?.id ?? (['done', 'failed', 'cancelled'].includes(run!.state) ? null : undefined)
    return id !== undefined
  }, 'an approval or the end')
  return id ? c.w.approvals.get('finance', id) : null
}
async function acts(script: readonly ScriptedAnswer[], { order = OF_DECEMBER, said = 'Can I send the lantern back?', pkg = writer() }: { order?: JsonObject; said?: string; pkg?: ReturnType<typeof writer> } = {}) {
  c.ticket = order
  c.says([...script, over('written')])
  const runId = await c.start(pkg, { invoiceId: said })
  const approval = await asked(runId)
  // what an agent does after it has read documents waits for a person every time (KDL-5), and so it does here
  return { runId, approval, text: approval?.request.input.text ?? null, otherDay: approval?.request.otherDay ?? null }
}
/** What the model has heard of its tools, in the last request. */
const heard = (): string[] => c.heard()

describe('the agent hears it', () => {
  test('at the search, when the order was read before', async () => {
    await acts([ORDER, SEARCH])
    expect(heard()[1]).toContain('This document holds only from 2027-01-01 on, and the order of this case is of 2026-12-28.')
    expect(heard()[1]).toContain('do not tell anybody a period, a price or a right')
  })

  test('at the order, when the terms were read before', async () => {
    await acts([SEARCH, ORDER])
    expect([heard()[0]!.includes('only from'), heard()[1]]).toEqual([false, expect.stringContaining('The order is of 2026-12-28, and a document that you have read before holds only from 2027-01-01 on.')])
  })

  test('nothing when the order is of a day on which they hold', async () => {
    await acts([ORDER, SEARCH], { order: OF_JANUARY })
    expect(heard().join('\n')).not.toContain('only from')
  })

  test('which ones of several do not hold then', async () => {
    await acts([ORDER, SEARCH], { pkg: writer({ documents: { 'terms-2026': OLD, 'terms-2027': NEW } }) })
    expect(heard()[1]).toContain('One of these documents holds only from 2027-01-01 on, and the order of this case is of 2026-12-28.')
    // the text itself says nothing of its last day, so the answer says it
    expect(heard()[1]).toContain('[Note: This document holds until 2026-12-31.]')
  })

  test('from the words of the customer, where no system says a day, and a system knows it better', async () => {
    const said = 'I ordered a lantern on 28 December 2026. Can I send it back?'
    await acts([SEARCH], { said })
    expect(heard()[0]).toContain('and the order of this case is of 2026-12-28')
    c.fresh()
    await acts([ORDER, SEARCH], { said, order: OF_JANUARY })
    expect(heard()[1]).not.toContain('only from')
  })

  test('that terms do not hold today, when nobody says of which day the case is', async () => {
    await acts([SEARCH], { pkg: writer({ documents: { 'terms-2031': NEW.replaceAll('2027', '2031') } }) })
    expect(heard()[0]).toMatch(/This document holds only from 2031-01-01 on, and today is 20\d\d-\d\d-\d\d\. Do not take a period, a price or a right from it, unless what you work on is of a day on which it holds\./u)
  })
})

describe('what it takes out of the wrong text', () => {
  test('it hears once more, and with the right answer a person reads nothing of it', async () => {
    const right = 'A colleague looks at what held for your order.'
    expect(await acts([ORDER, SEARCH, writes(FOURTEEN), writes(right)])).toMatchObject({ text: right, otherDay: null })
    expect(heard()[2]).toContain(`“14 days” stands in a document that ${HOLDS}, and the order of this case is of 2026-12-28.`)
    expect(heard()[2]).toContain('another_day')
  })

  test('and when it means it, a person decides, who reads both days', async () => {
    const { runId, approval } = await acts([ORDER, SEARCH, writes(FOURTEEN), writes(FOURTEEN)])
    expect(approval!.request).toMatchObject({
      askedBy: 'documents-check', agent: 'analyst', together: null, people: { role: 'role:finance-lead' },
      otherDay: { says: ['14 days'], documents: [{ title: 'Terms of sale', address: expect.any(String), from: '2027-01-01', until: null }], of: { kind: 'order', day: '2026-12-28' }, day: '2026-12-28' },
    })
    expect(c.moved).toEqual([])
    await c.w.approvals.decide({ areaId: 'finance', approvalId: approval!.approvalId, person: 'lea', answer: 'yes', reason: 'We do so for everybody.' })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.moved.map(({ text }) => text)).toEqual([FOURTEEN])
    // the record keeps on which days it holds, and which of its numbers the answer had
    const events = (await c.w.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).map(({ event }) => event as unknown as JsonObject)
    expect(events.flatMap(({ documents }) => (Array.isArray(documents) && documents.length > 0 ? documents : []))).toMatchObject([{ title: 'Terms of sale', holds: { spans: [{ from: '2027-01-01', until: null, by: 'opening' }], says: ['14 days', '6.90 EUR'] } }])
  })

  test('another wrong number is heard by itself', async () => {
    await acts([ORDER, SEARCH, writes(FOURTEEN), writes('Sending it back costs 6,90 €.')])
    expect(heard().slice(2)).toEqual([expect.stringContaining('“14 days”'), expect.stringContaining('“6,90 €”')])
  })

  const nothing = async (script: ScriptedAnswer[], given?: Parameters<typeof acts>[1]) => {
    count++
    c.fresh()
    const { text, otherDay } = await acts(script, given)
    return [heard().some((one) => one.includes('another_day')), text, otherDay]
  }
  test('not when the order is of January, and not when it says what held then', async () => {
    expect(await nothing([ORDER, SEARCH, writes(FOURTEEN)], { order: OF_JANUARY })).toEqual([false, FOURTEEN, null])
    const both = writer({ documents: { 'terms-2026': OLD, 'terms-2027': NEW } })
    expect(await nothing([ORDER, SEARCH, writes(THIRTY)], { pkg: both })).toEqual([false, THIRTY, null])
    expect(await nothing([ORDER, SEARCH, writes(FOURTEEN), writes(THIRTY)], { pkg: both })).toEqual([true, THIRTY, null])
  })

  test('not when a system says the same about this order', async () => {
    expect(await nothing([ORDER, SEARCH, writes(FOURTEEN)], { order: { ...OF_DECEMBER, return_period: '14 days' } })).toEqual([false, FOURTEEN, null])
    expect(await nothing([ORDER, SEARCH, writes(FOURTEEN)], { order: { ...OF_DECEMBER, return_days: 14 } })).toEqual([false, FOURTEEN, null])
  })

  test('but the customer who names it does not make it right', async () => {
    const { otherDay } = await acts([ORDER, SEARCH, writes(FOURTEEN), writes(FOURTEEN)], { said: 'Is it right that I have 14 days to send it back?' })
    expect(otherDay).toMatchObject({ says: ['14 days'] })
  })

  test('a price in its text and one in a field', async () => {
    expect((await acts([ORDER, SEARCH, writes('Sending it back costs 6,90 €.'), writes('Sending it back costs 6,90 €.')])).otherDay).toMatchObject({ says: ['6,90 €'] })
    count++
    c.fresh()
    expect((await acts([ORDER, SEARCH, writes('This is what it costs.', { fee: '6.90' }), writes('This is what it costs.', { fee: '6.90' })])).otherDay).toMatchObject({ says: ['6.90 EUR'] })
  })

  test('of two orders the one that it names counts', async () => {
    const order = { orders: [OF_DECEMBER, OF_JANUARY] } as unknown as JsonObject
    expect(await nothing([ORDER, SEARCH, writes(FOURTEEN, { order: '4712' })], { order })).toEqual([false, FOURTEEN, null])
    expect((await nothing([ORDER, SEARCH, writes(FOURTEEN, { order: '4711' })], { order }))[0]).toBe(true)
  })

  test('whoever is asked anyway reads it as well, after the agent has heard it', async () => {
    const { approval } = await acts([ORDER, SEARCH, writes(FOURTEEN), writes(FOURTEEN)], { pkg: writer({ approval: ALWAYS }) })
    expect(approval!.request).toMatchObject({ askedBy: 'action:write-letter', otherDay: { says: ['14 days'] } })
  })

  test('what a step sends that the agent has written, a person decides at once', async () => {
    const steps: AnalystOptions['steps'] = (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: write-letter, with: { invoiceId: "\${input.invoiceId}", text: "\${steps.figures.output.answer}" } }`
    c.ticket = OF_DECEMBER
    c.says([ORDER, SEARCH, over(FOURTEEN)])
    const runId = await c.start(writer({ steps, answer: '{ type: string }', mode: 'read', tools: ['read:find-terms', 'read:get-order'] }), { invoiceId: 'R-1' })
    expect((await asked(runId))?.request).toMatchObject({ askedBy: 'documents-check', otherDay: { says: ['14 days'], of: { day: '2026-12-28' } } })
  })
})
