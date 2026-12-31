/**
 * Test sets of Studio's projects in the database (EVL-4; migration 0362_studio_tests.sql says what each column is for). The rules are in
 * service.ts. Every function runs in the caller's organisation transaction.
 *
 * A function that reads cases for a person takes `withLocked`, and no function gives a locked case to somebody without asking for it.
 * The answers go in and out as text: their columns are `json`, so the fields stay in the order of the file.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioCaseState, StudioPerson, StudioSaid, StudioTestCase, StudioTested } from '@nexgile/platform-client'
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
  tests: StudioTested
  /** Null when nobody answers for the set, also while the person that it names has left or may not decide. */
  owner: StudioPerson | null
  secret: string
  reading: Fields | null
  createdAt: Date
  updatedAt: Date
}

interface RawSet extends Omit<SetRow, 'tests' | 'owner' | 'reading'> {
  kind: StudioTested['kind']
  tested: string
  ownerId: string | null
  ownerName: string | null
  reading: string | null
}

const setOf = ({ kind, tested, ownerId, ownerName, reading, ...row }: RawSet): SetRow => ({ ...row, tests: { kind, id: tested }, owner: person(ownerId, ownerName), reading: parsed(reading) })

const setsWith = (tx: OrgTx, projectId: string) => tx.fragment`
  s.id, s.title, s.tests_kind as kind, s.tests_id as tested, m.user_id as "ownerId", u.display_name as "ownerName", s.secret, s.reading::text as reading, s.created_at as "createdAt", s.updated_at as "updatedAt"
  from studio_test_sets s
  left join memberships m on m.org_id = s.org_id and m.user_id = s.owner_id and ${approvesIn(tx, projectId, 'studio.entry.approve')}
  left join users u on u.id = m.user_id`

export async function listSets(tx: OrgTx, projectId: string): Promise<SetRow[]> {
  const rows = await tx.named('studio.tests.sets')<RawSet>`select ${setsWith(tx, projectId)} where s.org_id = ${tx.orgId} and s.project_id = ${projectId} order by s.created_at, s.id`
  return rows.map(setOf)
}

export async function findSet(tx: OrgTx, projectId: string, id: string): Promise<SetRow | null> {
  const [row] = await tx.named('studio.tests.set')<RawSet>`select ${setsWith(tx, projectId)} where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${id}`
  return row ? setOf(row) : null
}

