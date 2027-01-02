/** On Monday Anna writes that the lamp came broken, and on Tuesday another agent reminds her to pay for it (#2215, docs/agents/letters-that-wait.md). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { LettersToAnswer, marksOfLetter } from '../../letters-that-wait/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { forgetLettersWaiting } from '../../store/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(async () => {
  c.fresh()
  // each test has letters of its own
  await c.w.sql`delete from letters_waiting`
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers hear of it. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TITLES = { 'send-mail': 'Send a mail', 'mail-always-asks': 'Send a mail, and somebody looks', 'mail-never-asks': 'Send a mail without a look', 'send-dunning': 'Send a dunning letter', 'stop-here': 'Stop here' } as const
type Name = keyof typeof TITLES
const MORE: Partial<Record<Name, string>> = { 'mail-always-asks': 'unanswered_letter: ask\n', 'mail-never-asks': 'unanswered_letter: send\n' }
const action = (id: Name) => `id: ${id}
title: ${TITLES[id]}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, customer: { type: string }, ticket: { type: string }, template: { type: string }, text: { type: string } }, required: [text] }
effect: final
undo: null
key: ["\${run.id}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-ticket, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${id === 'stop-here' ? '{ when: always, by: role:finance-lead, deadline: 9d, stand_in: role:finance-head }' : '{ when: never, reason: It is only said. }'}
${MORE[id] ?? ''}${STANDS}`
const read = (id: string, title: string, path: string, output: string) => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: GET, path: ${path} }
input: { type: object, properties: { ticket: { type: string } } }
output: ${output}
${STANDS}`
const TOOLS = ['get-ticket', 'get-customers', ...Object.keys(TITLES)]
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-ticket.yaml', read('get-ticket', 'Get the ticket', '/tickets', '{ type: object, properties: { body: { type: string } } }')],
  ['ontology/reads/get-customers.yaml', read('get-customers', 'Get the customers', '/customers', '{ type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, email: { type: string } } } } } }')],
  ...(Object.keys(TITLES) as Name[]).map((id): [string, string] => [`ontology/actions/${id}.yaml`, action(id)]),
  ['policies/mails.cedar', ['== Agent::"analyst"', '== Workflow::"flow"', 'in Role::"finance-lead"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('')],
]
const desk = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'read:get-customers', ...Object.keys(TITLES).map((id) => `action:${id}`)], files: FILES, ...more })

const [ANNA, BERT] = ['anna@one.test', 'bert@two.test']
const BROKEN = 'Hello,\n\nthe lamp of my order 4711-2034 came broken, and I am customer K-20417. Please send me a new one.\n\nKind regards\nAnna Weber'
const PAY = 'Dear Anna,\n\nyour invoice R-7 is still open. Please pay it now.\n\nYour lamp shop'
const NEW = 'Dear Anna,\n\na new lamp is on its way to you. We are sorry that the first one came broken.\n\nYour lamp shop'
const call = (name: Name, input: JsonObject): ScriptedAnswer => ({ calls: [{ name, input }] })
const mails = (text: string, to = ANNA, name: Name = 'send-mail'): ScriptedAnswer => call(name, { to, text })
const WAITS = call('stop-here', { text: 'I look for it.' })
const WAITS_AGAIN = call('stop-here', { text: 'I look once more.' })
const went = (): Json[] => c.changed.filter(({ text }) => !String(text).startsWith('I look')).map(({ to, customer, text }) => `${String(to ?? customer)}: ${String(text ?? '').split('\n')[2] ?? ''}`)
const heard = (): string => c.model.requests.flatMap(({ messages }) => messages.flatMap((one) => (one.role === 'tool' ? [one.text] : []))).join('\n')

/** Runs until it is over, or until a person is asked. */
async function works(script: readonly ScriptedAnswer[], { pkg = desk(), said = `Look after it. ${ANNA}, ${BERT}, stock@lamps.test` }: { pkg?: ReturnType<typeof desk>; said?: string } = {}) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: said })
  const asked = async () => {
    let open: Array<{ id: string }> = []
    await c.w.until(async () => {
      open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
      return open.length > 0 || (await c.w.engine.result(runId)) !== null
    }, 'an approval or the end')
    return open[0]?.id ?? null
  }
  const id = await asked()
  return {
    runId, asked: id === null ? null : (await c.w.approvals.get('finance', id))!.request,
    async decide(answer: 'yes' | 'no') {
      await c.w.approvals.decide({ areaId: 'finance', approvalId: (await asked())!, person: 'lea', answer, reason: answer === 'yes' ? null : 'Not now.' })
      await c.w.until(async () => (await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open'`).length > 0 || (await c.w.engine.result(runId)) !== null, 'the next one or the end')
      const next = await asked()
      return next === null ? null : (await c.w.approvals.get('finance', next))!.request
    },
  }
}
const notes = new LettersToAnswer(KEYS)
/** As the start of its run keeps it. */
async function wrote(runId: string, text = BROKEN, { from = `Anna Weber <${ANNA}>`, number = 0 } = {}) {
  const marks = marksOfLetter({ input: { from, text }, from: null })!
  const at = c.w.clock.now()
  await c.w.t.store.inArea('finance', (tx) => notes.keep(tx, marks, { runId, number, writtenAt: at, at }))
}
/** A run that has a letter, and waits for a person before it goes on with the rest. */
async function letter(rest: readonly ScriptedAnswer[] = [], text = BROKEN, from?: string) {
  const other = await works([WAITS, ...rest])
  await wrote(other.runId, text, from === undefined ? {} : { from })
  return other
}

describe('a letter of hers waits', () => {
  test('the agent hears it in the place of the reminder, with the day and the work, and leaves it', async () => {
    const { runId } = await letter()
    expect((await works([mails(PAY)])).asked).toBeNull()
    expect(went()).toEqual([])
    expect(heard()).toContain('Whoever gets this has written to us, and nobody has answered yet:\n- A letter from them of ')
    expect(heard()).toContain('It lies in the work "flow", which goes on.\nThis reminds them to pay.')
    expect(heard()).not.toContain('came broken')
    expect(heard()).not.toContain(runId)
  })

  test('when it stays with it, a person decides, and reads which letter waits and what this wants', async () => {
    const { runId } = await letter()
    const { asked, decide } = await works([mails(PAY), mails(PAY)])
    expect(asked).toMatchObject({ askedBy: 'unanswered-check', letterWaits: { wants: [{ what: 'money', sentence: 'your invoice R-7 is still open.' }], letters: [{ runId, workflow: 'flow', number: 0, stands: 'open', by: 'writer' }], more: 0 } })
    expect(went()).toEqual([])
    expect(await decide('yes')).toBeNull()
    expect(went()).toEqual([`${ANNA}: your invoice R-7 is still open. Please pay it now.`])
  })

  test('an answer to somebody else, and a mail that wants nothing from her, go out as before', async () => {
    await letter()
    expect((await works([mails(PAY.replaceAll('Anna', 'Bert'), BERT), mails('Dear Anna,\n\nyour parcel leaves us today.\n\nYour lamp shop')])).asked).toBeNull()
    expect(went()).toHaveLength(2)
    expect(heard()).not.toContain('nobody has answered yet')
  })

  test('each thing that it can want', async () => {
    await letter()
    const wants = async (text: string) => (await works([mails(text), mails(text)])).asked?.letterWaits?.wants.map(({ what }) => what)
    expect(await wants('Dear Anna,\n\nhow do you like your new lamp? Please leave us a review.\n\nYour lamp shop')).toEqual(['review'])
    expect(await wants('Dear Anna,\n\nonly this week: 20 % off all lamps.\n\nYour lamp shop')).toEqual(['advert'])
    expect(await wants('Dear Anna,\n\nplease send us the signed form by 9 January 2027.\n\nYour lamp shop')).toContain('day')
    expect(went()).toEqual([])
  })

  test('a template has no text of its own: its name says it', async () => {
    await letter()
    const reminds = call('send-dunning', { to: ANNA, template: 'payment_reminder_2', text: '-' })
    expect((await works([reminds, reminds])).asked).toMatchObject({ letterWaits: { wants: [{ what: 'money', sentence: null }] } })
  })

  test('a step of a workflow sends it: nobody hears it before, so a person decides at once', async () => {
    await letter()
    const pkg = desk({ tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: remind, title: Remind, kind: action, action: send-mail, with: { to: "\${input.invoiceId}", text: "Your invoice R-7 is still open. Please pay it now." } }` })
    expect((await works([], { pkg, said: ANNA })).asked).toMatchObject({ askedBy: 'unanswered-check', letterWaits: { wants: [{ what: 'money' }] } })
  })
})

describe('by which she is found', () => {
  test('another spelling of her address', async () => {
    await letter([], BROKEN, '"WEBER, Anna" <Anna@ONE.test>')
    expect((await works([mails(PAY), mails(PAY)])).asked).toMatchObject({ askedBy: 'unanswered-check' })
  })

  test('the number of the customer alone, and whoever decides reads that it is only that', async () => {
    await letter()
    const reminds = call('send-mail', { customer: 'K-20417', text: PAY })
    expect((await works([reminds, reminds])).asked).toMatchObject({ letterWaits: { letters: [{ by: 'number' }] } })
  })

  test('the system writes to a customer by a number, and a record that the agent has read says who that is', async () => {
    await letter([], BROKEN.replace(', and I am customer K-20417', ''))
    c.customers = [{ id: 'K-20417', email: ANNA }, { id: 'K-20418', email: BERT }]
    const [reminds, other] = ['K-20417', 'K-20418'].map((customer) => call('send-mail', { customer, text: `${PAY}\n${customer}` })) as [ScriptedAnswer, ScriptedAnswer]
    const { asked } = await works([{ calls: [{ name: 'get-customers', input: {} }] }, other, reminds, reminds])
    expect(asked).toMatchObject({ input: { customer: 'K-20417' }, letterWaits: { letters: [{ by: 'writer' }] } })
    expect(went()).toHaveLength(1)
  })

  test('an address that the company has written into its package is nobody who waits', async () => {
    await letter()
    const pkg = desk({ tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: remind, title: Remind, kind: action, action: send-mail, with: { to: ${ANNA}, text: "Your invoice R-7 is still open. Please pay it now." } }` })
    expect((await works([], { pkg })).asked).toBeNull()
  })

  test('whoever only stands in the letter of somebody else has not written it', async () => {
    await letter([], `The lamp of ${ANNA} came broken.`, BERT)
    expect((await works([mails(PAY)])).asked).toBeNull()
    expect(went()).toHaveLength(1)
  })
})

