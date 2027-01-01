/**
 * Test sets of Studio's projects in the database (EVL-4; the migrations 0362_studio_tests.sql and 0652_studio_sets_of_runs.sql say what each
 * column is for). The rules are in service.ts, and what only sets out of real runs need is in runs/store.ts. Every function runs in the caller's
 * organisation transaction.
 *
 * A function that reads cases for a person takes `withLocked`, and no function gives a locked case to somebody without asking for it.
 * The answers go in and out as text: their columns are `json`, so the fields stay in the order of the file.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { StudioCaseRun, StudioCaseState, StudioPerson, StudioSaid, StudioSetOfRuns, StudioSetTests, StudioSetWithRelease, StudioTestCase } from '@nexgile/platform-client'
import { textList, uuidList } from '../lists.ts'
import { approvesIn } from '../rights.ts'
import { person } from '../projects/store.ts'
import { APOSTROPHES } from './search.ts'

type Fields = Record<string, unknown>
const parsed = (text: string | null): Fields | null => (text === null ? null : (JSON.parse(text) as Fields))

// ── sets ─────────────────────────────────────────────────────────────────────

export interface SetRow {
  id: string
  title: string
  tests: StudioSetTests
  /** Null when nobody answers for the set, also while the person that it names has left or may not decide. */
  owner: StudioPerson | null
  secret: string
  reading: Fields | null
  /** Its open cases run with the tests of a release too. */
  allWithRelease: boolean
  createdAt: Date
  updatedAt: Date
  /** Of a set out of real runs: where it comes from, and what somebody proposed to do with it. */
  from: StudioSetOfRuns['from']
  asked: StudioSetOfRuns['asked']
  answered: StudioSetOfRuns['answered']
}

interface RawSet extends Omit<SetRow, 'tests' | 'owner' | 'reading' | 'from' | 'asked' | 'answered'> {
  kind: StudioSetTests['kind']
  tested: string
  ownerId: string | null
  ownerName: string | null
  reading: string | null
  sent: string | null
  askedFor: NonNullable<SetRow['asked']>['for'] | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date | null
  answer: NonNullable<SetRow['answered']>['how'] | null
  answeredBy: string | null
  answeredByName: string | null
  answeredAt: Date | null
  answeredCases: number | null
  answeredVersion: number | null
}
/** What stands in `sent`. */
export interface SentSet extends NonNullable<StudioSetOfRuns['from']> {
  runtimeId: string
}

const setOf = ({ kind, tested, ownerId, ownerName, reading, sent, askedFor, askedBy, askedByName, askedAt, answer, answeredBy, answeredByName, answeredAt, answeredCases, answeredVersion, ...row }: RawSet): SetRow => {
  const { runtimeId: _, ...from } = (parsed(sent) ?? {}) as unknown as SentSet
  return {
    ...row, tests: { kind, id: tested }, owner: person(ownerId, ownerName), reading: parsed(reading), from: sent === null ? null : from,
    asked: askedFor && { for: askedFor, by: person(askedBy, askedByName), at: askedAt!.toISOString() },
    answered: answer && { how: answer, by: person(answeredBy, answeredByName), at: answeredAt!.toISOString(), cases: answeredCases ?? 0, version: answeredVersion },
  }
}

/** One that still comes from a Runtime, part by part, is none of them. */
const setsWith = (tx: OrgTx, projectId: string) => tx.fragment`
  s.id, s.title, s.tests_kind as kind, s.tests_id as tested, m.user_id as "ownerId", u.display_name as "ownerName", s.secret, s.reading::text as reading, s.all_with_release as "allWithRelease", s.created_at as "createdAt", s.updated_at as "updatedAt",
  s.sent::text as sent, s.asked_for as "askedFor", s.asked_by as "askedBy", asker.display_name as "askedByName", s.asked_at as "askedAt",
  s.answered as answer, s.answered_by as "answeredBy", answerer.display_name as "answeredByName", s.answered_at as "answeredAt", s.answered_cases as "answeredCases", s.answered_version as "answeredVersion"
  from studio_test_sets s
  left join memberships m on m.org_id = s.org_id and m.user_id = s.owner_id and ${approvesIn(tx, projectId, 'studio.entry.approve')}
  left join users u on u.id = m.user_id left join users asker on asker.id = s.asked_by left join users answerer on answerer.id = s.answered_by`

