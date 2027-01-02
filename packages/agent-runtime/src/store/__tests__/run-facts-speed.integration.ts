/**
 * OBS-1: the list of the runs and all numbers above it answer in under 800 milliseconds, whatever is asked, and to count costs a run under 5.
 * `FIND_RUNS=1000000` measures an area with a million runs in 90 days; to make them takes a minute. With `FIND_RECORD=10` each run also has ten rows in the
 * record, so 10 million rows (the epic OBS): that takes about ten minutes and 10 GB.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import {
  addRun, type AreaTx, factsOfRuns, findRunRows, findRuns, listRunChoices, listRuns, MORE_NUMBERS, type MoreNumber, moreNumbersOfRuns, moveRun, numbersOfRuns, RUN_SUMS, readRunRows, ROWS_BY, type RunFinder, type RunSum, sumRunUses, takeCase,
} from '../index.ts'
import { sqlOf } from '../internal.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const RUNS = Number(process.env.FIND_RUNS ?? 100_000)
/** The rows of the record that each run has. */
const RECORD = Number(process.env.FIND_RECORD ?? 0)
const TIMES = Number(process.env.FIND_TIMES ?? 8)
const DAY = 86_400_000
const PRICES = 'knowledge/rules/prices'
const from = new Date('2026-09-20T00:00:00Z')
const to = new Date(from.getTime() + 90 * DAY)

