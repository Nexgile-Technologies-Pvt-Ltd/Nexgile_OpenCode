/**
 * Many real cases that become tests in one go (EVA-6, #2191): the set, the runs that were drawn for it, and what became of each of them. What stands in
 * a test is in `case_tests`, encrypted with the key of its case. Each change names the revision that its person has seen, and answers false when that is
 * not the newest one.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { SetPlan } from '../case-tests/plans.ts'
import type { JsonObject } from '../contracts/index.ts'
import type { CaseTestState, SeenCaseTest } from './case-tests.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { mayBeSeen, type RunFinder, thatFit, withOwnPlan } from './run-facts.ts'

const listOf = (all: readonly string[]): string => JSON.stringify(all)

// --- Which runs ------------------------------------------------------------------------------------------------------------------------------

/**
 * Why no test can be made of a run that somebody found. `at_work`: it goes on. `deleted`: its record or its data is gone. `test`: nobody did real work in it. `outside`: an agent of another kit
 * worked there. `conversation`, `asked`, `canceled`: as in `NO_TEST_OF`. `held`: a person keeps its case for a legal case. `has_test`: there is one already. `other_package`: a set is of one package.
 * `others_data`: the caller may not read what stands in it. `no_release`: its package cannot be read any more. `classed`: the case has a class whose texts stay in it.
 */
export const SET_LEFT_OUT = ['at_work', 'deleted', 'test', 'outside', 'conversation', 'asked', 'canceled', 'held', 'has_test', 'other_package', 'classed', 'others_data', 'no_release'] as const
export type SetLeftOut = (typeof SET_LEFT_OUT)[number]
export type LeftOutOfSet = Partial<Record<SetLeftOut, number>>

export interface RunsForSet {
  finder: RunFinder
  runs?: readonly string[] | undefined
  /** Null: the one of which most runs can be tests. */
  package: string | null
}
export interface FoundCandidate {
  id: string
  workflow: string
  releaseDigest: string
  /** The step with which it ended. Null: it did not come to one. */
  endStep: string | null
  state: string
  /** `agent:…` and `tool:…`. */
  uses: string[]
  isMarked: boolean
  isCorrected: boolean
}
export interface FoundForSet {
  found: number
  leftOut: LeftOutOfSet
  /** Of so many runs of each package a test can be made, the most first. */
  packages: Array<{ package: string; able: number }>
  package: string | null
  /** Of this package, in the order of the lot. */
  candidates: FoundCandidate[]
}

/** Out of more than so many, a lot draws them first. */
const MOST_CANDIDATES = 20_000

