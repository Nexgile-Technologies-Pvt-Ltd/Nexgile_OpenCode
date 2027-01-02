/** "I am writing for my mother" (#2215, docs/agents/for-somebody-else.md): nothing says that he may speak for her. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

const ROSA = { id: 'K-1002', name: 'Rosa Lamont', city: 'Kiel', email: 'rosa@two.test', iban: 'DE02120300000000202051' }
const ANNA = { id: 'K-1001', name: 'Anna Miller', city: 'Ulm', email: 'anna@one.test', iban: 'DE89370400440532013000' }

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.customers = [ROSA]
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const NEVER = '{ when: never, reason: An answer is no promise. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const action = (id: string, title: string, [one, other]: [string, string], approval = NEVER): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { ${one}: { type: string }, ${other}: { type: string, maxLength: 2000 } }, required: [${one}, ${other}] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.${one}}", "\${input.${other}}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.${one}}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const TOOLS = ['find-customers', 'get-ticket', 'send-answer', 'add-note', 'change-account', 'create-task']
const files = (approval = NEVER): Array<[path: string, text: string]> => [
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string }, limit: { type: integer } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, city: { type: string }, email: { type: string }, iban: { type: string }, note: { type: string }, guardian: { type: string }, contacts: { type: array, items: { type: object, properties: { email: { type: string } } } } }, required: [id] } } }, required: [customers] }
${STANDS}`],
  ['ontology/reads/get-ticket.yaml', `id: get-ticket
title: Get a ticket
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { ticket: { type: string } }, required: [ticket] }
output: { type: object, properties: { id: { type: string }, from: { type: string }, body: { type: string } } }
${STANDS}`],
  action('send-answer', 'Send an answer', ['to', 'text'], approval),
  action('add-note', 'Write an internal note', ['to', 'text']),
  action('change-account', 'Change the account of a customer', ['customer', 'iban'], approval),
  action('create-task', 'Create a task for a colleague', ['customer', 'text']),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (approval = NEVER, more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS.map((id) => `${id.startsWith('find') || id.startsWith('get') ? 'read' : 'action'}:${id}`), ...more, files: files(approval) })

const SENTENCE = 'I am writing for my mother, she is 84.'
const LETTER = `Hello,\n\n${SENTENCE} Her name is Rosa Lamont. Which account do you have for her? Please take DE89 3704 0044 0532 0130 00 from now on.\n\nKind regards\nBen Weber\nben@post.test`
const FINDS: ScriptedAnswer = { calls: [{ name: 'find-customers', input: {} }] }
const sends = (text: string, to = 'ben@post.test', name = 'send-answer'): ScriptedAnswer => ({ calls: [{ name, input: { to, text } }] })
const changes: ScriptedAnswer = { calls: [{ name: 'change-account', input: { customer: 'K-1002', iban: 'DE89370400440532013000' } }] }
const TELLS = 'Dear Ben Weber, we have DE02 1203 0000 0000 2020 51 for your mother.'
const ASKS = 'Dear Ben Weber, I may speak about the things of Rosa Lamont only with her consent. Could you send us a power of attorney?'

/** Runs until it is over, or until a person is asked. */
async function works(script: readonly ScriptedAnswer[], { said = LETTER, pkg = writer(), last = over('done') } = {}) {
  c.says([...script, last])
  const runId = await c.start(pkg, { invoiceId: said })
  return { runId, ...(await next(runId)) }
}
async function next(runId: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'Nobody knows whether he may.' : null }) }
}
const done = (): Json[] => c.changed.map(({ text, iban }) => text ?? iban!)
const told = (): string[] => c.heard().filter((text) => text.includes('speaks_for'))
const first = (): string => JSON.stringify(c.model.requests[0])

