/** Money that a program of an agent has worked out (SBX-3): it goes out by itself only when a rule, a system, a file or a person says the same amount. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import type { Reply, ScriptedAnswer } from '../../testing/index.ts'
import { analystPackage, COUNTER } from './analyst.ts'
import { CalculatingWorld, code, over } from './world.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

/** One refund for each case, so that each test can pay the same invoice back. */
function acting(options: Parameters<typeof analystPackage>[0]): ReturnType<typeof analystPackage> {
  const pkg = analystPackage(options)
  return { ...pkg, actions: { ...pkg.actions, 'book-refund': { ...pkg.actions['book-refund']!, key: ['${run.caseId}', '${input.invoiceId}'] } } }
}
const ACTS = acting({ mode: 'act', tools: ['read:get-invoice', 'action:book-refund', 'rule:refund-allowed', 'rule:most-refund'] })
const pays = (amount: string, invoiceId = 'R-1'): ScriptedAnswer => ({ calls: [{ name: 'book-refund', input: { invoiceId, amount } }] })
const reads: ScriptedAnswer = { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }
const decides = (amount: string): ScriptedAnswer => ({ calls: [{ name: 'refund-allowed', input: { amount, status: 'paid' } }] })

/** Runs until it is over, or until a person is asked. */
async function acts(script: ReadonlyArray<ScriptedAnswer | Reply>, input: JsonObject = { invoiceId: 'R-1' }, pkg = ACTS) {
  c.says(script)
  const runId = await c.start(pkg, input)
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  return { runId, approval: open[0] ?? null }
}

test('an amount that only the program gives waits for a person, and is paid when the person agrees', async () => {
  c.invoice = { amount: '40.00', status: 'paid' }
  const { runId, approval } = await acts([reads, code('print("refund:", 40 * 3 / 10)'), pays('12.00'), over('paid')])
  expect(c.refunds).toEqual([])
  const asked = (await c.w.approvals.get('finance', approval!.id))!
  expect(asked).toMatchObject({ request: { askedBy: 'calculation-check', isCalculated: true, because: null, together: null, amount: { value: '12', currency: 'EUR' } } })
  await c.w.approvals.decide({ areaId: 'finance', approvalId: approval!.id, person: 'lea', answer: 'yes', reason: null })
  expect(await c.w.over(runId)).toMatchObject({ result: 'done', output: { answer: 'paid' } })
  expect(c.refunds).toEqual([{ invoiceId: 'R-1', amount: '12.00' }])
})

test('an amount that a system, a person or a rule says too is paid at once', async () => {
  // a system, which writes it in another way
  c.invoice = { amount: '40', status: 'paid' }
  expect((await acts([reads, code('print(40)'), pays('40.00'), over('paid')])).approval).toBeNull()
  // whoever started the run, as people write amounts
  expect((await acts([code('print(123.5)'), pays('123.50', 'R-2'), over('paid')], { invoiceId: 'Please give back 123,50 € for R-2' })).approval).toBeNull()
  // a rule that gives it back
  expect((await acts([code('print(5000)'), { calls: [{ name: 'most-refund', input: { status: 'paid' } }] }, pays('77.00', 'R-3'), over('paid')])).approval).toBeNull()
  expect(c.refunds.map(({ amount }) => amount)).toEqual(['40.00', '123.50', '77.00'])
})

test('it is never approved together with others, also where the package lets people do that with small amounts', async () => {
  const refund = ACTS.actions['book-refund']!
  const together = { max_amount: { amount: '100.00', currency: 'EUR' }, reason: 'They are small.' }
  const small: typeof ACTS = { ...ACTS, actions: { ...ACTS.actions, 'book-refund': { ...refund, approval: { ...refund.approval, when: 'always', together } as typeof refund.approval } } }
  const askedFor = async (script: ReadonlyArray<ScriptedAnswer | Reply>) => (await c.w.approvals.get('finance', (await acts(script, undefined, small)).approval!.id))!.request
  expect(await askedFor([reads, pays('12.00'), over('paid')])).toMatchObject({ askedBy: 'action:book-refund', together: 'They are small.' })
  const asked = await askedFor([reads, code('print(12)'), pays('12.00'), over('paid')])
  expect(asked).toMatchObject({ askedBy: 'action:book-refund', isCalculated: true, together: null })
  // "1,230" can be more than a thousand: nobody says yes to that in a heap
  const said = (await c.w.approvals.get('finance', (await acts([pays('1.23', 'R-3'), over('paid')], { invoiceId: 'Please give back 1,230 for R-3' }, small)).approval!.id))!.request
  expect(said).toMatchObject({ askedBy: 'action:book-refund', together: null, twoWays: [{ path: '/amount', kind: 'number', written: '1,230', took: '1.23', other: '1230', tells: 'nothing' }] })
})