export async function insertSet(tx: OrgTx, projectId: string, set: { id: string; title: string; tests: StudioTested; ownerId: string; secret: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.tests.insert_set')`
    insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret, created_by, created_at, updated_at)
    values (${set.id}, ${tx.orgId}, ${projectId}, ${set.title}, ${set.tests.kind}, ${set.tests.id}, ${set.ownerId}, ${set.secret}, ${set.userId}, ${set.at}, ${set.at})`
}

export async function changeSet(tx: OrgTx, id: string, to: { title?: string; ownerId?: string; reading?: Fields }, at: Date): Promise<void> {
  await tx.named('studio.tests.change_set')`
    update studio_test_sets set title = coalesce(${to.title ?? null}::text, title), owner_id = coalesce(${to.ownerId ?? null}::uuid, owner_id), reading = coalesce(${to.reading ? JSON.stringify(to.reading) : null}::text::json, reading), updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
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

/** A new branch gets the test sets of the one that it is made from (BLD-8), with their cases and what people decided about each. */
export async function copySets(tx: OrgTx, from: string, to: string): Promise<void> {
  const sets = await tx.named('studio.tests.sets_to_copy')<{ id: string }>`select id from studio_test_sets where org_id = ${tx.orgId} and project_id = ${from} order by created_at, id`
  if (sets.length === 0) return
  const pairs = sets.map(({ id }) => ({ old: id, id: Bun.randomUUIDv7() }))
  await tx.named('studio.tests.copy_sets')`
    insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret, reading, created_by, created_at, updated_at)
    select r.id, s.org_id, ${to}, s.title, s.tests_kind, s.tests_id, s.owner_id, s.secret, s.reading, s.created_by, s.created_at, s.updated_at
    from jsonb_to_recordset((${{ pairs }}::jsonb)->'pairs') as r(old uuid, id uuid) join studio_test_sets s on s.org_id = ${tx.orgId} and s.id = r.old`
  await tx.named('studio.tests.copy_cases')`
    insert into studio_test_cases (org_id, project_id, set_id, case_id, state, because, locked, revision, input, start, day, said, right_answer, who_was_right, decided_by, decided_at, note, added_by, added_at)
    select c.org_id, ${to}, r.id, c.case_id, c.state, c.because, c.locked, c.revision, c.input, c.start, c.day, c.said, c.right_answer, c.who_was_right, c.decided_by, c.decided_at, c.note, c.added_by, c.added_at
    from jsonb_to_recordset((${{ pairs }}::jsonb)->'pairs') as r(old uuid, id uuid) join studio_test_cases c on c.org_id = ${tx.orgId} and c.set_id = r.old`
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
}

/** Bytes of all cases of a project, as JSON. */
export async function storedBytes(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.tests.bytes')<{ bytes: number }>`
    select coalesce(sum(octet_length(input::text) + coalesce(octet_length(start::text), 0) + octet_length(said::text) + coalesce(octet_length(right_answer::text), 0)), 0)::float8 as bytes
    from studio_test_cases where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.bytes
}

/** Every case of these sets that is ready. For the server's own use: `locked` says which ones must not reach a person without the right. */
export async function readyCases(tx: OrgTx, sets: readonly string[]): Promise<ReadyRow[]> {
  if (sets.length === 0) return []
  const rows = await tx.named('studio.tests.ready')<Omit<ReadyRow, 'input' | 'start' | 'right'> & { input: string; start: string | null; right: string }>`
    select set_id as "setId", case_id as id, locked, input::text as input, start::text as start, to_char(day, 'YYYY-MM-DD') as day, right_answer::text as right
    from studio_test_cases where org_id = ${tx.orgId} and set_id = any(${uuidList(tx, sets)}) and state = 'ready' order by set_id, case_id`
  return rows.map(({ input, start, right, ...row }) => ({ ...row, input: parsed(input)!, start: parsed(start), right: parsed(right)! }))
}

/** What the ready cases of a set expect, each answer once: enough to say what they touch. */
export async function differentAnswers(tx: OrgTx, setId: string): Promise<Array<{ locked: boolean; right: Fields }>> {
  const rows = await tx.named('studio.tests.answers')<{ locked: boolean; right: string }>`
    select distinct locked, right_answer::text as right from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' limit 2000`
  return rows.map(({ locked, right }) => ({ locked, right: parsed(right)! }))
}

export type CaseRow = Omit<StudioTestCase, 'now'>

interface RawCase extends Omit<CaseRow, 'input' | 'start' | 'said' | 'right' | 'decidedBy' | 'decidedAt' | 'addedAt'> {
  input: string
  start: string | null
  said: string
  right: string | null
  deciderId: string | null
  deciderName: string | null
  decidedAt: Date | null
  addedAt: Date
}

const caseOf = ({ deciderId, deciderName, input, start, said, right, decidedAt, addedAt, ...row }: RawCase): CaseRow => ({
  ...row,
  input: parsed(input)!,
  start: parsed(start),
  said: JSON.parse(said) as StudioSaid[],
  right: parsed(right),
  decidedBy: person(deciderId, deciderName),
  decidedAt: decidedAt?.toISOString() ?? null,
  addedAt: addedAt.toISOString(),
})

const casesWith = (tx: OrgTx) => tx.fragment`
  c.case_id as id, c.state, c.because, c.locked, c.revision, c.input::text as input, c.start::text as start, to_char(c.day, 'YYYY-MM-DD') as day, c.said::text as said, c.right_answer::text as right,
  c.who_was_right as "whoWasRight", c.decided_by as "deciderId", u.display_name as "deciderName", c.decided_at as "decidedAt", c.note, c.added_at as "addedAt"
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
 * Only cases in which every one of these words stands, in one of its forms. The names of the fields are no words of a case. The cases are read
 * as text, because `jsonb` refuses some texts that `json` keeps. `offset 0`: the text of a case is made once, and not for each word again.
 */
const casesWithWords = (tx: OrgTx, words: CaseFilter['words']) => (words.length === 0 ? tx.fragment`` : tx.fragment`
  and exists (
    select 1 from (
      select lower(regexp_replace(normalize(translate(regexp_replace(
        concat_ws(chr(10), c.input::text, c.start::text, regexp_replace(c.said::text, '"times":[0-9]+', '', 'g'), c.right_answer::text, to_char(c.day, 'YYYY-MM-DD'), to_json(c.note)::text),
        '"(?:[^"\\\\]|\\\\.)*":', chr(10), 'g'), ${APOSTROPHES}::text, ''), NFKD), '[\\u0300-\\u036f]', '', 'g')) as text offset 0) as said
    where not exists (
      select 1 from jsonb_array_elements((${{ words }}::jsonb)->'words') word
      where not exists (select 1 from jsonb_array_elements_text(word) form where position(lower(form) in said.text) > 0)))`)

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

export type NewCase = Pick<CaseRow, 'id' | 'state' | 'because' | 'input' | 'start' | 'day' | 'said' | 'right'>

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

export async function insertCases(tx: OrgTx, projectId: string, setId: string, cases: readonly NewCase[], by: { userId: string; at: Date }): Promise<void> {
  const rows = cases.map((one) => ({
    case_id: one.id, state: one.state, because: one.because, input: JSON.stringify(one.input), start: one.start && JSON.stringify(one.start), day: one.day, said: JSON.stringify(one.said), right_answer: one.right && JSON.stringify(one.right),
  }))
  for (const part of partsOf(rows)) {
    await tx.named('studio.tests.insert')`
      insert into studio_test_cases (org_id, project_id, set_id, case_id, state, because, input, start, day, said, right_answer, added_by, added_at)
      select ${tx.orgId}, ${projectId}, ${setId}, r.case_id, r.state, r.because, r.input::json, r.start::json, r.day, r.said::json, r.right_answer::json, ${by.userId}, ${by.at}
      from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(case_id text, state text, because text, input text, start text, day date, said text, right_answer text)`
  }
}

/** Another decision about a case that is here already: what people said, and whether somebody has to decide now. */
export async function addSaid(tx: OrgTx, setId: string, cases: ReadonlyArray<Pick<CaseRow, 'id' | 'said' | 'state' | 'because' | 'right'>>): Promise<void> {
  const rows = cases.map(({ id, said, state, because, right }) => ({ case_id: id, said: JSON.stringify(said), state, because, right_answer: right && JSON.stringify(right) }))
  for (const part of partsOf(rows)) {
    await tx.named('studio.tests.add_said')`
      update studio_test_cases c set said = r.said::json, state = r.state, because = r.because, right_answer = r.right_answer::json, revision = c.revision + 1
      from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(case_id text, said text, state text, because text, right_answer text)
      where c.org_id = ${tx.orgId} and c.set_id = ${setId} and c.case_id = r.case_id`
  }
}

export async function decideCase(
  tx: OrgTx, setId: string, id: string, to: { state: 'ready' | 'left_out'; right: Fields | null; who: 'person' | 'rule' | 'other' | null; note: string; userId: string; at: Date },
): Promise<void> {
  await tx.named('studio.tests.decide')`
    update studio_test_cases set state = ${to.state}, because = null, right_answer = ${to.right && JSON.stringify(to.right)}::text::json, who_was_right = ${to.who}, note = ${to.note}, decided_by = ${to.userId}, decided_at = ${to.at},
      locked = locked and ${to.state} = 'ready', revision = revision + 1
    where org_id = ${tx.orgId} and set_id = ${setId} and case_id = ${id}`
}

/** Locks or opens cases that are ready, and says how many. */
export async function lockCases(tx: OrgTx, setId: string, ids: readonly string[], locked: boolean): Promise<number> {
  const rows = await tx.named('studio.tests.lock')`
    update studio_test_cases set locked = ${locked}, revision = revision + 1
    where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' and locked <> ${locked} and case_id = any(${textList(tx, ids)}) returning case_id`
  return rows.length
}

/** Locks more ready cases by chance, until `share` percent of them are locked. */
export async function lockShare(tx: OrgTx, setId: string, share: number): Promise<number> {
  const rows = await tx.named('studio.tests.lock_share')`
    with ready as (select case_id, locked from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready'),
      more as (select case_id from ready where not locked order by random() limit (select greatest(0, ceil(count(*) * ${share}::int / 100.0) - count(*) filter (where locked))::int from ready))
    update studio_test_cases set locked = true, revision = revision + 1 where org_id = ${tx.orgId} and set_id = ${setId} and case_id = any(array(select case_id from more)) returning case_id`
  return rows.length
}
