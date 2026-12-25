/** Runs as people look for them (CNS-3): by the key of the case or a receipt, with whom they wait for, and the names that ids stand for. */
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { ReleaseState } from './releases.ts'
import type { RunState } from './runs.ts'

export interface RunSearch {
  /** The beginning of the key of a case in any letters, a whole receipt, or the id of a run. */
  text: string
  package?: string
  workflow?: string
  states?: readonly RunState[]
  /** The last run of the page before. */
  before?: { createdAt: Date; id: string }
  /** At most 200; 50 without it. */
  limit?: number
}

/** The ids of the runs that fit, the newest first. */
export async function searchRuns(tx: AreaTx, search: RunSearch): Promise<string[]> {
  const at = search.before?.createdAt ?? null
  const rows = await sqlOf(tx)<{ id: string }>`
    with found as (
      select r.id, r.created_at, r.package, r.workflow, r.state from cases c join runs r on r.area_id = c.area_id and r.case_id = c.id
        where c.area_id = ${tx.area} and c.search_key ^@ lower(${search.text})
      union
      select r.id, r.created_at, r.package, r.workflow, r.state from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id
        where a.area_id = ${tx.area} and a.receipt = ${search.text}
      union
      select id, created_at, package, workflow, state from runs where area_id = ${tx.area} and id = ${search.text}
    )
    select id from found
    where (${at}::timestamptz is null or (created_at, id) < (${at}::timestamptz, ${search.before?.id ?? ''}))
      and (${search.package ?? null}::text is null or package = ${search.package ?? null})
      and (${search.workflow ?? null}::text is null or workflow = ${search.workflow ?? null})
      and (${search.states ? search.states.join(',') : null}::text is null or state = any(string_to_array(${search.states?.join(',') ?? ''}, ',')))
    order by created_at desc, id desc limit ${pageSize(search.limit)}`
  return rows.map(({ id }) => id)
}

/** Whom a run waits for now. */
export interface RunWaitsFor {
  runId: string
  about: 'approval' | 'question'
  id: string
  /** The role that was asked, or null when an approver asked somebody back. */
  role: string | null
  /** Asked too, because nobody answered before the deadline. */
  standIn: string | null
  /** The ids of the persons who were asked in place of a role. */
  people: string[]
  since: Date
  /** When it is over without an answer. */
  until: Date
}

/** What is open for these runs, the oldest first. */
export async function listWaitsFor(tx: AreaTx, runIds: readonly string[]): Promise<RunWaitsFor[]> {
  if (runIds.length === 0) return []
  const ids = JSON.stringify(runIds)
  const rows = await sqlOf(tx)<Omit<RunWaitsFor, 'people'> & { people: string }>`
    select run_id as "runId", 'approval' as about, id, role, case when stand_in_asked_at is null then null else stand_in_role end as "standIn", '[]' as people, created_at as since, ends_at as until
      from approvals where area_id = ${tx.area} and state = 'open' and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))
    union all
    select run_id, 'question', id, role, case when stand_in_asked_at is null then null else stand_in_role end, to_jsonb(coalesce(to_people, '{}'))::text, created_at, ends_at
      from questions where area_id = ${tx.area} and state = 'open' and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))
    order by since, id`
  return rows.map((row) => ({ ...row, people: JSON.parse(row.people) as string[] }))
}

/** What somebody has to know of a run before they read its events. */
export interface RunFacts {
  release: { version: string; digest: string; state: ReleaseState }
  /** How many events there are. */
  events: number
  lastEventAt: Date | null
  /** The personal data of the case was deleted. */
  valuesDeleted: boolean
  /** The time for which the area keeps records was over, and the events are gone. */
  recordDeleted: boolean
  /** The runs that this one started, the oldest first. At most 200. */
  children: Array<{ id: string; package: string; workflow: string; state: RunState }>
}

export async function getRunFacts(tx: AreaTx, runId: string): Promise<RunFacts | null> {
  interface Raw {
    version: string
    digest: string
    state: ReleaseState
    events: number
    last_event_at: Date | null
    values_deleted: boolean
    record_deleted: boolean
  }
  const row = one(await sqlOf(tx)<Raw>`
    select l.version, l.digest, l.state, r.event_count as events, c.data_key_destroyed_at is not null as values_deleted, r.record_deleted_by is not null as record_deleted,
      (select at from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.number = r.event_count) as last_event_at
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.id = ${runId}`)
  if (!row) return null
  const children = await sqlOf(tx)<RunFacts['children'][number]>`
    select id, package, workflow, state from runs where area_id = ${tx.area} and parent_run_id = ${runId} order by created_at, id limit 200`
  return {
    release: { version: row.version, digest: row.digest, state: row.state },
    events: row.events,
    lastEventAt: row.last_event_at,
    valuesDeleted: row.values_deleted,
    recordDeleted: row.record_deleted,
    children: all(children),
  }
}

/** The names of people and of access keys. One that is not there any more is left out. */
export async function namesOfIds(tx: AreaTx, ids: { people?: readonly string[]; keys?: readonly string[] }): Promise<{ people: Record<string, string>; keys: Record<string, string> }> {
  const sql = sqlOf(tx)
  const people = ids.people?.length ? await sql<{ id: string; name: string }>`select id, name from people where id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids.people)}::text::jsonb)))` : []
  const keys = ids.keys?.length ? await sql<{ id: string; name: string }>`select id, name from access_keys where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids.keys)}::text::jsonb)))` : []
  const named = (rows: ReadonlyArray<{ id: string; name: string }>) => Object.fromEntries(rows.map(({ id, name }) => [id, name]))
  return { people: named(people), keys: named(keys) }
}
