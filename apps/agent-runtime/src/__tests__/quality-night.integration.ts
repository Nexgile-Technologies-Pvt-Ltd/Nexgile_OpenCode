/**
 * How long a night of the judges takes (EVA-3, #2188), with the real program as a process of its own: a day with 10,000 runs in 2,000 conversations and a call in each. Written by SQL are the rows of a
 * busy day, whose words nobody can read, and between them stand real conversations, which are the ones that come first in each lot and are judged.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addPerson } from './callers.ts'
import { HelpdeskWorld, helpdeskIn, Talker } from './helpdesk.ts'
import { killAll, startProcess } from './own-process.ts'
import { MovedClock, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(200_000)

const TALKS = 24
const [BUSY_TALKS, MESSAGES] = [2_000, 5]
/** What a night is asked to do here: every tenth answer, every fifth conversation, and as many calls as settings allow. */
const NIGHT = { answer: 1_000, talk: 400, call: 1_000 }
/** So long a model thinks here. A judge of today takes a few seconds, and the test says how many it may take. */
const JUDGE_MS = 500
const HOUR_MS = 3_600_000

const desk = new HelpdeskWorld()
const judges = new QualityWorld()
let t: TestInstallation
let base = ''
const judge = (ready: string, atMost: number) => ({ judges: [{ ready, version: 1 }], percent: 100, atMost })
/** The first digit of its place in the lot: up to here come those that can be read, and after it the others. */
const LAST = 'e'
const place = (id: string): string => Bun.MD5.hash(id, 'hex')
let first: Record<'answer' | 'talk' | 'call', number>

beforeAll(async () => {
  t = await createInstallation((text) => (base = desk.settingsOfProcess(text)))
  desk.script = ({ asked, answers }) => (asked.length === 1 && answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'We look into it.')
  judges.says = () => ({ level: 5, reason: 'So it is' })
  judges.before = () => Bun.sleep(JUDGE_MS)
  const program = await t.start({ clock: new MovedClock(-86_400_000), fetch: desk.fetch })
  const jonas = await addPerson(program, 'Jonas', { finance: ['employee'] })
  await helpdeskIn(program, { signedAt: new Date(Date.now() - 2 * 86_400_000) })
  for (let from = 0; from < TALKS; from += 8)
    await Promise.all(Array.from({ length: 8 }, async () => {
      const talker = new Talker(() => program, jonas)
      const id = await talker.begin('Is INV-1 paid?')
      await talker.answer(id)
      await talker.answer(await talker.send(id, 'Thank you.'))
    }))
  await until('all runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
  await until('what each did is written', async () => (await t.owner`select 1 from run_facts`).length === TALKS * 2)
  await program.stop()

  const runs = (await t.owner`select id from runs`) as Array<{ id: string }>
  const talks = (await t.owner`select id, turns from conversations`) as Array<{ id: string; turns: number }>
  const calls = (await t.owner`select run_id, number from run_events where type = 'action.asked'`) as Array<{ run_id: string; number: number }>
  const early = (ids: string[]) => ids.filter((id) => place(id) < LAST).length
  first = { answer: early(runs.map(({ id }) => id)), talk: early(talks.map(({ id, turns }) => `t/${id}/${turns}`)), call: early(calls.map(({ run_id, number }) => `${run_id}/${number}`)) }
  expect([runs.length, talks.length, calls.length]).toEqual([TALKS * 2, TALKS, TALKS])
  await busyDay()
}, 150_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await Promise.all([desk.stop(), judges.stop()])
})