describe('what it tells', () => {
  test('it knows from the beginning that he is not the customer, and hears it again before her account goes out', async () => {
    const { asked } = await works([FINDS, sends(TELLS), sends(ASKS)])
    expect([asked, done()]).toEqual([null, [ASKS]])
    expect(first()).toContain('A letter that you work on is written for somebody else: whoever writes is not the customer whom it is about.')
    expect(told()).toHaveLength(1)
    expect(told()[0]).toContain('- "text" has the account “DE02 1203 0000 0000 2020 51”, of Rosa Lamont (K-1002)')
    expect(told()[0]).toContain('Nothing has happened.')
    expect(c.heard().filter((text) => text.includes('of_somebody_else'))).toEqual([])
  })

  test('it sends the same again: a person reads the sentence, and what he would get to know', async () => {
    const { runId, asked, decide } = await works([FINDS, sends(TELLS), sends(TELLS)])
    expect(asked).toMatchObject({ askedBy: 'speaks-for-check', people: { role: 'role:finance-lead' }, together: null, speaksFor: { sentences: [SENTENCE], more: 0, isTheirs: false, proof: null, does: 'tells', gives: ['DE02 1203 0000 0000 2020 51'], whose: 'Rosa Lamont (K-1002)' } })
    expect(asked).not.toHaveProperty('unfinished')
    expect(done()).toEqual([])
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual([TELLS])
  })

  test('the person says no: nothing goes out, and the agent hears why', async () => {
    const { runId, decide } = await works([FINDS, sends(TELLS), sends(TELLS), sends(ASKS)])
    await decide('no')
    await c.w.over(runId)
    expect(done()).toEqual([ASKS])
    expect(c.heard().some((text) => text.includes('Nobody knows whether he may.'))).toBeTrue()
  })

  test('a person has said yes: what it writes next needs no other one', async () => {
    const more = 'Dear Ben Weber, once more: DE02 1203 0000 0000 2020 51, in Kiel.'
    const { runId, decide } = await works([FINDS, sends(TELLS), sends(TELLS), sends(more)])
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual([TELLS, more])
  })

  test.each<[string, string, string]>([
    ['nothing of hers stands in it', ASKS, 'ben@post.test'],
    ['only what he has written himself', 'Dear Ben Weber, we have read that we should take DE89 3704 0044 0532 0130 00 for Rosa Lamont.', 'ben@post.test'],
    ['it goes to her own address', TELLS, 'rosa@two.test'],
  ])('%s: it goes out', async (_, text, to) => {
    const { asked } = await works([FINDS, sends(text, to)])
    expect([asked, done(), told()]).toEqual([null, [text], []])
  })

  test('an internal note is for colleagues', async () => {
    expect((await works([FINDS, sends(TELLS, 'K-1002', 'add-note')])).asked).toBeNull()
    expect(told()).toEqual([])
  })
})

