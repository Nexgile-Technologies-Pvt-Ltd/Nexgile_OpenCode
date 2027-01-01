/** Test sets out of real runs in the database (EVA-6; migration 0652_studio_sets_of_runs.sql). Every function runs in the caller's organisation transaction. */
import type { SavedCase } from '@nexgile/agent-spec/make-tests'
import type { OrgTx } from '@nexgile/db'
import type { StudioSetOfRuns, StudioSetPart, StudioSetTests, StudioTestCase } from '@nexgile/platform-client'
import { textList } from '../../lists.ts'
import type { SentSet } from '../store.ts'
import type { CaseHere, ChangedCase } from './merge.ts'
import type { RunOfSet } from './tasks.ts'

type Fields = Record<string, unknown>
const parsed = (text: string): Fields => JSON.parse(text) as Fields

// ── what a Runtime sends ─────────────────────────────────────────────────────

export interface ArrivingSet {
  id: string
  projectId: string
  runtimeId: string
  isWhole: boolean
}
/** A set that a Runtime sends, or has sent. The copy that a branch has is none of it. */
export async function findSent(tx: OrgTx, sentId: string): Promise<ArrivingSet | null> {
  const [row] = await tx.named('studio.set_runs.sent')<ArrivingSet>`
    select id, project_id as "projectId", sent->>'runtimeId' as "runtimeId", is_whole as "isWhole" from studio_test_sets where org_id = ${tx.orgId} and sent_id = ${sentId}`
  return row ?? null
}

export async function runtimeName(tx: OrgTx, id: string): Promise<string | null> {
  const [row] = await tx.named('studio.set_runs.runtime')<{ name: string }>`select name from studio_runtimes where org_id = ${tx.orgId} and id = ${id}`
  return row?.name ?? null
}

export async function beginSent(tx: OrgTx, projectId: string, set: { id: string; sentId: string; title: string; package: string; secret: string; sent: SentSet; at: Date }): Promise<void> {
  await tx.named('studio.set_runs.begin')`
    insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, secret, sent_id, sent, is_whole, created_at, updated_at)
    values (${set.id}, ${tx.orgId}, ${projectId}, ${set.title}, 'runs', ${set.package}, ${set.secret}, ${set.sentId}, ${JSON.stringify(set.sent)}::text::json, false, ${set.at}, ${set.at})`
}

export async function finishSent(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('studio.set_runs.finish')`update studio_test_sets set is_whole = true, created_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id} and not is_whole`
}

/** Of a project, those whose other parts have not come for a long time: the Runtime is gone, or its people deleted the set there. */
export async function dropUnfinished(tx: OrgTx, projectId: string, before: Date): Promise<void> {
  await tx.named('studio.set_runs.unfinished')`delete from studio_test_sets where org_id = ${tx.orgId} and project_id = ${projectId} and not is_whole and updated_at < ${before}`
}

// ── on the way into the project ──────────────────────────────────────────────

export type RunCounts = StudioSetOfRuns['counts'] & { setId: string }
export function countRuns(tx: OrgTx, projectId: string): Promise<RunCounts[]> {
  return tx.named('studio.set_runs.count')<RunCounts>`
    select c.set_id as "setId", count(*) filter (where c.state = 'open')::int as "toLookAt", count(*) filter (where c.state = 'ready' and c.waits)::int as decided,
      count(*) filter (where c.state = 'ready' and not c.waits and c.path is null)::int as rows, count(*) filter (where c.path is not null)::int as files, count(*) filter (where c.state = 'left_out')::int as "leftOut"
    from studio_test_cases c join studio_test_sets s on s.org_id = c.org_id and s.id = c.set_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and s.tests_kind = 'runs' group by c.set_id`
}

/** Holds the set until the end of the transaction. */
export async function holdSet(tx: OrgTx, projectId: string, id: string): Promise<void> {
  await tx.named('studio.set_runs.hold')`select 1 from studio_test_sets where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} for update`
}