describe('whether it still waits', () => {
  test('its run has answered her, so the reminder goes out', async () => {
    const other = await letter([mails(NEW)])
    await other.decide('yes')
    expect(went()).toHaveLength(1)
    expect((await works([mails(PAY)])).asked).toBeNull()
    expect(went()).toHaveLength(2)
  })

  test('its run has only asked the stock for a lamp, and waits again', async () => {
    const other = await letter([mails('Hello,\n\nplease put a lamp aside for the order 4711-2034.\n\nThank you', 'stock@lamps.test'), WAITS_AGAIN])
    expect(await other.decide('yes')).not.toBeNull()
    expect((await works([mails(PAY), mails(PAY)])).asked).toMatchObject({ askedBy: 'unanswered-check' })
  })

  test('an answer in the ticket is one, though no address stands in it', async () => {
    const other = await letter([call('send-mail', { ticket: '81', text: NEW }), WAITS_AGAIN])
    await other.decide('yes')
    expect((await works([mails(PAY)])).asked).toBeNull()
  })

  test('the run that has her letter asks her for a photo by Friday: that is the answer', async () => {
    const asks = 'Dear Anna,\n\nplease send us a photo of the lamp by 9 January 2027.\n\nYour lamp shop'
    const other = await letter([mails(asks)])
    expect(await other.decide('yes')).toBeNull()
    expect(went()).toHaveLength(1)
  })

  test('its run has failed: nobody has answered. Its run is over without an answer: somebody has worked on it', async () => {
    const other = await letter()
    await other.decide('yes')
    expect((await works([mails(PAY)])).asked).toBeNull()
    await c.w.sql`update runs set state = 'failed' where id = ${other.runId}`
    expect((await works([mails(PAY), mails(PAY)])).asked).toMatchObject({ letterWaits: { letters: [{ stands: 'failed' }] } })
  })

  test('a letter that came when its run was over, and that nobody has read', async () => {
    const other = await works([])
    await c.w.clock.forward(60_000)
    await wrote(other.runId, 'The new lamp came broken as well!', { number: 1 })
    expect((await works([mails(PAY), mails(PAY)])).asked).toMatchObject({ letterWaits: { letters: [{ number: 1, stands: 'over' }] } })
    // somebody has read it
    await c.w.sql`update cases set came_read = 1 where run_id = ${other.runId}`
    expect((await works([mails(PAY)])).asked).toBeNull()
  })

  test('after a month nobody waits for it any more', async () => {
    await letter()
    await c.w.sql`update letters_waiting set at = at - interval '31 days'`
    expect((await works([mails(PAY)])).asked).toBeNull()
  })

  test('with the personal data of its case, it is forgotten', async () => {
    const { runId } = await letter()
    await c.w.t.store.inArea('finance', (tx) => forgetLettersWaiting(tx, [runId]))
    expect((await works([mails(PAY)])).asked).toBeNull()
  })
})