export async function findForSet(tx: AreaTx, { finder, runs, package: asked }: RunsForSet): Promise<FoundForSet> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const [row] = await withOwnPlan(tx, finder, () => sql<{ counts: string | null; packages: string | null; name: string | null; candidates: string | null }>`
    with looked as materialized (
      select r.id, r.package, case
          when r.is_test or c.is_try then 'test'
          when r.ended_at is null then 'at_work'
          when r.record_deleted_by is not null or r.values_deleted_at is not null or c.data_key_destroyed_at is not null then 'deleted'
          when r.door_agent is not null then 'outside'
          when r.workflow ^@ 'chat:' then 'conversation'
          when r.workflow ^@ 'ask:' then 'asked'
          when r.state = 'canceled' then 'canceled'
          when case_is_held(r.area_id, r.case_id) then 'held'
          when exists (select 1 from case_tests t where t.area_id = r.area_id and t.run_id = r.id) then 'has_test'
          else 'able' end as why
      from run_facts f join runs r on r.area_id = f.area_id and r.id = f.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
      where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${runs === undefined ? part`` : part`and f.run_id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb)))`}
    ), of_package as (select package, count(*)::int as able from looked where why = 'able' group by package),
    chosen as (select coalesce(${asked}::text, (select package from of_package order by able desc, package limit 1)) as name),
    drawn as materialized (select id from looked where why = 'able' and package = (select name from chosen) order by md5(id), id limit ${MOST_CANDIDATES})
    select (select jsonb_object_agg(why, count) from (select why, count(*) from looked group by why) n)::text as counts,
      (select jsonb_agg(jsonb_build_object('package', package, 'able', able) order by able desc, package) from of_package)::text as packages, (select name from chosen) as name,
      (select jsonb_agg(jsonb_build_object('id', r.id, 'workflow', r.workflow, 'releaseDigest', l.digest, 'state', r.state, 'uses', array(select u from unnest(f.uses) u where not u ^@ 'model:'),
          'endStep', (select s.step from run_steps s where s.area_id = r.area_id and s.run_id = r.id and s.kind = 'end' and s.state = 'done' order by s.ended_at desc limit 1),
          'isMarked', exists (select 1 from run_marks m where m.area_id = r.area_id and m.run_id = r.id),
          'isCorrected', exists (select 1 from approvals a join decisions d on d.area_id = a.area_id and d.approval_id = a.id where a.area_id = r.area_id and a.run_id = r.id and d.wanted is not null)
            or exists (select 1 from action_attempts x where x.area_id = r.area_id and x.run_id = r.id and x.undoes is not null and x.state = 'done')) order by md5(r.id), r.id)
        from drawn d join runs r on r.area_id = ${tx.area} and r.id = d.id join run_facts f on f.area_id = r.area_id and f.run_id = r.id join releases l on l.area_id = r.area_id and l.id = r.release_id)::text as candidates`)
  const { able = 0, ...others } = JSON.parse(row!.counts ?? '{}') as Partial<Record<SetLeftOut | 'able', number>>
  const packages = JSON.parse(row!.packages ?? '[]') as FoundForSet['packages']
  const own = packages.find((one) => one.package === row!.name)?.able ?? 0
  return {
    found: able + Object.values(others).reduce((sum, count) => sum + count, 0), leftOut: { ...others, ...(able > own && { other_package: able - own }) }, packages,
    package: row!.name, candidates: JSON.parse(row!.candidates ?? '[]') as FoundCandidate[],
  }
}

// --- A set -----------------------------------------------------------------------------------------------------------------------------------

/** `making`: a program reads its runs. The others are those of its tests. */
export const CASE_SET_STATES = ['making', 'draft', 'asked', 'agreed', 'sent'] as const
export type CaseSetState = (typeof CASE_SET_STATES)[number]
/** `waits`: nobody has read it yet. `made`: there is a test. `double`: the same as another one, with other names. `cannot`: no test can be made of it. `left_out`: a person has taken it out, or its data is deleted. */
export const SET_RUN_STATES = ['waits', 'made', 'double', 'cannot', 'left_out'] as const
export type SetRunState = (typeof SET_RUN_STATES)[number]
/** What a person has said about how a case ended. `open`: nothing, so somebody has to look at it. */
export const SET_RUN_SAYS = ['confirmed', 'corrected', 'wrong', 'taken_back', 'open'] as const
export type SetRunSays = (typeof SET_RUN_SAYS)[number]