export async function setAsked(tx: OrgTx, id: string, asked: { for: StudioSetPart; userId: string; at: Date } | null): Promise<void> {
  await tx.named('studio.set_runs.ask')`
    update studio_test_sets set asked_for = ${asked?.for ?? null}, asked_by = ${asked?.userId ?? null}, asked_at = ${asked?.at ?? null}, updated_at = coalesce(${asked?.at ?? null}, updated_at) where org_id = ${tx.orgId} and id = ${id}`
}
export async function setAnswered(tx: OrgTx, id: string, to: { how: 'accepted' | 'declined'; userId: string; at: Date; cases: number; version: number | null }): Promise<void> {
  await tx.named('studio.set_runs.answer')`
    update studio_test_sets set asked_for = null, asked_by = null, asked_at = null, answered = ${to.how}, answered_by = ${to.userId}, answered_at = ${to.at}, answered_cases = ${to.cases}, answered_version = ${to.version}, updated_at = ${to.at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export interface DecidedRun extends RunOfSet {
  revision: number
  locked: boolean
  said: Fields
}
/** The decided runs of a set that nobody has taken into the project yet, with everything that went in. */
export async function waitingRuns(tx: OrgTx, setId: string): Promise<DecidedRun[]> {
  const rows = await tx.named('studio.set_runs.waiting')<{ id: string; revision: number; locked: boolean; test: string; input: string; right: string; said: string }>`
    select case_id as id, revision, locked, (run->'test')::text as test, input::text as input, right_answer::text as right, (said->0->'decision')::text as said
    from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and state = 'ready' and waits order by case_id`
  return rows.map(({ test, input, right, said, ...row }) => ({ ...row, test: { input: parsed(input), ...parsed(test) }, right: parsed(right), said: parsed(said) }))
}
/** These runs with everything that went in. */
export async function runsWithTests(tx: OrgTx, setId: string, ids: readonly string[]): Promise<RunOfSet[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('studio.set_runs.tests')<{ id: string; test: string; right: string | null }>`
    select case_id as id, (run->'test')::text as test, right_answer::text as right from studio_test_cases where org_id = ${tx.orgId} and set_id = ${setId} and case_id = any(${textList(tx, ids)}) and run is not null`
  return rows.map(({ id, test, right }) => ({ id, test: parsed(test), right: right === null ? null : parsed(right) }))
}

/** They are tests of the project from now on: as rows of their set, or as these files of the package. */
export async function takeRuns(tx: OrgTx, setId: string, cases: ReadonlyArray<{ id: string; path: string | null }>): Promise<void> {
  await tx.named('studio.set_runs.take')`
    update studio_test_cases c set waits = false, path = r.path, last_tests = null, revision = c.revision + 1 from jsonb_to_recordset((${{ rows: cases.map(({ id, path }) => ({ id, path })) }}::jsonb)->'rows') as r(id text, path text)
    where c.org_id = ${tx.orgId} and c.set_id = ${setId} and c.case_id = r.id and c.state = 'ready' and c.waits`
}

// ── a set as a file ──────────────────────────────────────────────────────────

interface RawSaved extends Pick<StudioTestCase, 'id' | 'state' | 'because' | 'locked' | 'revision' | 'day' | 'note'> {
  input: string
  start: string | null
  said: string
  right: string | null
  who: SavedCase['who']
  decidedBy: string | null
  decidedAt: Date | null
  run: string | null
  path: string | null
}
/** Every case of a set as a file has it. `withLocked` false: without the locked ones. */
export async function savedCases(tx: OrgTx, set: { id: string; tests: StudioSetTests }, withLocked: boolean): Promise<CaseHere[]> {
  const rows = await tx.named('studio.set_runs.saved')<RawSaved>`
    select c.case_id as id, c.state, c.because, c.locked, c.revision, to_char(c.day, 'YYYY-MM-DD') as day, c.note, c.input::text as input, c.start::text as start, c.said::text as said, c.right_answer::text as right, c.who_was_right as who,
      u.display_name as "decidedBy", c.decided_at as "decidedAt", c.run::text as run, c.path
    from studio_test_cases c left join users u on u.id = c.decided_by where c.org_id = ${tx.orgId} and c.set_id = ${set.id} and (${withLocked} or not c.locked) order by c.case_id`
  return rows.map(({ revision, path, input: shown, start, said, right, decidedBy, decidedAt, run: ran, id, state, because, locked, day, note, who }) => {
    const run = ran === null ? null : (JSON.parse(ran) as NonNullable<SavedCase['run']>)
    const { input = parsed(shown), ...test } = (run?.test ?? {}) as Fields
    const one = {
      nexgile_case: 1, id, tests: set.tests, state, because, locked, input, start: start === null ? null : parsed(start), day, said: JSON.parse(said) as unknown, right: right === null ? null : parsed(right), who, note,
      decided_by: decidedBy, decided_at: decidedAt?.toISOString() ?? null, run: run && { ...run, test },
    }
    return { one: one as unknown as SavedCase, revision, path }
  })
}

/** What a file changes in cases that are here. `shown` gives what a page shows of the input, and the run as it is stored. */
export async function changeCases(tx: OrgTx, setId: string, cases: ReadonlyArray<ChangedCase & { shown: { input: Fields; run: Fields | null } }>, by: { userId: string; at: Date }): Promise<number> {
  let changed = 0
  for (const { one, revision, isMark, shown } of cases) {
    const rows = await tx.named('studio.set_runs.change')`
      update studio_test_cases set state = ${one.state}, because = ${one.because}, locked = ${one.locked}, input = ${JSON.stringify(shown.input)}::text::json, run = ${shown.run && JSON.stringify(shown.run)}::text::json,
        right_answer = ${one.right && JSON.stringify(one.right)}::text::json, who_was_right = ${one.who}, note = ${one.note}, last_tests = null, revision = revision + 1,
        decided_by = case when ${isMark} then ${by.userId}::uuid else decided_by end, decided_at = case when ${isMark} then ${by.at}::timestamptz else decided_at end
      where org_id = ${tx.orgId} and set_id = ${setId} and case_id = ${one.id} and revision = ${revision} returning case_id`
    changed += rows.length
  }
  return changed
}
