/** The scan of a pile (#2215): an agent takes the amount of one paper and the account of the next. It hears that first. What it asks for again all the same, and what a step of the workflow asks for, a person reads. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, WITH_FILE } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { addAttempt, endAttempt, markAttemptSent, usedPapersOf } from '../../store/index.ts'
import { pdfFile, type ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: A bill gets booked. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const book = (approval: string): Array<[path: string, text: string]> => [
  ['ontology/actions/book-bill.yaml', `id: book-bill
title: Book the bill of a supplier
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    invoiceId: { type: string }
    number: { type: string }
    amount: { type: string, format: decimal }
    account: { type: string }
  required: [invoiceId, number, amount, account]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.number}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/bill.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].map((who) => `permit (\n  principal == ${who},\n  action == Action::"book-bill",\n  resource\n);\n`).join('\n')],
]
const NEVER = '{ when: never, reason: A bill is only booked. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const packageWith = (approval = NEVER, more = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['action:book-bill'], ...WITH_FILE, files: book(approval), ...more })

const bill = (number: string, amount: string, account: string) => ({ lines: ['Lamp House Ltd', `Invoice no. ${number}`, `Total ${amount} EUR`, `IBAN ${account}`] })
const PILE = pdfFile([bill('RE-2027-0811', '1,190.00', 'DE89 3704 0044 0532 0130 00'), bill('RE-2027-0812', '238.50', 'DE02 1203 0000 0000 2020 51')])
const RIGHT = { invoiceId: 'R-1', number: 'RE-2027-0811', amount: '1190.00', account: 'DE89370400440532013000' }
const MIXED = { ...RIGHT, account: 'DE02120300000000202051' }
const books = (...inputs: JsonObject[]): ScriptedAnswer => ({ calls: inputs.map((input) => ({ name: 'book-bill', input })) })

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], pkg = packageWith(), bytes = PILE) {
  const file = await c.w.handIn('pile.pdf', bytes)
  c.says([...script, over('booked')])
  const runId = await c.start(pkg, { invoiceId: 'R-1', file }, { files: { file } })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { file, runId, asked, decide: (answer: 'yes' | 'no', reason: string | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason }) }
}
const booked = () => c.moved.map(({ account }) => account)

test('the agent hears that its values are out of two papers, takes them from one, and nobody is asked', async () => {
  const { runId, asked } = await acts([books(MIXED), books(RIGHT)])
  expect(asked).toBeNull()
  expect(booked()).toEqual([RIGHT.account])
  expect((c.model.requests[0]!.messages[0] as { text: string }).text).toContain('holds 2 documents, one behind the other: page 1 (RE-2027-0811); page 2 (RE-2027-0812)')
  expect(c.heard().join()).toContain('Refused (mixed_papers)')
  expect(c.heard().join()).toContain('"number", "amount" on page 1; "account" on page 2')
  const events = (await c.w.events(runId)).filter(({ type }) => type.startsWith('action.')).map((event) => [event.type, 'problem' in event ? event.problem?.code : null])
  expect(events.slice(0, 2)).toEqual([['action.asked', null], ['action.refused', 'mixed_papers']])
})

test('what it asks for again all the same, a person decides, and reads which value stands on which page', async () => {
  const { file, runId, asked, decide } = await acts([books(MIXED), books(MIXED)])
  expect(asked).toMatchObject({ askedBy: 'papers-check', together: null, papers: { file, documents: 2, isMixed: true, parts: [{ from: 1, to: 1, paths: ['/number', '/amount'] }, { from: 2, to: 2, paths: ['/account'] }] } })
  expect(booked()).toEqual([])
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(booked()).toEqual([MIXED.account])
})

test('with a no the agent hears why, and books it right', async () => {
  const { runId, decide } = await acts([books(MIXED), books(MIXED), books(RIGHT)])
  await decide('no', 'That is the account of the other bill.')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.heard().join()).toContain('That is the account of the other bill.')
  expect(booked()).toEqual([RIGHT.account])
})

test('two bills of one answer, each out of its own paper, and a file with one bill alone: nobody hears of anything', async () => {
  const other = { invoiceId: 'R-2', number: 'RE-2027-0812', amount: '238.50', account: 'DE02120300000000202051' }
  expect((await acts([books(RIGHT, other)])).asked).toBeNull()
  expect(booked().toSorted()).toEqual([other.account, RIGHT.account])
  expect(c.heard().join()).not.toContain('mixed_papers')

  c.moved.length = 0
  const { asked } = await acts([books(MIXED)], packageWith(), pdfFile([bill('RE-2027-0811', '1,190.00', 'DE02 1203 0000 0000 2020 51')]))
  expect(asked).toBeNull()
  expect(booked()).toEqual([MIXED.account])
})

test('whoever is asked anyway reads on which page of the scan the bill stands', async () => {
  const { asked } = await acts([books(RIGHT)], packageWith(ALWAYS))
  expect(asked).toMatchObject({ askedBy: 'action:book-bill', papers: { documents: 2, isMixed: false, parts: [{ from: 1, to: 1, paths: ['/number', '/amount', '/account'] }] } })
})

test('a step of the workflow that asks: nobody is left who could hear it, so a person decides at once', async () => {
  const steps = (figures: string) => `${figures}\n- { id: book, title: Book, kind: action, action: book-bill, with: { invoiceId: R-1, number: RE-2027-0811, amount: "238.50", account: DE89370400440532013000 } }`
  const { asked } = await acts([], packageWith(NEVER, { steps }))
  expect(asked).toMatchObject({ askedBy: 'papers-check', papers: { isMixed: true, parts: [{ paths: ['/number', '/account'] }, { paths: ['/amount'] }] } })
  expect(booked()).toEqual([])
})

test('an agent whose answer a step books hears of it once, before the step has it', async () => {
  const fields = { type: 'object', properties: { number: { type: 'string' }, amount: { type: 'string', format: 'decimal' }, account: { type: 'string' } }, required: ['number', 'amount', 'account'] }
  const pkg = packageWith(NEVER, {
    mode: 'read', tools: [], answer: JSON.stringify(fields),
    steps: (figures: string) => `${figures}\n- { id: book, title: Book, kind: action, action: book-bill, with: { invoiceId: R-1, number: "\${steps.figures.output.answer.number}", amount: "\${steps.figures.output.answer.amount}", account: "\${steps.figures.output.answer.account}" } }`,
  })
  const reads = ({ invoiceId: _, ...bill }: JsonObject) => JSON.stringify({ answer: bill })
  expect((await acts([reads(MIXED), reads(RIGHT)], pkg)).asked).toBeNull()
  expect(booked()).toEqual([RIGHT.account])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('on page 1; \\"answer/account\\" on page 2')
  // whoever gives the same answer again means it, and then a person decides
  c.moved.length = 0
  expect((await acts([reads(MIXED), reads(MIXED)], pkg)).asked).toMatchObject({ askedBy: 'papers-check' })
  expect(booked()).toEqual([])
})

test('an account that the rules hide is found all the same, and no value of it is written down', async () => {
  c.checks()
  const signs = () => [...(c.model.requests[0]!.messages[0] as { text: string }).text.matchAll(/\[iban \d \w+\]/g)].map(([sign]) => sign)
  let file = ''
  const { runId, asked } = await acts([
    // a model writes the sign that it has read
    (() => books({ ...RIGHT, account: signs()[1]! })) as never,
    (() => books({ ...RIGHT, account: signs()[1]! })) as never,
  ])
  file = asked!.papers!.file
  expect(file).not.toBe('')
  expect(asked).toMatchObject({ askedBy: 'papers-check', papers: { isMixed: true, parts: [{ from: 1 }, { from: 2, paths: ['/account'] }] } })
  expect(JSON.stringify(await c.w.kept(runId))).not.toMatch(/DE02 ?1203/)
})

const THREE = [RIGHT, { invoiceId: 'R-2', number: 'RE-2027-0812', amount: '238.50', account: 'DE02120300000000202051' }, { invoiceId: 'R-3', number: 'RE-2027-0813', amount: '77.35', account: 'DE44500105175407324931' }] as const
const PILE_OF_THREE = pdfFile([bill('RE-2027-0811', '1,190.00', 'DE89 3704 0044 0532 0130 00'), bill('RE-2027-0812', '238.50', 'DE02 1203 0000 0000 2020 51'), bill('RE-2027-0813', '77.35', 'DE44 5001 0517 5407 3249 31')])
const usedOf = (file: string, runId: string) => c.w.t.store.inArea('finance', async (tx) => {
  const [run] = await c.w.sql<Array<{ caseId: string }>>`select case_id as "caseId" from runs where id = ${runId}`
  return (await usedPapersOf(tx, [{ id: file, caseId: run!.caseId }])).get(file)
})

test('after each bill the agent hears which ones are left, until something was done with all of them', async () => {
  const { file, runId } = await acts([books(THREE[0]), books(THREE[2]), books(THREE[1])], packageWith(), PILE_OF_THREE)
  const told = c.heard()
  expect(told[0]).toContain('Its values stand on page 1 of a file that holds 3 documents, one behind the other. Nothing was done yet with 2 of them: page 2; page 3.')
  expect(told[1]).toContain('Its values stand on page 3 of a file that holds 3 documents, one behind the other. Nothing was done yet with 1 of them: page 2.')
  expect(told[2]).not.toContain('documents')
  const all = [1, 2, 3].map((page) => ({ from: page, to: page }))
  const used = await usedOf(file, runId)
  expect({ ...used!, used: used!.used.toSorted((a, b) => a.from - b.from) }).toEqual({ file, all, used: all })
})

test('what did not happen and what was taken back is left again', async () => {
  const { file, runId } = await acts([books(THREE[0]), books(THREE[1])], packageWith(), PILE_OF_THREE)
  const { sql } = c.w
  const pages = async () => (await usedOf(file, runId))?.used.map(({ from }) => from).toSorted()
  expect(await pages()).toEqual([1, 2])
  await sql`update action_attempts set contradiction = '{"kind":"did_not_happen"}'::jsonb where run_id = ${runId} and note #>> '{papers,used,0,from}' = '1'`
  expect(await pages()).toEqual([2])
  const [booked] = await sql<Array<{ id: string; caseId: string }>>`select id, case_id as "caseId" from action_attempts where run_id = ${runId} and note #>> '{papers,used,0,from}' = '2'`
  await c.w.t.store.inArea('finance', async (tx) => {
    const at = c.w.clock.now()
    await addAttempt(tx, { id: 'undo', runId, caseId: booked!.caseId, releaseDigest: 'd', requestKey: 'undo', action: 'cancel', key: 'undo', keyFields: [], input: { inline: {} }, inputDigest: 'd', keyIsSent: true, undoes: booked!.id, at })
    await markAttemptSent(tx, 'undo', { at, answerBy: at, lateMs: 0 })
    await endAttempt(tx, { id: 'undo', runId }, { state: 'done', settledBy: 'answer', at, output: { inline: {} }, lookAt: null })
  })
  expect(await pages()).toBeUndefined()
})

test('an answer with a list of bills that lacks one is asked about it once', async () => {
  const fields = { type: 'object', properties: { number: { type: 'string' }, amount: { type: 'string', format: 'decimal' }, account: { type: 'string' } }, required: ['number', 'amount', 'account'] }
  const pkg = packageWith(NEVER, { mode: 'read', tools: [], answer: JSON.stringify({ type: 'array', items: fields }) })
  const reads = (...bills: ReadonlyArray<(typeof THREE)[number]>) => JSON.stringify({ answer: bills.map(({ invoiceId: _, ...bill }) => bill) })
  await acts([reads(THREE[0], THREE[2]), reads(...THREE)], pkg, PILE_OF_THREE)
  expect(c.model.requests).toHaveLength(2)
  expect(JSON.stringify(c.model.requests[1]!.messages)).toContain('The file holds 3 documents, one behind the other, and your answer has nothing out of 1 of them: page 2.')
  // whoever gives the same answer again means it
  await acts([reads(THREE[0]), reads(THREE[0])], pkg, PILE_OF_THREE)
  expect(c.model.requests).toHaveLength(2)
})