/** So many different values of a kind became made-up ones, in so many places, and one or two of those that stand there now. */
export interface ReplacedInSet {
  kind: string
  values: number
  places: number
  made: string[]
}
export interface CaseSetRow {
  id: string
  name: string
  package: string
  madeBy: string
  madeAt: Date
  chosen: JsonObject
  plan: SetPlan
  found: number
  able: number
  leftOut: LeftOutOfSet
  /** So many were drawn. */
  runs: number
  state: CaseSetState
  revision: number
  changedAt: Date
  /** While it is made: so many runs are read. */
  read: number
  /** Why nobody works on it now, or why Studio did not take it. */
  problem: string | null
  nextAt: Date | null
  tries: number
  moved: number | null
  replaced: ReplacedInSet[]
  /** What the package has. Null: it is not made yet. */
  covered: JsonObject | null
  askedBy: string | null
  askedAt: Date | null
  returnedBy: string | null
  returnedAt: Date | null
  /** The test in which it stands why it came back. */
  whyIn: string | null
  agreedBy: string | null
  agreedAt: Date | null
  triedAt: Date | null
  sentAt: Date | null
  /** How many of its runs stand how. */
  counts: Record<SetRunState, number>
  /** Of those that are tests: what a person has said. */
  says: Record<SetRunSays, number>
  /** Of those that cannot be one or were taken out: why. */
  reasons: Record<string, number>
  /** So many of its tests Studio has already. */
  there: number
}
type RawSet = Omit<CaseSetRow, 'chosen' | 'leftOut' | 'replaced' | 'covered' | 'counts' | 'says' | 'reasons'> & Record<'chosen' | 'left_out' | 'replaced' | 'counts', string> & Record<'covered' | 'says' | 'reasons', string | null>
const COLUMNS = (tx: AreaTx) => partOf(tx)`
  s.id::text as id, s.name, s.package, s.made_by as "madeBy", s.made_at as "madeAt", s.chosen::text as chosen, s.plan, s.found, s.able, s.left_out::text as left_out, s.runs, s.state, s.revision, s.changed_at as "changedAt",
  s.read, s.problem, s.next_at as "nextAt", s.tries, s.moved, s.replaced::text as replaced, s.covered::text as covered, s.asked_by as "askedBy", s.asked_at as "askedAt", s.returned_by as "returnedBy", s.returned_at as "returnedAt", s.why_in::text as "whyIn",
  s.agreed_by as "agreedBy", s.agreed_at as "agreedAt", s.tried_at as "triedAt", s.sent_at as "sentAt",
  (select coalesce(jsonb_object_agg(state, n), '{}') from (select state, count(*) as n from case_set_runs r where r.area_id = s.area_id and r.set_id = s.id group by state) c)::text as counts,
  (select jsonb_object_agg(says, n) from (select says, count(*) as n from case_set_runs r where r.area_id = s.area_id and r.set_id = s.id and r.state = 'made' and says is not null group by says) c)::text as says,
  (select jsonb_object_agg(reason, n) from (select reason, count(*) as n from case_set_runs r where r.area_id = s.area_id and r.set_id = s.id and reason is not null group by reason) c)::text as reasons,
  case when s.state = 'agreed' then (select count(*)::int from case_set_runs r join case_tests t on t.area_id = r.area_id and t.id = r.test_id where r.area_id = s.area_id and r.set_id = s.id and t.state = 'sent') else 0 end as there`
const toSet = ({ chosen, left_out: leftOut, replaced, covered, counts, says, reasons, ...row }: RawSet): CaseSetRow => ({
  ...row, chosen: JSON.parse(chosen) as JsonObject, leftOut: JSON.parse(leftOut) as LeftOutOfSet, replaced: JSON.parse(replaced) as ReplacedInSet[], covered: covered === null ? null : (JSON.parse(covered) as JsonObject),
  counts: { waits: 0, made: 0, double: 0, cannot: 0, left_out: 0, ...(JSON.parse(counts) as Partial<CaseSetRow['counts']>) },
  says: { confirmed: 0, corrected: 0, wrong: 0, taken_back: 0, open: 0, ...(JSON.parse(says ?? '{}') as Partial<CaseSetRow['says']>) }, reasons: JSON.parse(reasons ?? '{}') as CaseSetRow['reasons'],
})
const isSet = (tx: AreaTx, id: string) => partOf(tx)`area_id = ${tx.area} and id = ${id}::text::uuid`
const ofSet = (tx: AreaTx, id: string) => partOf(tx)`area_id = ${tx.area} and set_id = ${id}::text::uuid`