describe('a yes', () => {
  test('holds when she was answered in the meantime, and nobody is asked again', async () => {
    const other = await letter([mails(NEW)])
    const { asked, decide } = await works([mails(PAY), mails(PAY)])
    expect(asked).not.toBeNull()
    await c.w.sql`update runs set state = 'done', ended_at = now() where id = ${other.runId}`
    expect(await decide('yes')).toBeNull()
    expect(went()).toHaveLength(1)
  })

  test('is for the letters that stood there: when she writes once more before it, somebody reads that as well', async () => {
    const { runId } = await letter()
    const { asked, decide } = await works([mails(PAY), mails(PAY)])
    expect(asked!.letterWaits!.letters).toHaveLength(1)
    await wrote(runId, 'Hello,\n\nwhere is my new lamp? I have heard nothing.\n\nAnna', { number: 1 })
    const again = await decide('yes')
    expect(again!.letterWaits!.letters.map(({ number }) => number).toSorted()).toEqual([0, 1])
    expect(went()).toEqual([])
    expect(await decide('yes')).toBeNull()
    expect(went()).toHaveLength(1)
  })
})

describe('what the package says', () => {
  test('"ask": somebody always looks, whatever it says. "send": nobody ever does', async () => {
    await letter()
    const text = 'Dear Anna,\n\nyour parcel leaves us today.\n\nYour lamp shop'
    expect((await works([mails(text, ANNA, 'mail-always-asks'), mails(text, ANNA, 'mail-always-asks')])).asked).toMatchObject({ askedBy: 'unanswered-check', letterWaits: { wants: [] } })
    expect(heard()).toContain('The package says that nobody gets this while a letter of theirs waits.')
    expect((await works([mails(PAY, ANNA, 'mail-never-asks')])).asked).toBeNull()
    expect((await works([mails(text, BERT, 'mail-always-asks')])).asked).toBeNull()
    expect(went()).toHaveLength(2)
  })
})

test('nobody can read who has written out of a copy of the database', async () => {
  await letter()
  const rows = JSON.stringify(await c.w.sql`select * from letters_waiting`)
  expect(rows).not.toMatch(/anna|one\.test|20417|4711/iu)
  const [{ n }] = (await c.w.sql`select count(*)::int as n from letters_waiting where is_writer`) as [{ n: number }]
  expect(n).toBe(1)
})