let t: TestStore
let owner: SQL
let releaseId: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    await sql`create temporary table made on commit drop as
      select 'old-' || i as id, ${from}::timestamptz + i * (interval '90 days' / ${RUNS}::int) as at, (array['refund', 'letters', 'credit'])[1 + i % 3] as workflow,
        case when i % 53 = 0 then 'failed' when i % 211 = 0 then 'overdue' when i > ${RUNS}::int - 200 then 'waiting' else 'done' end as state, 200 + (i * 7919::bigint) % 20000 as ms, i
      from generate_series(1, ${RUNS}::int) i`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select 'finance', id, 'refunds', workflow, 'INV-' || i, id, at, at from made`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at)
      select 'finance', id, case when i % 3 = 1 then 'talk-' || i / 9 else id end, ${releaseId}, 'refunds', case when i % 3 = 1 then 'chat:clerk' else workflow end, state, 'event', 'trigger-1', '{}', at, at, case when state <> 'waiting' then at + ms * interval '1 millisecond' end from made`
    await sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, worked_ms, uses, first_word_ms, tokens_in, tokens_out, tokens_cached, person_ms, tool_calls, saved_usd)
      select 'finance', id, case when i % 3 = 1 then 'talk-' || i / 9 else id end, at, 'refunds', case when i % 3 = 1 then 'chat:clerk' else workflow end, ${releaseId}, state, 'event', 'trigger-1', case when state = 'failed' then (array['unavailable', 'invalid_output'])[1 + i % 2] end, (i % 90)::numeric / 1000, ms,
        array['agent:reader', 'model:claude/large'] || case when i % 4 = 0 then array['tool:list-invoices', 'tool:book-refund'] else array['tool:list-invoices'] end,
        case when i % 3 > 0 then 300 + (i * 104729::bigint) % 9000 end, 1000 + i % 7000, i % 900, i % 1000, case when i % 5 = 0 then (i * 7919::bigint) % 90000000 else 0 end, 1 + (i % 4 = 0)::int, (i % 1000)::numeric / 400000 from made`
    await sql`insert into run_uses (area_id, run_id, kind, name, times, errors, took_ms, cost_usd)
      select 'finance', id, kind, name, 1, case when state = 'failed' then 1 else 0 end, ms / 3, case when kind = 'model' then (i % 90)::numeric / 1000 else 0 end
      from made cross join (values ('model', 'claude/large'), ('read', 'list-invoices'), ('action', 'book-refund')) used (kind, name) where kind <> 'action' or i % 4 = 0`
  })
  // a third of them are answers in conversations of three. Half were started for one of 2,000 people, and one of 50 was judged
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into starts (area_id, run_id, trigger_id, for_person, asked_at) select 'finance', run_id, 'form', 'person-' || substring(run_id from 5)::int % 2000, at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 2 = 0`
    await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at)
      select 'finance', run_id, 'reader', 'refunds', at::date, '1.0.0', 'sample', 'x', 'judged', 1 + substring(run_id from 5)::int % 5, at, at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 50 = 0`
  })
  // every third run has a text in which something was found, and every tenth the yes of a person
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, details_size, previous_digest, digest)
      select 'finance', r.id, 1000 + n, 'noted-' || n, r.created_at + interval '1 second', type, 1, 'system', repeat('a', 64), '{}', 2, repeat('b', 64), repeat('b', 64)
      from (select id, created_at, substring(id from 5)::int as i from runs where area_id = 'finance') r
      cross join (values (1, 'content.checked', 3), (2, 'content.checked', 3), (3, 'approval.said', 10)) of (n, type, each) where r.i % each = 0`
  })
  // SEE-2: the conversations with what is known of their messages, and words, marks and files on some of the runs
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select distinct on (case_id) 'finance', case_id, 'refunds', 'chat:clerk', case_id, run_id, at, at from run_facts where workflow = 'chat:clerk' and case_id like 'talk-%' order by case_id, at`
    await sql`insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title_by, state, created_at, last_at, keep_ms, until)
      select 'finance', 'c' || id, 'person-1', 'refunds', 'clerk', id, run_id, ${releaseId}, created_at, 'program', 'open', created_at, created_at, 1000, 'infinity' from cases where area_id = 'finance' and id like 'talk-%'`
    await sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, channel, language)
      select 'finance', 'c' || case_id, i, run_id, run_id, 'x', ''::bytea, at, (array[null, 'slack', 'teams'])[1 + i / 3 % 3], (array['de', 'en'])[1 + i / 3 % 2] from (select *, substring(run_id from 5)::int as i from run_facts where workflow = 'chat:clerk') f`
    await sql`insert into run_tags (area_id, run_id, tag, person_id, at) select 'finance', run_id, 'late', 'person-1', at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 40 = 0`
    await sql`insert into run_marks (area_id, run_id, person_id, is_good, at) select 'finance', run_id, 'person-1', substring(run_id from 5)::int % 60 = 0, at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 30 = 0`
    await sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) select 'finance', 'file-' || gen_random_uuid(), run_id, case_id, 'ready', 'letter.txt', 'text/plain', 3, 'person', 'person-1', at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 10 = 0`
    await sql`update run_facts set cost_centre = '4711', tokens_thinking = tokens_out / 2 where area_id = 'finance' and substring(run_id from 5)::int % 4 = 0`
  })
  // each run has read two of 5,000 documents, and one of four the price list too, which has a new version each day
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into documents_read (area_id, document, version, run_id, at)
      select 'finance', encode(sha256(convert_to(page, 'UTF8')), 'hex'), version, run_id, at from (select run_id, at, substring(run_id from 5)::bigint as i from run_facts where area_id = 'finance') f
        cross join lateral (values ('knowledge/rules/' || i * 7919 % 5000, '1'), ('knowledge/rules/' || i * 104729 % 4999, '2'), (case when i % 4 = 0 then ${PRICES}::text end, extract(day from at - ${from}::timestamptz)::text)) d (page, version)
      where page is not null on conflict do nothing`
  })
  if (RECORD > 0) await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, details_size, previous_digest, digest)
      select 'finance', r.id, n, 'row-' || n, r.created_at + n * interval '1 second', (array['run.started', 'model.answered', 'tool.answered', 'step.done'])[1 + n % 4], 1, 'workflow', r.workflow, repeat('a', 64),
        '{"step": "read", "costUsd": "0.004", "ms": 1200}', 48, case when n > 1 then repeat('b', 64) end, repeat('b', 64)
      from runs r cross join generate_series(1, ${RECORD}::int) n where r.area_id = 'finance'`
  })
  await owner`vacuum analyze`
}, 1_800_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
async function timesOf(work: () => Promise<unknown>, times: number): Promise<{ half: number; p95: number; most: number }> {
  const all: number[] = []
  for (let time = 0; time < times; time++) {
    const began = performance.now()
    await work()
    all.push(performance.now() - began)
  }
  all.sort((a, b) => a - b)
  return { half: all[Math.floor(times / 2)]!, p95: all[Math.ceil(times * 0.95) - 1]!, most: all.at(-1)! }
}

const days = Array.from({ length: 91 }, (_, n) => new Date(from.getTime() + n * DAY))
const FILTERS: Array<[string, RunFinder]> = [
  ['nothing', {}],
  ['the time', { longerThanMs: 10_000 }],
  ['a tool', { tool: 'book-refund' }],
  ['a workflow, a state and the cost', { package: 'refunds', workflow: 'credit', states: ['failed'], dearerThanUsd: '0.05' }],
  ['a model, an agent and the error', { model: 'claude/large', agent: 'reader', error: 'invalid_output' }],
  ['a case', { text: 'INV-4' }],
  ['what none has', { tool: 'nothing' }],
  ['a text in which something was found', { events: ['content.checked'] }],
  ['a yes of a person', { events: ['approval.said'] }],
  ['a stop, which none has', { events: ['run.stopped', 'stop.set'] }],
  // SEE-2
  ['a letter with which all cases begin', { text: 'I' }], ['one case', { text: 'INV-4122' }], ['tokens', { asks: [{ by: 'tokens', more: 7_000 }] }], ['thinking', { asks: [{ by: 'thinking', more: 400 }] }], ['the first word', { asks: [{ by: 'firstWordMs', more: 9_000 }] }],
  ['a score', { asks: [{ by: 'score', to: 2 }] }], ['a mark', { asks: [{ by: 'mark', any: ['bad'] }] }], ['not a mark', { asks: [{ by: 'mark', any: ['bad'], not: true }] }], ['a chat program', { asks: [{ by: 'channel', any: ['slack'] }] }],
  ['no chat program', { asks: [{ by: 'channel', any: [null] }] }], ['a language', { asks: [{ by: 'language', any: ['de'] }] }], ['a tag', { tag: 'late' }], ['not a tag', { asks: [{ by: 'tag', any: ['late'], not: true }] }], ['a file', { asks: [{ by: 'has', any: ['file'] }] }],
  ['no file', { asks: [{ by: 'has', any: ['file'], not: true }] }], ['a wait for a person', { has: 'wait' }], ['a conversation', { asks: [{ by: 'conversation', any: ['ctalk-5'] }] }], ['some person', { has: 'person' }], ['one person', { who: { kind: 'person', id: 'person-4' } }],
  ['not one person', { asks: [{ by: 'who', any: [{ kind: 'person', id: 'person-4' }], not: true }] }], ['a cost centre', { costCentre: '4711' }],
  ['tokens, two agents and two states', { asks: [{ by: 'tokens', more: 4_000 }, { by: 'agent', any: [{ package: 'refunds', id: 'reader' }, { id: 'x' }] }, { by: 'state', any: ['failed', 'overdue'] }] }],
  ['two chat programs, the first word and not a tag', { asks: [{ by: 'channel', any: ['slack', 'teams'] }, { by: 'firstWordMs', more: 2_000 }, { by: 'tag', any: ['late'], not: true }] }],
  // what was read: all three days on which something in the price list was wrong, with the later answers of each conversation
  ['one version of a document', { asks: [{ by: 'document', any: [PRICES], versions: ['40'] }] }], ['a document', { asks: [{ by: 'document', any: [PRICES] }] }], ['not a document', { asks: [{ by: 'document', any: [PRICES], not: true }] }],
  ['three versions of a document, and what rests on them', { asks: [{ by: 'document', any: [PRICES], versions: ['40', '41', '42'], orTouched: true }] }], ['every version of a document, and what rests on them', { asks: [{ by: 'document', any: [PRICES], orTouched: true }] }], ['a document that nobody has read', { asks: [{ by: 'document', any: ['x'], orTouched: true }] }],
  ['something found, a language and a score', { events: ['content.checked'], asks: [{ by: 'language', any: ['de'] }, { by: 'score', from: 3 }] }],
]

test.each(FILTERS)(`the first answer with a filter for %s, over ${RUNS} runs of 90 days`, async (name, filter) => {
  // as the page asks: the list and the charts at once
  const { half, p95, most } = await timesOf(async () => {
    const [list, numbers] = await Promise.all([
      inArea(async (tx) => {
        const ids = await findRuns(tx, { ...filter, from, to, limit: 50 })
        return [await listRuns(tx, { ids }), await factsOfRuns(tx, ids)] as const
      }),
      inArea((tx) => numbersOfRuns(tx, filter, days)),
    ])
    expect(list[0].length).toBe(Math.min(50, numbers.total.runs))
    expect(list[1].size).toBe(list[0].length)
    expect(numbers.all).toBe(RUNS - 1)
  }, TIMES)
  console.log(`[speed] ${RUNS} runs${RECORD > 0 ? ` with ${RUNS * RECORD} rows of the record` : ''}, a filter for ${name}: ${half.toFixed(0)} ms in the middle, 95 of 100 under ${p95.toFixed(0)} ms, ${most.toFixed(0)} ms at most`)
  expect(most).toBeLessThan(800)
}, 60_000)

// SEE-2: a page of a table, with everything that its rows can show
test.each(ROWS_BY.flatMap((by) => (['at', 'tokens', 'cost', 'worked', 'first_word', 'score'] as const).map((sort) => [by, sort] as const)))(`a page of rows by %s, in the order of %s, over ${RUNS} runs`, async (by, sort) => {
  const { half, p95, most } = await timesOf(() => inArea(async (tx) => {
    const rows = await findRunRows(tx, { by, sort, finder: { from, to }, until: to, limit: 51 })
    expect(await readRunRows(tx, { by, finder: { from, to }, until: to, keys: rows.map(({ key }) => key) })).toHaveLength(51)
  }), TIMES)
  console.log(`[speed] ${RUNS} runs, rows by ${by} in the order of ${sort}: ${half.toFixed(0)} ms in the middle, 95 of 100 under ${p95.toFixed(0)} ms, ${most.toFixed(0)} ms at most`)
  expect(most).toBeLessThan(RUNS > 100_000 ? 2_000 : 800)
}, 60_000)

// PostgreSQL would take one plan for whatever is asked from the sixth time on. Over a million runs that one takes 1.5 seconds in place of 0.4
test('each question gets a plan of its own, also when a connection has heard it many times', async () => {
  const one = await createTestStore({ connections: 1 })
  try {
    for (let time = 0; time < 8; time++) await one.store.inArea('finance', (tx) => numbersOfRuns(tx, { tool: 'book-refund' }, days))
    const [known] = await one.store.inArea('finance', (tx) => sqlOf(tx)<{ own: number; same: number }>`
      select sum(custom_plans)::int as own, sum(generic_plans)::int as same from pg_prepared_statements where statement like '%width_bucket(f.at%' and statement not like '%pg_prepared%'`)
    expect(known).toEqual({ own: 8, same: 0 })
    expect(await one.store.inArea('finance', async (tx) => (await numbersOfRuns(tx, {}, days), sqlOf(tx)<{ mode: string }>`select current_setting('plan_cache_mode') as mode`))).toEqual([{ mode: 'auto' }])
  } finally {
    await one.drop()
  }
}, 60_000)

// SEE-3: what a card needs is counted with the first numbers, or beside them. The six that everybody sees first may make them 300 milliseconds later
const CARDS: Array<[string, readonly RunSum[], readonly MoreNumber[]]> = [
  ['nothing more', [], []], ['the usual cards', ['tokens'], ['firstWord']], ...RUN_SUMS.map((one): [string, RunSum[], []] => [one, [one], []]), ...MORE_NUMBERS.map((one): [string, [], MoreNumber[]] => [one, [], [one]]), ['all twelve', RUN_SUMS, MORE_NUMBERS],
]
let without = 0
test.each(CARDS)(`the numbers of the cards over ${RUNS} runs: %s`, async (name, sums, more) => {
  const { half, most } = await timesOf(async () => {
    const [numbers, others] = await Promise.all([inArea((tx) => numbersOfRuns(tx, {}, days, sums)), more.length === 0 ? null : inArea((tx) => moreNumbersOfRuns(tx, {}, days, more))])
    expect(numbers.parts).toHaveLength(others?.parts.length ?? 90)
  }, TIMES)
  if (name === 'nothing more') without = half
  console.log(`[speed] ${RUNS} runs, ${name}: ${half.toFixed(0)} ms in the middle, ${most.toFixed(0)} ms at most, ${(half - without).toFixed(0)} ms more than without`)
  if (name === 'the usual cards') expect(half - without).toBeLessThan(300)
  expect(half).toBeLessThan(name === 'all twelve' ? 3_000 : 1_200)
}, 60_000)

test('the numbers of tools and models, and the choices of the filter', async () => {
  const uses = await timesOf(async () => expect(await inArea((tx) => sumRunUses(tx, { from, to }))).toHaveLength(3), TIMES)
  const choices = await timesOf(async () => expect((await inArea((tx) => listRunChoices(tx, { from, to }))).workflows).toHaveLength(3), TIMES)
  console.log(`[speed] ${RUNS} runs, tools and models: ${uses.half.toFixed(0)} ms in the middle, ${uses.most.toFixed(0)} ms at most; choices: ${choices.half.toFixed(0)} and ${choices.most.toFixed(0)} ms`)
  // they come after the list, each in a place of its own
  expect(Math.max(uses.half, choices.half)).toBeLessThan(2_000)
}, 60_000)

test('to count costs the end of a run under 5 milliseconds', async () => {
  const ends = async (name: string): Promise<number> => {
    const ids = Array.from({ length: 200 }, (_, n) => `${name}-${n}`)
    const at = new Date('2026-12-20T10:00:00Z')
    await inArea(async (tx) => {
      for (const id of ids) {
        const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: id, caseId: id, runId: id, until: at, at })
        await addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'event', id: 'trigger-1' }, input: { inline: {} }, at })
      }
    })
    const all: number[] = []
    for (const id of ids) {
      const began = performance.now()
      await inArea((tx) => moveRun(tx, id, { from: ['running'], to: 'done', output: { inline: {} }, at }))
      all.push(performance.now() - began)
    }
    return all.sort((a, b) => a - b)[100]!
  }
  await ends('warm')
  const counted = await ends('counted')
  await owner`alter table runs disable trigger runs_facts`
  const plain = await ends('plain')
  await owner`alter table runs enable trigger runs_facts`
  console.log(`[speed] the end of a run: ${counted.toFixed(2)} ms, and ${plain.toFixed(2)} ms without its facts`)
  expect(counted - plain).toBeLessThan(5)
}, 60_000)
