/** What a look finds beside the first signs, and what it says for the findings of Studio (EVA-7, #2192). The model is a program here. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GroupsReportSchema, type GroupsOrder, type GroupsReport, SIGNS_OF_WORK, WENT_WRONG } from '@nexgile/agent-spec/improve'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, processMeaningFinder } from '../../content-checks/index.ts'
import type { Json, ModelAnswer, ModelClient } from '../../contracts/index.ts'
import { closeWords } from '../../quality/reasons.ts'
import { newCaseKey, readRuntimeKeys, wrapCaseKey } from '../../record/case-keys.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { countNewLowScores, deleteWrongCases, listWrongWaiting } from '../../store/index.ts'
import { WrongGroupsDesk } from '../groups.ts'
import { saidNoIn } from './said-no.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000
const now = new Date('2026-12-28T09:00:00Z')
const keys = readRuntimeKeys([{ id: 'k', key: Buffer.alloc(32, 7).toString('base64') }])
const at = (days: number, more = 0) => new Date(now.getTime() - days * DAY + more)

let t: TestStore
let owner: SQL
let releases: string[]
const meanings = processMeaningFinder()
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releases = [await addTestRelease(t.store, 'finance', '1.7.0'), await addTestRelease(t.store, 'finance', '1.8.0')]
})
afterAll(async () => {
  await meanings.close()
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  await owner`set session_replication_role = replica`
  for (const table of ['wrong_cases', 'wrong_groups', 'wrong_group_joins', 'quality_pieces', 'quality_scores', 'quality_runs', 'studio_agent_days', 'conversation_turns', 'conversations', 'limit_reservations', 'limit_counters', 'action_attempts', 'decisions', 'approvals', 'run_events', 'run_facts', 'runs', 'cases']) await owner`delete from ${owner(table)}`
  asked = 0
  answers = {}
})

let made = 0
interface MadeRun { days?: number; state?: string; agent?: string; release?: number; error?: string; isTest?: boolean }
async function addRun({ days = 1, state = 'done', agent = 'refunds', release = 1, error, isTest = false }: MadeRun = {}): Promise<string> {
  const [id, when] = [`look-${++made}`, at(days, made)]
  await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${id}, 'refunds', 'refund', ${id}, ${id}, ${when}, ${when})`
  await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, is_test, started_by_kind, started_by, input, error, created_at, started_at, ended_at)
    values ('finance', ${id}, ${id}, ${releases[release]!}, 'refunds', 'refund', ${state}, ${isTest}, 'api', 'x', '{}', ${error ? JSON.stringify({ code: 'x', message: error }) : null}::text::jsonb, ${when}, ${when}, ${when})`
  await owner`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses)
    values ('finance', ${id}, ${id}, ${when}, 'refunds', 'refund', ${releases[release]!}, ${state}, 'api', 'x', 1, array['agent:' || ${agent}::text])`
  return id
}
const addEvent = (run: string, type: string, days = 1) =>
  owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${run}, 1, 'k', ${at(days)}, ${type}, 1, 'system', ${'d'.repeat(64)}, '{}', ${'d'.repeat(64)})`
async function addTurn(talk: string, number: number, run: string, sign: string | null, days = 1): Promise<void> {
  await owner`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, sign) values ('finance', ${talk}, ${number}, ${run}, ${`${talk}-${number}`}, 'b', '\\x00', ${at(days)}, ${sign})`
}
/** What a judge wrote about these runs, each with the key of its case. */
async function addLow(runs: string | readonly string[], severity: string | null, { agent = 'refunds', days = 1, says = 'The amount is wrong.' }: { agent?: string; days?: number; says?: string } = {}): Promise<void> {
  const rows = await Promise.all((typeof runs === 'string' ? [runs] : runs).map(async (run) => {
    const key = newCaseKey()
    const reason = await closeWords(t.store.objects, { areaId: 'finance', runId: run }, { agent, judge: 'judge:right' }, key, says)
    return { run, key: Buffer.from(wrapCaseKey(keys, { areaId: 'finance', caseId: run }, key)).toString('hex'), reason: Buffer.from(reason!).toString('hex') }
  }))
  const given = owner`select * from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as g (run text, key text, reason text)`
  await owner`update cases c set data_key = decode(g.key, 'hex') from (${given}) g where c.area_id = 'finance' and c.id = g.run and c.data_key is null`
  await owner`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, chosen_at, ended_at)
    select 'finance', run, ${agent}, 'refunds', ${at(days)}::timestamptz::date, '1.8.0', 'sample', run, 'judged', 1, true, ${severity}, ${now}, ${now} from (${given}) g`
  await owner`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, reason, severity, at) select 'finance', run, ${agent}, 'judge:right', 'Right', 1, 1, 5, 4, decode(reason, 'hex'), ${severity}, ${now} from (${given}) g`
}
const addLowCall = (run: string, severity: string | null, isLow = true) =>
  owner`insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, event, tool, came, why, place, state, score, is_low, severity, chosen_at, ended_at)
    values ('finance', ${`c/${run}/${++made}`}, 'call', 'refunds', 'refunds', ${at(1)}::timestamptz::date, '1.8.0', ${run}, 3, 'read:get-invoice', 'done', 'sample', ${run}, 'judged', ${isLow ? 1 : 5}, ${isLow}, ${severity}, ${now}, ${now})`