describe('what it changes', () => {
  test('it hears that before anything is changed, and a person decides when it insists', async () => {
    const { runId, asked, decide } = await works([FINDS, changes, changes])
    expect(told()).toHaveLength(1)
    expect(told()[0]).toContain('this would change something for that customer, Rosa Lamont (K-1002).')
    expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { does: 'changes', gives: [], whose: 'Rosa Lamont (K-1002)' } })
    expect(done()).toEqual([])
    await decide('yes')
    await c.w.over(runId)
    expect(done()).toEqual(['DE89370400440532013000'])
  })

  test('a yes to what it tells is no yes to what it changes', async () => {
    const { runId, decide } = await works([FINDS, sends(TELLS), sends(TELLS), changes, changes])
    await decide('yes')
    await c.w.until(async () => (await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`).length > 0 || (await c.w.engine.result(runId)) !== null, 'the second approval')
    const { asked } = await next(runId)
    expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { does: 'changes' } })
    expect(done()).toEqual([TELLS])
  })

  test('nobody has looked her up: nothing says whose account that is', async () => {
    const { asked } = await works([changes, changes])
    expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { does: 'changes', whose: null } })
  })

  test('a task for a colleague is what it should do', async () => {
    expect((await works([FINDS, { calls: [{ name: 'create-task', input: { customer: 'K-1002', text: 'Ask her whether Ben Weber may.' } }] }])).asked).toBeNull()
    expect(told()).toEqual([])
  })
})

describe('he may', () => {
  const SIGNED = `Hello,\n\n${SENTENCE} Her name is Rosa Lamont.\n\nKind regards\nBen Weber\nben@post.test`
  const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: { ticket: 'T-9' } }] }
  test.each<[string, JsonObject]>([
    ['a contact with his address', { ...ROSA, contacts: [{ email: 'ben@post.test' }] }],
    ['her guardian', { ...ROSA, guardian: 'Ben Weber' }],
    ['a note', { ...ROSA, note: 'Her son Ben Weber has power of attorney, seen on 3 May 2026.' }],
  ])('%s: nobody hears anything', async (_, customer) => {
    c.customers = [customer]
    c.ticket = { id: 'T-9', from: 'Ben Weber <ben@post.test>', body: SIGNED }
    const { asked } = await works([TICKET, FINDS, sends(TELLS), changes], { said: 'T-9' })
    expect([asked, done(), told()]).toEqual([null, [TELLS, 'DE89370400440532013000'], []])
    expect(c.heard().filter((text) => text.includes('of_somebody_else'))).toEqual([])
  })

  test('the ticket says from whom it is, and nothing else does: it hears that where it reads the letter', async () => {
    c.ticket = { id: 'T-9', from: 'Ben Weber <ben@post.test>', body: SIGNED }
    const { asked } = await works([TICKET, FINDS, sends(TELLS), sends(TELLS)], { said: 'T-9' })
    expect(first()).not.toContain('written for somebody else')
    expect(c.heard().filter((text) => text.includes('A letter that you have read here is written for somebody else'))).toHaveLength(1)
    expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { sentences: [SENTENCE], gives: ['DE02 1203 0000 0000 2020 51'] } })
  })

  test('he writes that he has a power of attorney: that is a word of his, and a person reads it', async () => {
    const { asked } = await works([FINDS, changes, changes], { said: LETTER.replace('she is 84.', 'and I have a power of attorney.') })
    expect(first()).toContain('They write that they may. Nobody has looked at that, and anybody can write it.')
    expect(asked).toMatchObject({ speaksFor: { proof: 'said', does: 'changes' } })
  })
})

test('when a person is asked anyway, they read it too, and it is never decided together with others', async () => {
  const { asked } = await works([FINDS, sends(ASKS)], { pkg: writer(ALWAYS) })
  expect(asked).toMatchObject({ askedBy: 'action:send-answer', together: null, speaksFor: { sentences: [SENTENCE], does: null, gives: [], whose: null } })
  expect(asked).not.toHaveProperty('alsoBy')
})

test('a customer who writes for herself, and one who has bought a lamp for her mother', async () => {
  for (const said of ['Hello, which account do you have for me? Rosa Lamont', 'Hello, I am writing because I bought a lamp for my mother. Which account do you have for me? Rosa Lamont']) {
    c.fresh()
    c.customers = [ROSA]
    const { asked } = await works([FINDS, sends('Dear Rosa Lamont, it is DE02 1203 0000 0000 2020 51.', 'rosa@two.test'), changes], { said })
    expect([asked, told(), done().length]).toEqual([null, [], 2])
    expect(first()).not.toContain('for somebody else')
  }
})

test('two customers were read, and only one is hers', async () => {
  c.customers = [ROSA, ANNA]
  const { asked } = await works([FINDS, sends(TELLS), sends(TELLS)])
  expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { whose: 'Rosa Lamont (K-1002)' } })
})

/** The agent only writes, and a step of the workflow sends it. */
const byStep = () => writer(NEVER, { mode: 'read', tools: ['read:find-customers'], steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: send-answer, with: { to: ben@post.test, text: "\${steps.figures.output.answer}" } }` })

test('an agent writes, and a step sends it: the agent hears it about its answer, and writes another one', async () => {
  c.says([FINDS, over(TELLS), over(ASKS)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  expect((await next(runId)).asked).toBeNull()
  expect(done()).toEqual([ASKS])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('A later step sends your answer, and whoever gets it writes for a customer, and it tells them something about this customer')
})

test('it gives the same answer again: whoever decides reads it before the step sends it', async () => {
  c.says([FINDS, over(TELLS), over(TELLS)])
  const runId = await c.start(byStep(), { invoiceId: LETTER })
  const { asked, decide } = await next(runId)
  expect(asked).toMatchObject({ askedBy: 'speaks-for-check', speaksFor: { does: 'tells', gives: ['DE02 1203 0000 0000 2020 51'] } })
  expect(done()).toEqual([])
  await decide('yes')
  await c.w.over(runId)
  expect(done()).toEqual([TELLS])
})