/** Copies of one real conversation, all of them late in each lot. */
async function busyDay(): Promise<void> {
  await t.owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    const [talk] = await sql`select id, case_id from conversations order by id limit 1`
    const [run] = await sql`select e.run_id as id, e.number from run_events e join conversation_turns t on t.run_id = e.run_id where t.conversation_id = ${talk.id} and e.type = 'action.asked'`
    await sql`create temporary table busy_talks on commit drop as
      select id, row_number() over (order by id) as n from (select 'busy-' || i as id from generate_series(1, ${BUSY_TALKS * 12}::int) i) x where md5('t/' || id || '/' || ${MESSAGES}::int) >= ${LAST} limit ${BUSY_TALKS}`
    await sql`create temporary table busy_runs on commit drop as
      select id, 1 + (n - 1) / ${MESSAGES}::int as talk, 1 + (n - 1) % ${MESSAGES}::int as number from (
        select id, row_number() over (order by id) as n from (select 'busy-run-' || i as id from generate_series(1, ${BUSY_TALKS * MESSAGES * 80}::int) i) x
        where md5(id) >= ${LAST} and md5(id || '/' || ${run.number}::int) >= ${LAST} limit ${BUSY_TALKS * MESSAGES}) y`
    const copy = async (table: string, from: string, where: string, change: string): Promise<void> => {
      const names = (await sql`select attname as name from pg_attribute where attrelid = ${table}::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`) as Array<{ name: string }>
      const columns = names.map(({ name }) => `"${name}"`).join(', ')
      await sql.unsafe(`insert into ${table} (${columns}) select ${names.map(({ name }) => `made."${name}"`).join(', ')} from ${from} cross join lateral (select x from ${table} x where ${where}) s(t) cross join lateral jsonb_populate_record(s.t, ${change}) made`)
    }
    const talks = 'busy_talks b'
    const runs = 'busy_runs b join busy_talks k on k.n = b.talk'
    await copy('cases', talks, `id = '${talk.case_id}'`, `jsonb_build_object('id', 'case-' || b.id, 'key', b.id, 'run_id', b.id)`)
    await copy('conversations', talks, `id = '${talk.id}'`, `jsonb_build_object('id', b.id, 'case_id', 'case-' || b.id, 'turns', ${MESSAGES}, 'begin_key', b.id)`)
    await copy('runs', runs, `id = '${run.id}'`, `jsonb_build_object('id', b.id, 'case_id', 'case-' || k.id)`)
    await copy('run_facts', runs, `run_id = '${run.id}'`, `jsonb_build_object('run_id', b.id, 'case_id', 'case-' || k.id)`)
    await copy('conversation_turns', runs, `run_id = '${run.id}'`, `jsonb_build_object('conversation_id', k.id, 'number', b.number, 'run_id', b.id, 'key', b.id)`)
    await copy('run_events', `(select * from busy_runs where number = 1) b`, `run_id = '${run.id}'`, `jsonb_build_object('run_id', b.id)`)
  })
  await t.owner`vacuum analyze`
}

test(`a day with ${BUSY_TALKS * MESSAGES} runs in ${BUSY_TALKS} conversations is judged in less than an hour, four at a time`, async () => {
  const help = { package: 'helpdesk', agent: 'refunds', money: '5.00', answers: judge('answers-question', first.answer), talks: judge('reached-the-goal', first.talk), calls: judge('gave-the-right-values', first.call) }
  const program = await startProcess(t, base.replace('features: [chat]', 'features: [chat, quality]')
    .replace('    connections:\n      ledgerly:', `    quality: { help: ${JSON.stringify(help)} }\n    connections:\n      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:'))
  const began = performance.now()
  await until('the lots are drawn', async () => (await t.owner`select 1 from quality_kind_days`).length >= 3, 60_000)
  const drawn = performance.now()
  const wanted = first.answer + first.talk + first.call
  const over = async () => (await t.owner`select kind, ended_at as at, state from quality_pieces where ended_at is not null union all select kind, ended_at, state from quality_runs where ended_at is not null`) as Array<{ kind: string; at: Date; state: string }>
  await until('all are judged', async () => (await over()).length === wanted, 90_000)
  const took = performance.now() - drawn
  const pieces = await over()
  expect(pieces.every(({ state }) => state === 'judged')).toBe(true)
  expect(Object.fromEntries(Map.groupBy(pieces, ({ kind }) => kind).entries().map(([kind, its]) => [kind, its.length]))).toEqual(first)
  expect((await t.owner`select kind, sum(there)::int as there from quality_kind_days group by kind order by kind`) as object[]).toEqual([
    { kind: 'answer', there: BUSY_TALKS * MESSAGES + TALKS * 2 }, { kind: 'call', there: BUSY_TALKS + TALKS }, { kind: 'talk', there: BUSY_TALKS + TALKS },
  ])
  // what the Runtime itself needs for one of them, beside the model
  const own = (took * 4) / wanted - JUDGE_MS
  const all = NIGHT.answer + NIGHT.talk + NIGHT.call
  const lots = drawn - began
  const longest = ((HOUR_MS - lots) * 4) / all - own
  const night = lots + (all / 4) * (own + 4_000)
  console.log(`the three lots took ${lots.toFixed(0)} ms at most; ${wanted} pieces took ${took.toFixed(0)} ms, so ${own.toFixed(0)} ms each beside the model; ${all} pieces with a judge of 4 seconds take ${(night / 60_000).toFixed(1)} minutes, and it may take ${(longest / 1000).toFixed(1)} seconds`)
  expect(lots).toBeLessThan(30_000)
  expect(own).toBeLessThan(1_000)
  expect(night).toBeLessThan(HOUR_MS)
  expect(program.lines.filter(({ level }) => level === 'error')).toEqual([])
})