let asked = 0
/** For what a case says, the name of its group and what kind it is. */
let answers: Record<string, { name: string; kind?: string }> = {}
const models: ModelClient = {
  highestCost: async () => ({ kind: 'cost', usd: '0.01', model: { connection: 'house', model: 'large', version: null } }) as never,
  async call({ messages }) {
    asked++
    const text = messages.map((message) => ('text' in message ? message.text : '')).join('\n')
    const known = [...text.slice(0, text.indexOf('The cases:')).matchAll(/^\d+\. (.*) \(\w+\)$/gm)].map(([, name]) => name!)
    const cases = [...text.slice(text.indexOf('The cases:')).matchAll(/^(\d+)\. (.*)$/gm)].map(([, n, says]) => ({ n: Number(n), says: says! }))
    const groups = [...Map.groupBy(cases, ({ says }) => Object.keys(answers).find((word) => says.includes(word)) ?? says)].map(([word, its]) => {
      const { name, kind } = answers[word] ?? { name: 'Something else', kind: 'other' }
      const there = known.indexOf(name)
      return { cases: its.map(({ n }) => n), cause: 'instructions', ...(kind && { kind }), ...(there >= 0 ? { group: there + 1 } : { name }) }
    })
    return { kind: 'answer', message: { role: 'assistant', text: JSON.stringify({ groups } as Json), calls: [] }, ended: 'finished', model: { connection: 'house', model: 'large', version: null }, usage: { inputTokens: 1, outputTokens: 1 }, costUsd: '0.001', tries: [] } as unknown as ModelAnswer
  },
}
const desk = new WrongGroupsDesk({
  store: (() => new Proxy({}, { get: (_, name) => Reflect.get(t.store, name).bind?.(t.store) ?? Reflect.get(t.store, name) }))() as never,
  keys, clock: { now: () => now } as never, record: { each: async function* () {} } as never, models, meanings,
  content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings }), modelOf: () => 'made-up-judge', policyOf: async () => ({ own: [], readable: [] }),
})
const look = async (more: Partial<GroupsOrder> = {}): Promise<GroupsReport> =>
  GroupsReportSchema.parse(JSON.parse(JSON.stringify(await desk.look('finance', { package: 'refunds', days: 30, usd: '5', tests: [], signs: [...SIGNS_OF_WORK], ...more }, { signal: new AbortController().signal }))))
const saidNo = (reasons: readonly string[], more: Parameters<typeof saidNoIn>[4] & { release?: number } = {}) => saidNoIn(owner, now, releases[more.release ?? 1]!, reasons, more)
const kindsOf = async () => (await owner`select run_id, kind, agent from wrong_cases order by kind, run_id`).map(({ run_id: run, kind, agent }: { run_id: string; kind: string; agent: string }) => [kind, run, agent])