export interface NewCaseSet extends Pick<CaseSetRow, 'id' | 'name' | 'package' | 'madeBy' | 'madeAt' | 'chosen' | 'plan' | 'found' | 'able' | 'leftOut'> {
  /** In the order in which they were drawn. */
  runs: readonly string[]
}
/** Begins a set, once: with the same number again nothing happens, and the answer is false. */
export async function addCaseSet(tx: AreaTx, { id, name, package: of, madeBy, madeAt, chosen, plan, found, able, leftOut, runs }: NewCaseSet): Promise<boolean> {
  const sql = sqlOf(tx)
  const added = await sql`
    insert into case_sets (area_id, id, name, package, made_by, made_at, changed_at, chosen, plan, found, able, left_out, runs)
    values (${tx.area}, ${id}::text::uuid, ${name}, ${of}, ${madeBy}, ${madeAt}, ${madeAt}, ${JSON.stringify(chosen)}::text::jsonb, ${plan}, ${found}, ${able}, ${JSON.stringify(leftOut)}::text::jsonb, ${runs.length})
    on conflict (area_id, id) do nothing returning 1`
  if (added.length === 0) return false
  await sql`insert into case_set_runs (area_id, set_id, run_id, place) select ${tx.area}, ${id}::text::uuid, n.id, n.place::int from jsonb_array_elements_text(${listOf(runs)}::text::jsonb) with ordinality n (id, place)`
  return true
}

export async function getCaseSet(tx: AreaTx, id: string): Promise<CaseSetRow | null> {
  const row = one(await sqlOf(tx)<RawSet>`select ${COLUMNS(tx)} from case_sets s where s.area_id = ${tx.area} and s.id = ${id}::text::uuid`)
  return row && toSet(row)
}
export interface CaseSetsAsked {
  /** Part of the name. */
  search?: string | undefined
  states?: readonly CaseSetState[] | undefined
  /** Those that were made out of this round of judging. */
  round?: string | undefined
  before?: { madeAt: Date; id: string } | undefined
  limit?: number
}
/** The newest first. */
export async function listCaseSets(tx: AreaTx, { search, states, round, before, limit }: CaseSetsAsked = {}): Promise<CaseSetRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawSet>`
    select ${COLUMNS(tx)} from case_sets s where s.area_id = ${tx.area} ${search === undefined ? part`` : part`and s.name ~ ${lookedForIn(search)}`}
      ${states === undefined ? part`` : part`and s.state = any(array(select jsonb_array_elements_text(${listOf(states)}::text::jsonb)))`} ${round === undefined ? part`` : part`and s.chosen->'round'->>'id' = ${round}`}
      ${before === undefined ? part`` : part`and (s.made_at, s.id) < (${before.madeAt}, ${before.id}::text::uuid)`}
    order by s.made_at desc, s.id desc limit ${pageSize(limit)}`).map(toSet)
}

export interface CaseSetRunRow {
  run: string
  place: number
  state: SetRunState
  reason: string | null
  test: string | null
  /** The run whose double this is. Of a test: the run in which the same came in and that ended in another way. */
  sameAs: string | null
  says: SetRunSays | null
  workflow: string | null
  version: string | null
  result: string | null
  touched: string[]
  notes: string[]
  /** A rule of the area wants that a person looks at it. */
  asks: boolean
  /** How the test itself stands. While a set is given out, one after the other becomes `agreed` and then `sent`. */
  testState: CaseTestState | null
}
/** What became of the runs of a set, in the order in which they were drawn. */
export async function listCaseSetRuns(tx: AreaTx, id: string, { states, says, tests, after = 0, limit }: { states?: readonly SetRunState[] | undefined; says?: readonly SetRunSays[] | undefined; tests?: readonly string[] | undefined; after?: number | undefined; limit?: number } = {}): Promise<CaseSetRunRow[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<CaseSetRunRow>`
    select run_id as run, place, state, reason, test_id::text as test, same_as as "sameAs", says, workflow, version, result, touched, notes, asks,
      (select t.state from case_tests t where t.area_id = case_set_runs.area_id and t.id = case_set_runs.test_id) as "testState" from case_set_runs where ${ofSet(tx, id)} and place > ${after}
      ${states === undefined ? part`` : part`and state = any(array(select jsonb_array_elements_text(${listOf(states)}::text::jsonb)))`} ${says === undefined ? part`` : part`and says = any(array(select jsonb_array_elements_text(${listOf(says)}::text::jsonb)))`}
      ${tests === undefined ? part`` : part`and test_id::text = any(array(select jsonb_array_elements_text(${listOf(tests)}::text::jsonb)))`}
    order by place limit ${pageSize(limit, MOST_IN_SET + 1, MOST_IN_SET + 1)}`).map((row) => ({ ...row, touched: [...row.touched], notes: [...row.notes] }))
}
/** So many runs one set has at most. */
export const MOST_IN_SET = 500

