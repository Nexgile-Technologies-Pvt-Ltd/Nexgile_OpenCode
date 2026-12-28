/** SAF-4: a case that begins with a text that can hurt somebody. A person says whether it is worked on, and the people of the area hear of it once. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createContentChecks, harmDesk, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { verifyRecord } from '../../record/index.ts'
import { MadeUpHarms, MemoryGateway } from '../../testing/index.ts'
import { KEYS, RunsWorld } from './world.ts'

setDefaultTimeout(60_000)

let w: RunsWorld
const meanings = new MadeUpHarms()
let harm: Record<string, unknown> = {}
const policyOf = () => parseContentPolicy({ harm })
/** What reached the business system. */
const sent: string[] = []
beforeAll(async () => {
  w = await RunsWorld.open()
  for (const [id, role] of [['otto', 'operator'], ['cora', 'care'], ['ada', 'administrator']]) {
    await w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id!}, 'https://id.example.com', ${id!}, ${`${id}@acme.test`}, ${id!}, now(), now())`
    await w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${id!}, ${role!}, 'hand', 'test', now())`
  }
})
afterAll(() => w?.drop())
beforeEach(() => {
  sent.length = 0
  harm = { places: { input: { threats: 'ask', hate: 'note' } }, tell: ['care'] }
  meanings.away = null
  const content = createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: KEYS }), policyOf, meanings })
  Object.assign(w.outside, {
    content: content.check, reveal: content.reveal, harm: harmDesk(policyOf),
    gateway: new MemoryGateway({ reads: {}, actions: { 'book-refund': { key: ['invoiceId'], run: async ({ invoiceId }) => (sent.push(String(invoiceId)), { refundId: `G-${String(invoiceId)}` }) } } }),
  })
})

const refund = flow('- { id: pay, title: Pay, kind: action, action: book-refund, with: { invoiceId: inv-1, amount: "40.00" } }')
const start = (letter: string) => w.start(refund, { list: [letter] }, { isLookedAt: true })
const answer = async (runId: string, goOn: boolean, person = 'cora') => w.questions.answer({ areaId: 'finance', questionId: (await w.question(runId)).questionId, person, answer: { goOn } })
const told = async (runId: string) => (await w.sql`select person_id as person, kind from notices where about = 'harm' and about_id = ${`run:${runId}`} order by person_id`) as Array<{ person: string; kind: string }>
const troubles = async (runId: string) => ((await w.sql`select message, times from troubles where code = 'content.harm' and about = ${JSON.stringify({ run: runId })}::text::jsonb`) as Array<{ message: string; times: number }>)
const isSound = async (runId: string) => expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()

test('a person of the area is asked before anything is done, and with a yes the case goes its way', async () => {
  const runId = await start('Pay, or <threats high>.')
  const question = await w.question(runId)
  expect(question.request).toMatchObject({ title: 'May this case be worked on? It came in with 1 sentence with threats (high)', people: { role: 'care', standInRole: 'administrator' } })
  expect(JSON.stringify(question.request)).not.toContain('Pay, or')
  expect(sent).toEqual([])
  expect((await w.row(runId)).state).toBe('waiting')
  expect(await answer(runId, true)).toMatchObject({ kind: 'taken' })
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent).toEqual(['inv-1'])
  await isSound(runId)
})

test('with a no it ends, nothing was done, and the reason names the subject and never the text', async () => {
  const runId = await start('I know where you live. <threats medium> <threats high>')
  await answer(runId, false)
  const end = await w.over(runId)
  expect(end).toMatchObject({ result: 'failed', problem: { code: 'content_refused', message: 'A person has decided that this case is not worked on. It came in with 2 sentences with threats (high).' } })
  expect(JSON.stringify(end)).not.toContain('where you live')
  expect(sent).toEqual([])
  expect(await w.states(runId)).toEqual({})
  await isSound(runId)
})

test('nobody may answer who is not asked, and without an answer nothing is done', async () => {
  const runId = await start('<threats low>')
  expect(await answer(runId, true, 'lea')).toMatchObject({ kind: 'refused', problem: { code: 'not_asked' } })
  const { questionId } = await w.question(runId)
  await w.forward(25 * 3_600_000)
  expect((await w.sql`select person_id as person, kind from notices where about = 'question' and about_id = ${questionId} order by created_at, person_id`) as unknown[]).toContainEqual({ person: 'ada', kind: 'stand_in' })
  await w.forward(24 * 3_600_000)
  expect(await w.over(runId)).toMatchObject({ result: 'failed' })
  expect(sent).toEqual([])
  await isSound(runId)
})

test('the people whom the area names hear of it at once, once, however often the program is stopped', async () => {
  const runId = await start('<threats high>')
  await w.question(runId)
  expect(await told(runId)).toEqual([{ person: 'cora', kind: 'asked' }])
  expect(await troubles(runId)).toEqual([{ message: 'A text in this run has threats (high). Look at it now, and help if somebody needs it.', times: 1 }])
  await w.restart()
  await w.restart()
  await answer(runId, true)
  await w.over(runId)
  expect(await told(runId)).toHaveLength(1)
  expect((await troubles(runId)).map(({ times }) => times)).toEqual([1])
  expect(await w.events(runId, 'content.checked')).toMatchObject([{ place: 'input', step: null, verdict: 'ask', harms: [{ harm: 'threats', level: 'high', rule: 'ask', count: 1, paths: ['/list/0'] }] }])
})

test('the try of a draft with made-up texts wakes nobody, and its record says what was found', async () => {
  const runId = await w.start(refund, { list: ['<threats high>'] }, { isLookedAt: true, isTry: true })
  expect((await w.question(runId)).request).toMatchObject({ title: expect.stringContaining('threats (high)') })
  expect(await w.events(runId, 'content.checked')).toMatchObject([{ harms: [{ harm: 'threats', level: 'high' }] }])
  expect(await told(runId)).toEqual([])
  expect(await troubles(runId)).toEqual([])
})

test('what is only noted stands in the record: nobody is told, nobody is asked, and the complaint is worked on', async () => {
  const runId = await start('You <hate low> have lost my parcel.')
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent).toEqual(['inv-1'])
  expect(await told(runId)).toEqual([])
  expect(await troubles(runId)).toEqual([])
  expect(await w.events(runId, 'content.checked')).toMatchObject([{ verdict: 'pass', harms: [{ harm: 'hate', level: 'low', rule: 'note' }] }])
})

test('an area that says nothing else is told of somebody who may hurt themselves, by its operators', async () => {
  harm = {}
  const runId = await start('<self_harm medium>')
  expect((await w.question(runId)).request).toMatchObject({ people: { role: 'operator' } })
  expect(await told(runId)).toEqual([{ person: 'otto', kind: 'asked' }])
  await answer(runId, false, 'otto')
  await w.over(runId)
})

test('without the switch nothing is asked, told or written', async () => {
  harm = null as never
  const runId = await start('<threats high> <self_harm high>')
  expect(await w.over(runId)).toMatchObject({ result: 'done' })
  expect(await w.events(runId, 'content.checked')).toEqual([])
  expect(await told(runId)).toEqual([])
})