describe('what counts', () => {
  test('is an error, work that was not in time, the same question again, somebody who wants a person, and a call or a talk that a judge found low', async () => {
    const [good, failed, late, first, second, third, taken, call, fine] = [await addRun(), await addRun({ state: 'failed', error: 'The system is away.' }), await addRun({ state: 'overdue' }), await addRun(), await addRun(), await addRun(), await addRun(), await addRun(), await addRun()]
    for (const [n, run, sign] of [[1, first, null], [2, second, 'asked_again'], [3, third, 'handed_over']] as const) await addTurn('talk-1', n, run, sign)
    await addEvent(taken, 'computer.taken')
    await addLowCall(call, 'high')
    await addLowCall(fine, null, false)
    // none of these: a test, work of long ago, and a run that somebody ended
    await addRun({ state: 'failed', isTest: true })
    await addRun({ state: 'failed', days: 40 })
    await addRun({ state: 'canceled' })
    await look()
    expect(await kindsOf()).toEqual([
      // the message says it of the answer before it
      ['asked_again', first, 'refunds'], ['error', failed, 'refunds'], ['error', late, 'refunds'], ['handed_over', second, 'refunds'], ['handed_over', taken, 'refunds'], ['low_score', call, 'refunds'],
    ].sort((a, b) => (`${a[0]} ${a[1]}` < `${b[0]} ${b[1]}` ? -1 : 1)))
    expect((await kindsOf()).flat()).not.toContain(good)
  })
  test('is only what an order names, and an order of before gets what it always got', async () => {
    await addRun({ state: 'failed', error: 'The system is away.' })
    await saidNo(['The amount is wrong.'])
    const before = await look({ signs: undefined })
    expect(before.looked).toEqual({ low_score: 0, mark: 0, repair: 0, said_no: 1, test: 0, error: 0, asked_again: 0, handed_over: 0 })
    expect(Object.keys(before)).not.toContain('runs')
    expect((await look()).looked).toMatchObject({ said_no: 1, error: 1 })
    // the first ones again: the error that is there now is not one of them
    expect((await look({ signs: undefined })).looked).toMatchObject({ said_no: 1, error: 0 })
  })
  test('leaves the tests that somebody else has told alone', async () => {
    const tests = [{ id: 'code', title: 'Code', why: 'Not explained.' }]
    expect((await look({ signs: [...WENT_WRONG], tests })).looked).toMatchObject({ test: 1 })
    expect((await look()).looked).toMatchObject({ test: 0 })
    expect(await owner`select 1 from wrong_cases where kind = 'test'`).toHaveLength(1)
    expect((await look({ signs: [...WENT_WRONG] })).looked).toMatchObject({ test: 0 })
  })
  test('is an error no more when somebody let it go on and it came to its end', async () => {
    const run = await addRun({ state: 'failed', error: 'The system is away.' })
    expect((await look()).looked).toMatchObject({ error: 1 })
    await owner`update runs set state = 'done', error = null where id = ${run}`
    expect((await look()).looked).toMatchObject({ error: 0 })
  })
})

describe('a look at one agent', () => {
  test('asks only about its work and that of nobody whom one can name', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount is wrong.', 'The amount is wrong again.'])
    await saidNo(['The amount of somebody else.'], { agents: ['agent:letters'] })
    await saidNo(['The amount, and two agents worked on it.'], { agents: ['agent:letters', 'agent:refunds'] })
    const seen = await look({ agent: 'refunds' })
    expect(seen).toMatchObject({ waiting: 0, looked: { said_no: 3 }, groups: [{ cases: 3, agent: 'refunds' }] })
    expect(await t.store.inArea('finance', (tx) => listWrongWaiting(tx, { package: 'refunds', from: at(30) }, { but: [], limit: 10 }))).toMatchObject([{ agent: 'letters' }])
    // the one of the other agent joins the same group as soon as its look comes
    expect(await look({ agent: 'letters' })).toMatchObject({ waiting: 0, groups: [{ cases: 4 }] })
  })
  test('asks no model when nothing is new, and costs nothing', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount is wrong.', 'The amount is wrong again.'])
    await look({ agent: 'refunds' })
    expect(asked).toBe(1)
    const quiet = await look({ agent: 'refunds' })
    expect([asked, quiet.costUsd, quiet.end, quiet.groups.length]).toEqual([1, '0', 'all', 1])
  })
})