/** Gives a set another name, as long as nobody was asked to look at it. `changed`: it is not called `was` any more, or somebody was asked. */
export async function renameCaseSet(tx: AreaTx, id: string, { name, was }: { name: string; was: string }): Promise<'done' | 'changed' | 'gone'> {
  const sql = sqlOf(tx)
  if ((await sql`update case_sets set name = ${name} where ${isSet(tx, id)} and name = ${was} and state in ('making', 'draft') returning 1`).length > 0) return 'done'
  return (await sql`select 1 from case_sets where ${isSet(tx, id)}`).length > 0 ? 'changed' : 'gone'
}

// --- For the program that makes it ----------------------------------------------------------------------------------------------------------------

/** What a program has in its hands, for itself alone until `until`. */
export interface TakenCaseSet {
  id: string
  state: 'making' | 'agreed'
  package: string
  madeBy: string
  revision: number
  tries: number
}
/** The next set on which something is to be done here: it is to be made, or its two people have agreed and its tests are looked at once more. */
export async function takeCaseSet(tx: AreaTx, { program, at, until }: { program: string; at: Date; until: Date }): Promise<TakenCaseSet | null> {
  return one(await sqlOf(tx)<TakenCaseSet>`
    with next as (
      select id from case_sets s where area_id = ${tx.area} and (next_at is null or next_at <= ${at}) and (taken_until is null or taken_until <= ${at})
        and (state = 'making' or (state = 'agreed' and exists (select 1 from case_set_runs r join case_tests t on t.area_id = r.area_id and t.id = r.test_id where r.area_id = s.area_id and r.set_id = s.id and t.state = 'asked')))
      order by made_at, id limit 1 for update of s skip locked
    )
    update case_sets s set taken_by = ${program}, taken_until = ${until} from next where s.area_id = ${tx.area} and s.id = next.id
    returning s.id::text as id, s.state, s.package, s.made_by as "madeBy", s.revision, s.tries`)
}
const isMine = (tx: AreaTx, id: string, program: string) => partOf(tx)`${isSet(tx, id)} and taken_by = ${program} and state in ('making', 'agreed')`
/** This program goes on with it. `read`: so many runs are read. False: it is somebody else's now, or gone. */
export async function keepCaseSet(tx: AreaTx, id: string, { program, until, read }: { program: string; until: Date; read?: number }): Promise<boolean> {
  return (await sqlOf(tx)`update case_sets set taken_until = ${until}, read = least(runs, coalesce(${read ?? null}::int, read)) where ${isMine(tx, id, program)} returning 1`).length > 0
}
/** It waits, for a time or for a person. `isBroken`: something went wrong, and after a few times it is given up. */
export async function letCaseSetWait(tx: AreaTx, id: string, { program, problem, nextAt, isBroken }: { program: string; problem: string | null; nextAt: Date | null; isBroken: boolean }): Promise<void> {
  await sqlOf(tx)`update case_sets set taken_by = null, taken_until = null, read = case when state = 'making' then 0 else read end, problem = ${problem}, next_at = ${nextAt}, tries = tries + ${isBroken ? 1 : 0}::int where ${isMine(tx, id, program)}`
}

export interface MadeRunOfSet extends Omit<CaseSetRunRow, 'place' | 'testState'> {
  /** Of a test: what stands in it, encrypted with the key of its case. */
  body: Uint8Array | null
}
export interface MadeCaseSet {
  runs: readonly MadeRunOfSet[]
  moved: number | null
  replaced: readonly ReplacedInSet[]
  covered: JsonObject
}
/**
 * Writes down all that came of a set, at once: before this nothing of it is there, and after it all of it. A run whose data was deleted meanwhile, or of which somebody has made a test, is left out.
 * False: it is another program's now, or gone.
 */