export async function listSets(tx: OrgTx, projectId: string): Promise<SetRow[]> {
  const rows = await tx.named('studio.tests.sets')<RawSet>`select ${setsWith(tx, projectId)} where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.is_whole order by s.created_at, s.id`
  return rows.map(setOf)
}

export async function findSet(tx: OrgTx, projectId: string, id: string): Promise<SetRow | null> {
  const [row] = await tx.named('studio.tests.set')<RawSet>`select ${setsWith(tx, projectId)} where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${id} and s.is_whole`
  return row ? setOf(row) : null
}

export async function insertSet(tx: OrgTx, projectId: string, set: { id: string; title: string; tests: StudioSetTests; ownerId: string; secret: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.tests.insert_set')`
    insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret, created_by, created_at, updated_at)
    values (${set.id}, ${tx.orgId}, ${projectId}, ${set.title}, ${set.tests.kind}, ${set.tests.id}, ${set.ownerId}, ${set.secret}, ${set.userId}, ${set.at}, ${set.at})`
}

export async function changeSet(tx: OrgTx, id: string, to: { title?: string; ownerId?: string; reading?: Fields; allWithRelease?: boolean }, at: Date): Promise<void> {
  await tx.named('studio.tests.change_set')`
    update studio_test_sets set title = coalesce(${to.title ?? null}::text, title), owner_id = coalesce(${to.ownerId ?? null}::uuid, owner_id), reading = coalesce(${to.reading ? JSON.stringify(to.reading) : null}::text::json, reading),
      all_with_release = coalesce(${to.allWithRelease ?? null}::boolean, all_with_release), updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function touchSet(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('studio.tests.touch_set')`update studio_test_sets set updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteSet(tx: OrgTx, projectId: string, id: string): Promise<boolean> {
  const gone = await tx.named('studio.tests.delete_set')`delete from studio_test_sets where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} returning id`
  return gone.length > 0
}

/** Who decides about cases, locks them and reads the locked ones, by name. Whoever answers for a set is one of them. */
export async function deciders(tx: OrgTx, projectId: string, limit: number): Promise<StudioPerson[]> {
  const rows = await tx.named('studio.tests.people')<{ id: string; name: string | null }>`
    select m.user_id as id, u.display_name as name from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and ${approvesIn(tx, projectId, 'studio.entry.approve')} order by u.display_name, m.user_id limit ${limit}`
  return rows.map(({ id, name }) => person(id, name)!)
}

export async function isDecider(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const rows = await tx.named('studio.tests.is_decider')`
    select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${approvesIn(tx, projectId, 'studio.entry.approve')}`
  return rows.length > 0
}

/** Sets of a project, also those that still come: each takes one of the places. */
export async function countSets(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.tests.count_sets')<{ n: number }>`select count(*)::int as n from studio_test_sets where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

// A copy says where the set or the case began, and where somebody decided about it.
const CASE_COLUMNS = (tx: OrgTx) => tx.fragment`org_id, project_id, set_id, case_id, state, because, locked, revision, input, start, day, said, right_answer, who_was_right, decided_by, decided_at, note, added_by, added_at, run, waits, path, made_in, decided_in`
const CASE_OF = (tx: OrgTx, to: string) => tx.fragment`
  c.org_id, ${to}, r.id, c.case_id, c.state, c.because, c.locked, c.revision, c.input, c.start, c.day, c.said, c.right_answer, c.who_was_right, c.decided_by, c.decided_at, c.note, c.added_by, c.added_at, c.run, c.waits, c.path,
  coalesce(c.made_in, c.project_id), case when c.decided_at is not null then coalesce(c.decided_in, c.project_id) end`

async function insertSetsOf(tx: OrgTx, to: string, pairs: ReadonlyArray<{ old: string; id: string }>): Promise<void> {
  if (pairs.length === 0) return
  await tx.named('studio.tests.copy_sets')`
    insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret, reading, sent, all_with_release, created_by, created_at, updated_at, first_id, made_in)
    select r.id, s.org_id, ${to}, s.title, s.tests_kind, s.tests_id, s.owner_id, s.secret, s.reading, s.sent, s.all_with_release, s.created_by, s.created_at, s.updated_at, coalesce(s.first_id, s.id), coalesce(s.made_in, s.project_id)
    from jsonb_to_recordset((${{ pairs }}::jsonb)->'pairs') as r(old uuid, id uuid) join studio_test_sets s on s.org_id = ${tx.orgId} and s.id = r.old`
}

/**
 * A new branch gets the test sets of the one that it is made from (BLD-8), with their cases and what people decided about each. What somebody
 * proposed there is a matter of that branch, and a set of which parts still come goes to the one that has its first parts.
 */
export async function copySets(tx: OrgTx, from: string, to: string): Promise<void> {
  const sets = await tx.named('studio.tests.sets_to_copy')<{ id: string }>`select id from studio_test_sets where org_id = ${tx.orgId} and project_id = ${from} and is_whole order by created_at, id`
  if (sets.length === 0) return
  const pairs = sets.map(({ id }) => ({ old: id, id: Bun.randomUUIDv7() }))
  await insertSetsOf(tx, to, pairs)
  await tx.named('studio.tests.copy_cases')`
    insert into studio_test_cases (${CASE_COLUMNS(tx)}) select ${CASE_OF(tx, to)} from jsonb_to_recordset((${{ pairs }}::jsonb)->'pairs') as r(old uuid, id uuid) join studio_test_cases c on c.org_id = ${tx.orgId} and c.set_id = r.old`
}

/** What one branch has seen of the others: everything of `branch` up to `at` (../promotions/seen.ts). */
export type Seen = ReadonlyArray<{ branch: string; at: Date }>

/**
 * What the test sets of one branch have that another one of its project does not know (BLD-9): sets that are new to it, cases that are new in one that both
 * have, and what people decided about a case, unless somebody decided about it over there meanwhile. Nothing goes out, and what somebody deleted over
 * there does not come again. `seen`: what each of the two knows. `room`: a project has at most so many sets, and cases with so many bytes. What has no
 * room stays where it is.
 */
export async function bringSets(tx: OrgTx, from: string, to: string, seen: { target: Seen; source: Seen }, room: { sets: number; cases: number; bytes: number }): Promise<{ sets: number; cases: number; left: number }> {
  // whether the target has seen what began in `where` at `when`
  const isKnown = (where: SqlFragment, when: SqlFragment) => tx.fragment`(${where} = ${to} or exists (select 1 from jsonb_to_recordset((${{ seen: seen.target }}::jsonb)->'seen') as k(branch uuid, at timestamptz) where k.branch = ${where} and ${when} <= k.at))`
  const isNewCase = tx.fragment`not ${isKnown(tx.fragment`coalesce(c.made_in, c.project_id)`, tx.fragment`c.added_at`)}`
  const sets = await tx.named('studio.tests.sets_to_bring')<{ id: string; other: string | null; count: number; bytes: number }>`
    select s.id, o.id as other, count(c.case_id)::int as count,
      coalesce(sum(octet_length(c.input::text) + coalesce(octet_length(c.start::text), 0) + octet_length(c.said::text) + coalesce(octet_length(c.right_answer::text), 0) + coalesce(octet_length(c.run::text), 0)), 0)::float8 as bytes
    from studio_test_sets s
      left join lateral (select id from studio_test_sets o where o.org_id = s.org_id and o.project_id = ${to} and o.is_whole and (coalesce(o.first_id, o.id) = coalesce(s.first_id, s.id) or (o.title, o.tests_kind, o.tests_id) = (s.title, s.tests_kind, s.tests_id))
        order by coalesce(o.first_id, o.id) = coalesce(s.first_id, s.id) desc, o.created_at, o.id limit 1) o on true
      left join studio_test_cases c on c.org_id = s.org_id and c.set_id = s.id and (o.id is null or ${isNewCase}) and not exists (select 1 from studio_test_cases t where t.org_id = c.org_id and t.set_id = o.id and t.case_id = c.case_id)
    where s.org_id = ${tx.orgId} and s.project_id = ${from} and s.is_whole and (o.id is not null or not ${isKnown(tx.fragment`coalesce(s.made_in, s.project_id)`, tx.fragment`s.created_at`)}) group by s.id, o.id, s.created_at order by s.created_at, s.id`
  let [places, cases, bytes] = [room.sets - (await countSets(tx, to)), room.cases - (await countCases(tx, to)).reduce((sum, { count }) => sum + count, 0), room.bytes - (await storedBytes(tx, to))]
  const pairs: Array<{ old: string; id: string; isNew: boolean }> = []
  let left = 0
  for (const set of sets) {
    if (set.count > cases || set.bytes > bytes || (set.other === null && places < 1)) {
      left += set.count
      continue
    }
    cases -= set.count
    bytes -= set.bytes
    if (set.other === null) places--
    pairs.push({ old: set.id, id: set.other ?? Bun.randomUUIDv7(), isNew: set.other === null })
  }
  if (pairs.length === 0) return { sets: 0, cases: 0, left }
  await insertSetsOf(tx, to, pairs.filter(({ isNew }) => isNew))
  const brought = await tx.named('studio.tests.bring_cases')<{ n: number }>`
    insert into studio_test_cases as t (${CASE_COLUMNS(tx)})
    select ${CASE_OF(tx, to)}
    from jsonb_to_recordset((${{ pairs }}::jsonb)->'pairs') as r(old uuid, id uuid, "isNew" boolean) join studio_test_cases c on c.org_id = ${tx.orgId} and c.set_id = r.old
      left join studio_test_cases o on o.org_id = c.org_id and o.set_id = r.id and o.case_id = c.case_id
    where case when o.case_id is null then r."isNew" or ${isNewCase}
      else not o.locked and c.decided_at is not null and (c.decided_at, coalesce(c.decided_in, c.project_id)) is distinct from (o.decided_at, coalesce(o.decided_in, o.project_id))
        and not ${isKnown(tx.fragment`coalesce(c.decided_in, c.project_id)`, tx.fragment`c.decided_at`)}
        and (o.decided_at is null or coalesce(o.decided_in, o.project_id) = ${from} or exists (select 1 from jsonb_to_recordset((${{ seen: seen.source }}::jsonb)->'seen') as k(branch uuid, at timestamptz) where k.branch = coalesce(o.decided_in, o.project_id) and o.decided_at <= k.at)) end
    on conflict (org_id, set_id, case_id) do update set state = excluded.state, because = excluded.because, revision = t.revision + 1, right_answer = excluded.right_answer, who_was_right = excluded.who_was_right,
      decided_by = excluded.decided_by, decided_at = excluded.decided_at, decided_in = excluded.decided_in, note = excluded.note, waits = excluded.waits, path = excluded.path, last_tests = null
    returning 1 as n`
  return { sets: pairs.filter(({ isNew }) => isNew).length, cases: brought.length, left }
}

// ── cases ────────────────────────────────────────────────────────────────────

export interface CaseCount {
  setId: string
  state: StudioCaseState
  locked: boolean
  count: number
}

/** How many cases there are, also of the locked ones: their number is no secret. */
export function countCases(tx: OrgTx, projectId: string): Promise<CaseCount[]> {
  return tx.named('studio.tests.count')<CaseCount>`
    select set_id as "setId", state, locked, count(*)::int as count from studio_test_cases where org_id = ${tx.orgId} and project_id = ${projectId} group by set_id, state, locked`
}

export interface ReadyRow {
  setId: string
  id: string
  locked: boolean
  input: Fields
  start: Fields | null
  day: string | null
  right: Fields
  /** Of a real run. */
  test?: Fields
}

/** Bytes of all cases of a project, as JSON. */
export async function storedBytes(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.tests.bytes')<{ bytes: number }>`
    select coalesce(sum(octet_length(input::text) + coalesce(octet_length(start::text), 0) + octet_length(said::text) + coalesce(octet_length(right_answer::text), 0) + coalesce(octet_length(run::text), 0)), 0)::float8 as bytes
    from studio_test_cases where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.bytes
}

/**
 * Every case of these sets that is a test of the project: it is ready, and one of a real run is taken over and no file of the package. For the
 * server's own use: `locked` says which ones must not reach a person without the right.
 */
export async function readyCases(tx: OrgTx, sets: readonly string[]): Promise<ReadyRow[]> {
  if (sets.length === 0) return []
  const rows = await tx.named('studio.tests.ready')<Omit<ReadyRow, 'input' | 'start' | 'right' | 'test'> & { input: string; start: string | null; right: string; test: string | null }>`
    select set_id as "setId", case_id as id, locked, input::text as input, start::text as start, to_char(day, 'YYYY-MM-DD') as day, right_answer::text as right, (run->'test')::text as test
    from studio_test_cases where org_id = ${tx.orgId} and set_id = any(${uuidList(tx, sets)}) and state = 'ready' and not waits and path is null order by set_id, case_id`
  return rows.map(({ input, start, right, test, ...row }) => ({ ...row, input: parsed(input)!, start: parsed(start), right: parsed(right)!, ...(test !== null && { test: { input: parsed(input)!, ...parsed(test) } }) }))
}

/** What the tests of a set expect, each answer once: enough to say what they touch. `workflow`: of real runs, which one they went through. */
export async function differentAnswers(tx: OrgTx, setId: string): Promise<Array<{ locked: boolean; right: Fields; workflow: string | null }>> {
  const rows = await tx.named('studio.tests.answers')<{ locked: boolean; right: string; workflow: string | null }>`
    select distinct locked, right_answer::text as right, run#>>'{test,workflow}' as workflow
    from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' and not waits and path is null limit 2000`
  return rows.map(({ right, ...row }) => ({ ...row, right: parsed(right)! }))
}

export type CaseRow = Omit<StudioTestCase, 'now'>

interface RawCase extends Omit<CaseRow, 'lastTests' | 'input' | 'start' | 'said' | 'right' | 'decidedBy' | 'decidedAt' | 'addedAt' | 'run'> {
  input: string
  start: string | null
  said: string
  right: string | null
  deciderId: string | null
  deciderName: string | null
  decidedAt: Date | null
  addedAt: Date
  run: string | null
  waits: boolean
  path: string | null
  lastTests: string | null
}

const caseOf = ({ lastTests, deciderId, deciderName, input, start, said, right, decidedAt, addedAt, run, waits, path, ...row }: RawCase): CaseRow => ({
  ...row,
  input: parsed(input)!,
  start: parsed(start),
  said: JSON.parse(said) as StudioSaid[],
  right: parsed(right),
  decidedBy: person(deciderId, deciderName),
  decidedAt: decidedAt?.toISOString() ?? null,
  addedAt: addedAt.toISOString(),
  run: run === null ? null : { ...(JSON.parse(run) as Omit<StudioCaseRun, 'waits' | 'path' | 'problem'>), waits, path, problem: null },
  ...(lastTests !== null && { lastTests: JSON.parse(lastTests) as NonNullable<StudioTestCase['lastTests']> }),
})

const casesWith = (tx: OrgTx) => tx.fragment`
  c.case_id as id, c.state, c.because, c.locked, c.revision, c.input::text as input, c.start::text as start, to_char(c.day, 'YYYY-MM-DD') as day, c.said::text as said, c.right_answer::text as right,
  c.who_was_right as "whoWasRight", c.decided_by as "deciderId", u.display_name as "deciderName", c.decided_at as "decidedAt", c.note, c.added_at as "addedAt", c.waits, c.path, c.last_tests::text as "lastTests",
  case when c.run is not null then json_build_object(
    'title', c.run#>'{test,title}', 'workflow', c.run#>'{test,workflow}', 'says', c.run->'says', 'release', c.run->'version', 'note', c.run->'note', 'made', c.run->'made', 'isCut', (c.run#>'{test,input}') is not null)::text end as run
  from studio_test_cases c left join users u on u.id = c.decided_by`

export interface CaseFilter {
  state: StudioCaseState | null
  locked: boolean | null
  after: string | null
  /** The person may read locked cases. */
  withLocked: boolean
  /** What `wordsOf` in search.ts makes of a search. */
  words: readonly (readonly string[])[]
}

/**
 * Only cases in which every one of these words stands, in one of its forms. The names of the fields are no words of a case. Its id is one as a whole, for the way
 * from a test report to a run, and not in parts: nobody sees it, and a search for "1" would find cases without a 1. The cases are read
 * as text, because `jsonb` refuses some texts that `json` keeps. `offset 0`: the text of a case is made once, and not for each word again.
 */
const casesWithWords = (tx: OrgTx, words: CaseFilter['words']) => (words.length === 0 ? tx.fragment`` : tx.fragment`
  and exists (
    select 1 from (
      select lower(regexp_replace(normalize(translate(regexp_replace(
        concat_ws(chr(10), c.input::text, c.start::text, regexp_replace(c.said::text, '"times":[0-9]+', '', 'g'), c.right_answer::text, to_char(c.day, 'YYYY-MM-DD'), to_json(c.note)::text, (c.run#>'{test,title}')::text, (c.run->'note')::text),
        '"(?:[^"\\\\]|\\\\.)*":', chr(10), 'g'), ${APOSTROPHES}::text, ''), NFKD), '[\\u0300-\\u036f]', '', 'g')) as text offset 0) as said
    where not exists (
      select 1 from jsonb_array_elements((${{ words }}::jsonb)->'words') word
      where not exists (select 1 from jsonb_array_elements_text(word) form where position(lower(form) in said.text) > 0 or lower(form) = lower(c.case_id))))`)

// ── what came out of them ────────────────────────────────────────────────────

export interface CaseTested {
  setId: string
  caseId: string
  runs: number
  passed: number
  why: string | null
}

/** What came out of open cases in the tests of a release (#2412). A case that somebody changed or locked since it was read is none of them: the caller holds the project. */
export async function keepLastTests(tx: OrgTx, projectId: string, { report, at, version }: { report: string; at: string; version: number }, cases: readonly CaseTested[]): Promise<void> {
  for (const rows of partsOf(cases.map(({ setId, caseId, runs, passed, why }) => ({ set_id: setId, case_id: caseId, tested: JSON.stringify({ report, at, version, runs, passed, why }) })))) {
    await tx.named('studio.tests.keep_last')`
      update studio_test_cases c set last_tests = r.tested::json from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(set_id uuid, case_id text, tested text)
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.set_id = r.set_id and c.case_id = r.case_id and c.state = 'ready' and not c.locked`
  }
}

/** The last tests in which open cases of this set ran, by those that are still as they were then. */
export async function lastTestsOf(tx: OrgTx, setId: string): Promise<StudioSetWithRelease['last']> {
  const [row] = await tx.named('studio.tests.last')<NonNullable<StudioSetWithRelease['last']>>`
    select last_tests->>'report' as report, last_tests->>'at' as at, (last_tests->>'version')::int as version, count(*)::int as cases,
      count(*) filter (where last_tests->>'passed' = last_tests->>'runs' and last_tests->>'runs' <> '0')::int as passed
    from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and last_tests is not null group by 1, 2, 3 order by 1 desc limit 1`
  return row ?? null
}

/** How many cases of a set have these words, without the locked ones for whoever may not read them. */
export function countWithWords(tx: OrgTx, setId: string, { withLocked, words }: Pick<CaseFilter, 'withLocked' | 'words'>): Promise<Array<Omit<CaseCount, 'setId'>>> {
  return tx.named('studio.tests.count_words')<Omit<CaseCount, 'setId'>>`
    select c.state, c.locked, count(*)::int as count from studio_test_cases c
    where c.org_id = ${tx.orgId} and c.set_id = ${setId} and (${withLocked} or not c.locked) ${casesWithWords(tx, words)} group by c.state, c.locked`
}

export async function listCases(tx: OrgTx, setId: string, { state, locked, after, withLocked, words }: CaseFilter, limit: number): Promise<CaseRow[]> {
  const rows = await tx.named('studio.tests.list')<RawCase>`
    select ${casesWith(tx)} where c.org_id = ${tx.orgId} and c.set_id = ${setId} and (${withLocked} or not c.locked)
      and (${state}::text is null or c.state = ${state}) and (${locked}::boolean is null or c.locked = ${locked}::boolean) and (${after}::text is null or c.case_id > ${after}::text collate "C")
      ${casesWithWords(tx, words)}
    order by c.case_id limit ${limit}`
  return rows.map(caseOf)
}

/** These cases, held until the end of the transaction. */
export async function holdCases(tx: OrgTx, setId: string, ids: readonly string[]): Promise<CaseRow[]> {
  await tx.named('studio.tests.hold')`
    select 1 from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and case_id = any(${textList(tx, ids)}) order by case_id for update`
  const rows = await tx.named('studio.tests.some')<RawCase>`
    select ${casesWith(tx)} where c.org_id = ${tx.orgId} and c.set_id = ${setId} and c.case_id = any(${textList(tx, ids)}) order by c.case_id`
  return rows.map(caseOf)
}

export interface NewCase extends Pick<CaseRow, 'id' | 'state' | 'because' | 'input' | 'start' | 'day' | 'said' | 'right'> {
  /** Of a real run, and then nobody has taken it into the project yet. */
  run?: Fields | null
  locked?: boolean
  note?: string
  /** Whoever brings the case in has decided about it. */
  who?: CaseRow['whoWasRight']
  isDecided?: boolean
}

const PART = 200
/** Characters of cases in one statement. */
const PART_CHARS = 2 * 1024 * 1024

function* partsOf<T>(rows: readonly T[]): Generator<T[]> {
  let [part, characters]: [T[], number] = [[], 0]
  for (const row of rows) {
    const length = JSON.stringify(row).length
    if (part.length > 0 && (part.length >= PART || characters + length > PART_CHARS)) {
      yield part
      ;[part, characters] = [[], 0]
    }
    part.push(row)
    characters += length
  }
  if (part.length > 0) yield part
}

export async function insertCases(tx: OrgTx, projectId: string, setId: string, cases: readonly NewCase[], by: { userId: string | null; at: Date }): Promise<void> {
  const rows = cases.map((one) => ({
    run: one.run ? JSON.stringify(one.run) : null, locked: one.locked ?? false, note: one.note ?? '', who: one.who ?? null, is_decided: one.isDecided ?? false,
    case_id: one.id, state: one.state, because: one.because, input: JSON.stringify(one.input), start: one.start && JSON.stringify(one.start), day: one.day, said: JSON.stringify(one.said), right_answer: one.right && JSON.stringify(one.right),
  }))
  for (const part of partsOf(rows)) {
    await tx.named('studio.tests.insert')`
      insert into studio_test_cases (org_id, project_id, set_id, case_id, state, because, input, start, day, said, right_answer, added_by, added_at, run, waits, locked, note, who_was_right, decided_by, decided_at)
      select ${tx.orgId}, ${projectId}, ${setId}, r.case_id, r.state, r.because, r.input::json, r.start::json, r.day, r.said::json, r.right_answer::json, ${by.userId}::uuid, ${by.at}, r.run::json, r.run is not null, r.locked, r.note, r.who,
        case when r.is_decided then ${by.userId}::uuid end, case when r.is_decided then ${by.at}::timestamptz end
      from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(case_id text, state text, because text, input text, start text, day date, said text, right_answer text, run text, locked boolean, note text, who text, is_decided boolean)
      on conflict (org_id, set_id, case_id) do nothing`
  }
}

/** Another decision about a case that is here already: what people said, and whether somebody has to decide now. */
export async function addSaid(tx: OrgTx, setId: string, cases: ReadonlyArray<Pick<CaseRow, 'id' | 'said' | 'state' | 'because' | 'right'>>): Promise<void> {
  const rows = cases.map(({ id, said, state, because, right }) => ({ case_id: id, said: JSON.stringify(said), state, because, right_answer: right && JSON.stringify(right) }))
  for (const part of partsOf(rows)) {
    await tx.named('studio.tests.add_said')`
      update studio_test_cases c set said = r.said::json, state = r.state, because = r.because, right_answer = r.right_answer::json, last_tests = null, revision = c.revision + 1
      from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(case_id text, said text, state text, because text, right_answer text)
      where c.org_id = ${tx.orgId} and c.set_id = ${setId} and c.case_id = r.case_id`
  }
}

export async function decideCase(
  tx: OrgTx, setId: string, id: string, to: Pick<CaseRow, 'state' | 'because' | 'right'> & { who: CaseRow['whoWasRight']; note: string; userId: string; at: Date },
): Promise<void> {
  await tx.named('studio.tests.decide')`
    update studio_test_cases set state = ${to.state}, because = ${to.because}, right_answer = ${to.right && JSON.stringify(to.right)}::text::json, who_was_right = ${to.who}, note = ${to.note}, decided_by = ${to.userId}, decided_at = ${to.at}, decided_in = null,
      locked = locked and ${to.state} = 'ready', last_tests = null, revision = revision + 1
    where org_id = ${tx.orgId} and set_id = ${setId} and case_id = ${id}`
}

/** Locks or opens cases that are ready, and says how many. */
export async function lockCases(tx: OrgTx, setId: string, ids: readonly string[], locked: boolean): Promise<number> {
  const rows = await tx.named('studio.tests.lock')`
    update studio_test_cases set locked = ${locked}, last_tests = null, revision = revision + 1
    where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' and path is null and locked <> ${locked} and case_id = any(${textList(tx, ids)}) returning case_id`
  return rows.length
}

/** Locks more ready cases by chance, until `share` percent of them are locked. */
export async function lockShare(tx: OrgTx, setId: string, share: number): Promise<number> {
  const rows = await tx.named('studio.tests.lock_share')`
    with ready as (select case_id, locked from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' and path is null),
      more as (select case_id from ready where not locked order by random() limit (select greatest(0, ceil(count(*) * ${share}::int / 100.0) - count(*) filter (where locked))::int from ready))
    update studio_test_cases set locked = true, last_tests = null, revision = revision + 1 where org_id = ${tx.orgId} and set_id = ${setId} and case_id = any(array(select case_id from more)) returning case_id`
  return rows.length
}