describe('what findings are made of', () => {
  test('is the kind, the days, the releases, five examples, the worst word of a judge, and whether it is about money', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['An amount.', 'Its amount.'], { days: 6, release: 0 })
    const runs = await saidNo(['The amount.', 'That amount.', 'This amount.', 'Any amount.'], { days: 1 })
    await addLow(runs[0]!, 'high')
    await owner`insert into studio_agent_days (area_id, day, package, agent, runs) values ('finance', '2026-12-22', 'refunds', 'refunds', 40), ('finance', '2026-12-27', 'refunds', 'refunds', 60), ('finance', '2026-11-01', 'refunds', 'refunds', 9), ('finance', '2026-12-27', 'refunds', 'other', 5)`
    const { groups: [group], runs: all } = await look()
    expect(group!.more).toMatchObject({
      kind: 'value', days: [{ day: '2026-12-22', cases: 2 }, { day: '2026-12-27', cases: 4 }], worst: 'high', isMoney: false, first: '2026-12-22T09:00:00.000Z', last: '2026-12-27T09:00:03.000Z',
      versions: [{ version: '1.8.0', cases: 4, last: '2026-12-27T09:00:03.000Z' }, { version: '1.7.0', cases: 2, last: '2026-12-22T09:00:01.000Z' }],
    })
    expect(group!.more!.examples).toHaveLength(5)
    expect(group!.more!.examples[0]).toMatchObject({ run: expect.any(String), at: '2026-12-27T09:00:03.000Z', from: 'said_no', version: '1.8.0' })
    expect(all).toEqual([{ agent: 'refunds', day: '2026-12-27', runs: 60 }, { agent: 'refunds', day: '2026-12-22', runs: 40 }])
    await owner`update approvals set amount = '12.50' where run_id = ${runs[0]!}`
    expect((await look()).groups[0]!.more!.isMoney).toBe(true)
  })
  test('counts a day in the time zone of the area', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const runs = await saidNo(['The amount.', 'That amount.'])
    await owner`update runs set ended_at = '2026-12-26T23:30:00Z' where id in ${owner(runs)}`
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
    try {
      expect((await look()).groups[0]!.more!.days).toEqual([{ day: '2026-12-27', cases: 2 }])
    } finally {
      await owner`update areas set time_zone = 'UTC' where id = 'finance'`
    }
  })
  test('is also a single case when a judge says that it is bad, and the others wait for a second one', async () => {
    answers = { number: { name: 'Shows a secret number', kind: 'other' }, letter: { name: 'Forgets the greeting', kind: 'tone' } }
    await addLow(await addRun(), 'critical', { says: 'It shows the number.' })
    await addLow(await addRun(), 'low', { says: 'The letter has no greeting.' })
    const seen = await look()
    expect(seen.groups).toMatchObject([{ name: 'Shows a secret number', cases: 1, more: { worst: 'critical' } }])
    expect(seen.alone).toBe(1)
  })
  test('has no more of a group of tests alone', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const { groups } = await look({ signs: [...WENT_WRONG], tests: [{ id: 'a', title: 'The amount', why: 'x' }, { id: 'b', title: 'One amount', why: 'y' }] })
    expect(groups).toMatchObject([{ cases: 2, more: null }])
  })
})