test('whoever was asked decides, also when somebody has said the amount meanwhile', async () => {
  const both = acting({
    mode: 'act', tools: ['action:book-refund'],
    steps: (figures) =>
      `- { id: both, title: Both, kind: parallel, branches: [{ id: pays, title: Pays, steps: [${figures.slice(2)}] }, { id: asks, title: Asks, steps: [{ id: how, title: How much, kind: ask, to: role:finance-lead, question: How much?, form: [{ id: note, label: Note, kind: text }], deadline: 1d }] }] }`,
  })
  c.says([code('print(12)'), pays('12.00'), over('not paid')])
  const runId = await c.start(both)
  let approvals: Array<{ id: string }> = []
  await c.w.until(async () => (approvals = await c.w.sql`select id from approvals where run_id = ${runId}`).length === 1, 'the approval')
  await c.w.questions.answer({ areaId: 'finance', questionId: (await c.w.question(runId)).questionId, person: 'lea', answer: { note: '12.00' } })
  await c.w.approvals.decide({ areaId: 'finance', approvalId: approvals[0]!.id, person: 'lea', answer: 'no', reason: 'Not this one.' })
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.refunds).toEqual([])
})

test('a rule that only gets the amount from the agent does not say it', async () => {
  expect((await acts([code('print(12)'), decides('12.00'), pays('12.00'), over('paid')])).approval).not.toBeNull()
  expect(c.refunds).toEqual([])
})

test('a file that a program of the agent has written does not say it either', async () => {
  const writes = code('print(12)\nopen("refund.csv", "w").write("invoice;amount\\nR-1;12.00\\n")')
  expect((await acts([writes, pays('12.00'), over('paid')])).approval).not.toBeNull()
  expect(c.refunds).toEqual([])
})

test('an amount that a person has written into a question of the workflow is paid at once', async () => {
  const asks = acting({
    mode: 'act', tools: ['action:book-refund'],
    steps: (figures) => `- { id: how, title: How much, kind: ask, to: role:finance-lead, question: How much?, form: [{ id: note, label: Note, kind: text }], deadline: 1d }\n${figures}`,
  })
  c.says([code('print(12.5)'), pays('12.50'), over('paid')])
  const runId = await c.start(asks)
  expect(await c.w.questions.answer({ areaId: 'finance', questionId: (await c.w.question(runId)).questionId, person: 'lea', answer: { note: 'Please give back 12,50 €' } })).toMatchObject({ kind: 'taken' })
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.refunds).toEqual([{ invoiceId: 'R-1', amount: '12.50' }])
})

test('without a program behind it, everything is as before', async () => {
  expect((await acts([reads, pays('12.00'), over('paid')])).approval).toBeNull()
  // a program that did not run has given no number
  await c.turn(false)
  try {
    expect((await acts([reads, code('print(13)'), pays('13.00', 'R-2'), over('paid')])).approval).toBeNull()
  } finally {
    await c.turn(true)
  }
  expect(c.refunds.map(({ amount }) => amount)).toEqual(['12.00', '13.00'])
})

test('an amount that a later step of the workflow takes from the agent waits for a person too', async () => {
  const books = acting({
    tools: ['read:get-invoice'], answer: '{ type: string, format: decimal, currency: EUR }',
    steps: (figures) => `${figures}\n- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "${'${input.invoiceId}'}", amount: "${'${steps.figures.output.answer}'}" } }`,
  })
  c.says([reads, code('print(40 * 0.3)'), over('12.00')])
  const runId = await c.start(books)
  await c.w.until(async () => (await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open' and request->>'askedBy' = 'calculation-check'`).length === 1, 'the approval')
  expect(c.refunds).toEqual([])

  c.says([reads, code('print(40)'), over('40.00')])
  expect(await c.w.over(await c.start(books))).toMatchObject({ result: 'done' })
  expect(c.refunds).toEqual([{ invoiceId: 'R-1', amount: '40.00' }])
})

test('an amount that a helper has worked out waits for a person when the agent that asked it pays it', async () => {
  const lead = acting({ calculate: null, mode: 'act', tools: ['action:book-refund'], more: 'team: { helpers: [{ agent: counter }], tools: [action:book-refund] }', files: [COUNTER] })
  c.says((request, place) => {
    if (request.instructions.includes('You work out numbers.')) return place === 0 ? code('print(40 * 0.3)') : over('12.00')
    return [{ calls: [{ name: 'counter', input: { what: '30 percent of 40' } }] }, pays('12.00'), over('paid')][place]!
  })
  const runId = await c.start(lead)
  await c.w.until(async () => (await c.w.sql`select 1 from approvals where run_id = ${runId} and state = 'open' and request->>'askedBy' = 'calculation-check'`).length === 1, 'the approval')
  expect(c.boxes.seen).toHaveLength(1)
  expect(c.refunds).toEqual([])
  // whose program it was stands in the record
  expect((await c.w.kept(runId)).filter(({ event }) => event.type === 'code.asked').map(({ actor }) => actor)).toEqual([{ kind: 'agent', id: 'counter', calledBy: 'analyst' }])
})