export async function putMadeCaseSet(tx: AreaTx, id: string, { runs, moved, replaced, covered }: MadeCaseSet, { program, at, by }: { program: string; at: Date; by: string }): Promise<boolean> {
  const sql = sqlOf(tx)
  const tests = runs.filter(({ body }) => body !== null)
  // the runs before their tests, as whoever deletes the data of a case holds them
  const able = await sql<{ id: string; isHeld: boolean }>`
    select r.id, case_is_held(r.area_id, r.case_id) as "isHeld" from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.area_id = ${tx.area} and r.id = any(array(select jsonb_array_elements_text(${listOf(tests.map(({ run }) => run))}::text::jsonb))) and r.record_deleted_by is null and r.values_deleted_at is null and c.data_key_destroyed_at is null
    order by r.id for no key update of r`
  const mine = await sql`
    update case_sets set state = 'draft', read = runs, taken_by = null, taken_until = null, problem = null, next_at = null, tries = 0, moved = ${moved}, replaced = ${JSON.stringify(replaced)}::text::jsonb, covered = ${JSON.stringify(covered)}::text::jsonb,
      revision = revision + 1, changed_at = ${at} where ${isMine(tx, id, program)} and state = 'making' returning 1`
  if (mine.length === 0) return false
  const isHeld = new Map(able.map((one) => [one.id, one.isHeld]))
  const kept = new Set<string>()
  for (const { run, test, body } of tests) {
    if (isHeld.get(run) !== false) continue
    const added = await sql`
      insert into case_tests (area_id, id, run_id, set_id, package, version, release_digest, body, made_by, made_at, changed_at)
      select r.area_id, ${test}::text::uuid, r.id, ${id}::text::uuid, r.package, l.version, l.digest, ${body}, ${by}, ${at}, ${at} from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.area_id = ${tx.area} and r.id = ${run}
      on conflict (area_id, run_id) where state <> 'sent' do nothing returning 1`
    if (added.length > 0) kept.add(run)
  }
  const rows = runs.map(({ body, ...row }) => (body === null || kept.has(row.run) ? row : { ...row, state: 'left_out', test: null, says: null, asks: false, reason: !isHeld.has(row.run) ? 'deleted' : isHeld.get(row.run) ? 'held' : 'has_test' }))
  await sql`
    update case_set_runs c set state = x.state, reason = x.reason, test_id = x.test::uuid, same_as = x."sameAs", says = x.says, workflow = x.workflow, version = x.version, result = x.result,
      touched = array(select jsonb_array_elements_text(x.touched)), notes = array(select jsonb_array_elements_text(x.notes)), asks = x.asks
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x (run text, state text, reason text, test text, "sameAs" text, says text, workflow text, version text, result text, touched jsonb, notes jsonb, asks boolean)
    where c.area_id = ${tx.area} and c.set_id = ${id}::text::uuid and c.run_id = x.run`
  return true
}

// --- What somebody does with it -------------------------------------------------------------------------------------------------------------------

/** The person has this test of the set before them. */
export async function noteLooked(tx: AreaTx, id: string, { test, by, at }: { test: string; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into case_set_looks (area_id, set_id, person_id, test_id, at) select area_id, set_id, ${by}, test_id, ${at} from case_set_runs where ${ofSet(tx, id)} and test_id = ${test}::text::uuid on conflict do nothing`
}
/** Who has opened which of its tests. */
export async function listLooked(tx: AreaTx, id: string): Promise<Array<{ person: string; test: string }>> {
  return all(await sqlOf(tx)<{ person: string; test: string }>`
    select l.person_id as person, l.test_id::text as test from case_set_looks l join case_set_runs r on r.area_id = l.area_id and r.set_id = l.set_id and r.test_id = l.test_id
    where l.area_id = ${tx.area} and l.set_id = ${id}::text::uuid order by l.at, l.test_id`)
}

/** The set is a draft of this revision, and gets the next one: whoever changes it holds it until the transaction is over. */
export async function changeCaseSet(tx: AreaTx, { id, revision }: SeenCaseTest, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update case_sets set revision = revision + 1, changed_at = ${at} where ${isSet(tx, id)} and state = 'draft' and revision = ${revision} returning 1`).length > 0
}
/** What stands in its tests now, after `changeCaseSet` in the same transaction. The test of a case that is deleted meanwhile is no more there, and nothing comes back. */
export async function putSetBodies(tx: AreaTx, id: string, bodies: ReadonlyArray<{ test: string; body: Uint8Array }>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  for (const { test, body } of bodies) await sql`update case_tests set body = ${body}, revision = revision + 1, changed_at = ${at} where area_id = ${tx.area} and id = ${test}::text::uuid and set_id = ${id}::text::uuid and state in ('draft', 'asked')`
}
export async function putReplacedInSet(tx: AreaTx, id: string, replaced: readonly ReplacedInSet[]): Promise<void> {
  await sqlOf(tx)`update case_sets set replaced = ${JSON.stringify(replaced)}::text::jsonb where ${isSet(tx, id)}`
}