describe('the groups that Studio knows', () => {
  test('are there again after their records were deleted, and the same mistake goes into the same one', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const runs = await saidNo(['The amount.', 'That amount.'])
    const [first] = (await look()).groups
    await t.store.inArea('finance', (tx) => deleteWrongCases(tx, runs))
    expect(await owner`select 1 from wrong_groups`).toHaveLength(0)
    await owner`delete from decisions`
    await owner`delete from run_events`
    await saidNo(['Again an amount.', 'And one more amount.'], { days: 0 })
    const known = [{ id: first!.id, name: first!.name, cause: first!.cause, kind: 'value' as const }]
    expect((await look({ known })).groups).toMatchObject([{ id: first!.id, cases: 2 }])
  })
  test('stay gone when they are a part of another one, and that is told', async () => {
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount.', 'That amount.'])
    const [group] = (await look()).groups
    // another number for the same name: a Runtime that was set up again
    const other = { id: '00000000-0000-4000-8000-000000000001', name: 'takes the whole amount', cause: 'instructions' as const, kind: 'value' as const }
    const told = await look({ known: [other] })
    expect(told.joined).toEqual([{ from: other.id, into: group!.id }])
    expect((await look({ known: [other, { ...other, name: 'Another name' }] })).groups.map(({ id }) => id)).toEqual([group!.id])
    expect(await owner`select id::text as id from wrong_groups`).toEqual([{ id: group!.id }] as never)
    // when the last case of the group is deleted, nothing of either is left
    const [run] = (await owner`select run_id from wrong_cases order by at limit 1`) as Array<{ run_id: string }>
    await t.store.inArea('finance', (tx) => deleteWrongCases(tx, [run!.run_id]))
    expect(await owner`select 1 from wrong_group_joins`).toHaveLength(1)
    await t.store.inArea('finance', async (tx) => deleteWrongCases(tx, ((await owner`select run_id from wrong_cases`) as Array<{ run_id: string }>).map((one) => one.run_id)))
    expect(await owner`select 1 from wrong_group_joins`).toHaveLength(0)
  })
  test('get their kind with the next case when a program of before has made them', async () => {
    answers = { amount: { name: 'Takes the whole amount' } }
    await saidNo(['The amount.', 'That amount.'])
    expect((await look()).groups[0]!.more!.kind).toBe('other')
    answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['An amount.'], { days: 0 })
    expect((await look()).groups[0]!.more!.kind).toBe('value')
    // what was said once stays
    answers = { amount: { name: 'Takes the whole amount', kind: 'tone' } }
    await saidNo(['One amount.'], { days: 0 })
    expect((await look()).groups[0]!.more!.kind).toBe('value')
  })
})

test('low scores that no look has taken are counted for each agent, and nothing is written for it', async () => {
  const count = () => t.store.inArea('finance', (tx) => countNewLowScores(tx, at(30)))
  answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
  const runs = await saidNo(['The amount.', 'That amount.', 'One amount.'])
  for (const run of runs) await addLow(run, 'high')
  await addLowCall(runs[0]!, 'high')
  await owner`delete from quality_scores where run_id = ${runs[2]!}`
  await addLow(runs[0]!, null, { agent: 'letters' })
  await addLow(await addRun({ days: 40 }), null, { days: 40 })
  expect(await count()).toEqual([{ package: 'refunds', agent: 'letters', low: 1 }, { package: 'refunds', agent: 'refunds', low: 3 }])
  expect(await owner`select 1 from wrong_cases`).toHaveLength(0)
  // the words of its judges are gone, so nobody can say what it is: it counts no more
  await look({ agent: 'refunds' })
  expect(await count()).toEqual([{ package: 'refunds', agent: 'letters', low: 1 }])
})

test('5,000 low scores in one night: a look at them ends, and the next one and the count are quick', async () => {
  answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
  const runs = await saidNo(Array.from({ length: 5_000 }, () => 'x'), { days: 1 })
  // nothing but the scores
  await owner`delete from decisions`
  await owner`delete from run_events`
  await addLow(runs, 'medium')
  const took = async <T>(work: () => Promise<T>): Promise<[T, number]> => {
    const began = performance.now()
    return [await work(), performance.now() - began]
  }
  // a database does this by itself within a minute after so many new rows
  await owner`analyze runs, cases, quality_runs`
  const [counted, countMs] = await took(() => t.store.inArea('finance', (tx) => countNewLowScores(tx, at(30))))
  expect(counted).toEqual([{ package: 'refunds', agent: 'refunds', low: 5_000 }])
  const [seen, lookMs] = await took(() => look({ agent: 'refunds', usd: '100' }))
  expect(seen).toMatchObject({ end: 'all', waiting: 0, groups: [{ cases: 5_000, more: { worst: 'medium', days: [{ day: '2026-12-27', cases: 5_000 }] } }] })
  const before = asked
  const [, nextMs] = await took(() => look({ agent: 'refunds' }))
  expect(asked).toBe(before)
  console.log(`5,000 low scores: counted in ${countMs.toFixed(0)} ms, the look ${(lookMs / 1_000).toFixed(1)} s, the next one ${nextMs.toFixed(0)} ms`)
  expect(countMs).toBeLessThan(1_000)
  expect(nextMs).toBeLessThan(2_000)
})