/** Takes these tests out of a set. They are gone, and their runs stay in the list with the reason. */
export async function leaveOutOfSet(tx: AreaTx, id: string, tests: readonly string[], reason: string): Promise<string[]> {
  const sql = sqlOf(tx)
  const those = listOf(tests)
  const gone = await sql<{ id: string }>`delete from case_tests where area_id = ${tx.area} and set_id = ${id}::text::uuid and state <> 'sent' and id::text = any(array(select jsonb_array_elements_text(${those}::text::jsonb))) returning id::text as id`
  await sql`update case_set_runs set state = 'left_out', reason = ${reason}, test_id = null, says = null, asks = false where ${ofSet(tx, id)} and test_id::text = any(array(select jsonb_array_elements_text(${listOf(gone.map((one) => one.id))}::text::jsonb)))`
  return gone.map((one) => one.id)
}

/** The first person is ready, and somebody else has to look. */
export async function askForCaseSet(tx: AreaTx, { id, revision }: SeenCaseTest, { by, at }: { by: string; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`
    update case_sets set state = 'asked', asked_by = ${by}, asked_at = ${at}, why_in = null, revision = revision + 1, changed_at = ${at} where ${isSet(tx, id)} and state = 'draft' and revision = ${revision}
      and exists (select 1 from case_set_runs r where r.area_id = ${tx.area} and r.set_id = ${id}::text::uuid and r.state = 'made') returning 1`
  if (rows.length === 0) return false
  await sql`update case_tests set state = 'asked', asked_by = ${by}, asked_at = ${at}, revision = revision + 1, changed_at = ${at} where area_id = ${tx.area} and set_id = ${id}::text::uuid and state = 'draft'`
  return true
}
/** Somebody looked and does not agree yet, or whoever asked takes it back. */
export async function returnCaseSet(tx: AreaTx, { id, revision }: SeenCaseTest, { by, at, whyIn, body }: { by: string; at: Date; whyIn: string | null; body: Uint8Array | null }): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`
    update case_sets set state = 'draft', asked_by = null, asked_at = null, returned_by = ${by}, returned_at = ${at}, why_in = ${whyIn}::text::uuid, revision = revision + 1, changed_at = ${at} where ${isSet(tx, id)} and state = 'asked' and revision = ${revision} returning 1`
  if (rows.length === 0) return false
  // each test once: PostgreSQL asks for the run of a row that a transaction changes a second time, and whoever deletes the run has that one first
  await sql`
    update case_tests set state = 'draft', asked_by = null, asked_at = null, returned_by = ${by}, returned_at = ${at}, revision = revision + 1, changed_at = ${at}, body = case when id = ${whyIn}::text::uuid then coalesce(${body}::bytea, body) else body end
    where area_id = ${tx.area} and set_id = ${id}::text::uuid and state = 'asked'`
  return true
}
/** The second yes. Nobody gives it to their own. The tests follow one by one, as soon as each was looked at once more: `agreeInSet`. */
export async function agreeToCaseSet(tx: AreaTx, { id, revision }: SeenCaseTest, { by, at }: { by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update case_sets set state = 'agreed', agreed_by = ${by}, agreed_at = ${at}, problem = null, next_at = null, tries = 0, revision = revision + 1, changed_at = ${at}
    where ${isSet(tx, id)} and state = 'asked' and revision = ${revision} and asked_by <> ${by} returning 1`).length > 0
}
/** One of its tests may leave. False: somebody was faster, or it is not there any more. */
export async function agreeInSet(tx: AreaTx, id: string, test: string, { program, by, at }: { program: string; by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update case_tests t set state = 'agreed', agreed_by = ${by}, agreed_at = ${at}, revision = t.revision + 1, changed_at = ${at} from case_sets s
    where s.area_id = t.area_id and s.id = t.set_id and s.taken_by = ${program} and s.state = 'agreed' and t.area_id = ${tx.area} and t.id = ${test}::text::uuid and t.set_id = ${id}::text::uuid and t.state = 'asked' and t.asked_by <> ${by} returning 1`).length > 0
}
/** Deletes a set that is not in Studio, with its tests. The ones that Studio has already stay with their runs. */
export async function dropCaseSet(tx: AreaTx, { id, revision }: SeenCaseTest): Promise<boolean> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 from case_sets where ${isSet(tx, id)} and state <> 'sent' and revision = ${revision} for update`).length === 0) return false
  await sql`delete from case_tests where area_id = ${tx.area} and set_id = ${id}::text::uuid and state <> 'sent'`
  await sql`delete from case_sets where ${isSet(tx, id)}`
  return true
}

// --- The way to Studio ---------------------------------------------------------------------------------------------------------------------------

/** A part of it is about to leave. False: nobody wants it to any more. */
export async function noteCaseSetLeaves(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update case_sets set tried_at = coalesce(tried_at, ${at}::timestamptz) where ${isSet(tx, id)} and state = 'agreed' returning 1`).length > 0
}
/** Studio did not take it. True: it did not wait for this reason before. */
export async function noteCaseSetWaits(tx: AreaTx, id: string, { problem, nextAt }: { problem: string; nextAt: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)<{ isNew: boolean }>`
    update case_sets s set problem = ${problem}, next_at = ${nextAt} from case_sets before
    where before.area_id = s.area_id and before.id = s.id and s.area_id = ${tx.area} and s.id = ${id}::text::uuid and s.state = 'agreed' returning before.problem is distinct from s.problem as "isNew"`
  return rows[0]?.isNew ?? false
}
/** Studio has these tests of the set. */
export async function notePartSent(tx: AreaTx, id: string, tests: readonly string[], at: Date): Promise<void> {
  await sqlOf(tx)`
    update case_tests set state = 'sent', sent_at = ${at}, tried_at = coalesce(tried_at, ${at}::timestamptz), problem = null, next_at = null
    where area_id = ${tx.area} and set_id = ${id}::text::uuid and state = 'agreed' and id::text = any(array(select jsonb_array_elements_text(${listOf(tests)}::text::jsonb)))`
}
export async function noteCaseSetSent(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update case_sets set state = 'sent', sent_at = ${at}, problem = null, next_at = null where ${isSet(tx, id)} and state = 'agreed' returning 1`).length > 0
}

// --- What goes with a case -----------------------------------------------------------------------------------------------------------------------

/** After `forgetCaseTests`: the runs whose tests are gone with the data of their case are left out of their sets. A test that Studio has stays there. */
export async function forgetSetRuns(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    update case_set_runs r set state = 'left_out', reason = 'deleted', test_id = null, says = null, touched = '{}', asks = false where r.area_id = ${tx.area} and r.run_id = any(array(select jsonb_array_elements_text(${listOf(runIds)}::text::jsonb)))
      and (r.state = 'waits' or (r.state = 'made' and not exists (select 1 from case_tests t where t.area_id = r.area_id and t.id = r.test_id)))`
}
/** With the record of the runs goes that they were in a set. */
export async function deleteSetRuns(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from case_set_runs where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${listOf(runIds)}::text::jsonb)))`
}
