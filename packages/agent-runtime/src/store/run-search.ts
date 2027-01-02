/** Runs as people look for them (CNS-3): by the key of the case or a number in another system, with whom they wait for, and the names that ids stand for. */
import { FOR_MORNING, IN_LINE, TRIES_AGAIN } from '../contracts/index.ts'
import { spelled } from '../ledger/key.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { ReleaseState } from './releases.ts'
import { runsOfId, runsThatFit } from './run-filter.ts'
import type { RunFilter, RunState } from './runs.ts'

export interface RunSearch extends Omit<RunFilter, 'ids'> {
  /** The beginning of the key of a case or of what a run is about, in any letters. Or as a whole: a number of one of its actions (`numbers_of`), or the id of a run, an action or a read. */
  text: string
}

/**
 * The ids of the runs that fit, the newest first. Each of the ways gives only its newest: for a text with which all cases begin,
 * PostgreSQL then walks from the newest run back until the page is full, and does not gather and sort all that ever were. In the numbers of the actions it
 * walks by the ids of the runs, which are in the order of time, so that the number of a customer with 10,000 actions is as quick.
 */
export async function searchRuns(tx: AreaTx, search: RunSearch): Promise<string[]> {
  const fit = runsThatFit(tx, search)
  const key = spelled(search.text)
  const newest = partOf(tx)`order by r.created_at desc, r.id desc limit ${pageSize(search.limit)}`
  const rows = await sqlOf(tx)<{ id: string }>`
    with found as (
      (select r.id, r.created_at from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
        where r.area_id = ${tx.area} and c.search_key ^@ lower(${key}) ${fit} ${newest})
      union
      (select r.id, r.created_at from runs r where r.area_id = ${tx.area} and r.search_subject ^@ lower(${key}) ${fit} ${newest})
      union
      (select distinct on (n.run_id) r.id, r.created_at from action_numbers n join runs r on r.area_id = n.area_id and r.id = n.run_id
        where n.area_id = ${tx.area} and n.number = number_to_find(${search.text}) ${fit} order by n.run_id desc limit ${pageSize(search.limit)})
      union
      (select r.id, r.created_at from runs r where r.area_id = ${tx.area} and r.id in (${runsOfId(tx, key)}) ${fit})
    )
    select r.id from found r ${newest}`
  return rows.map(({ id }) => id)
}

/** How many events and workers are named for one run: a loop can wait for thousands. */
const MOST_NAMED = 10

/** Whom or what a run waits for now. */
export interface RunWaitsFor {
  runId: string
  /** `time`: a step that goes on by itself. `worker`: no action worker is there that can take a call. `agent`: one of another platform has a task of the run, and is not done. `file`: the pages of one of its files are read. `stop`: somebody has stopped or paused what comes next. `connection`: the system refuses its sign-in, or the settings do not have it. `model`: its vendor takes only so many questions in a minute, and others stand before this one. */
  about: 'approval' | 'question' | 'event' | 'time' | 'worker' | 'agent' | 'connection' | 'file' | 'stop' | 'model'
  /** Of an event, a time and a model, the key of the step. Of an agent, our number of the task. */
  id: string
  /** The role that was asked, or null when an approver asked somebody back. */
  role: string | null
  /** Asked too, because nobody answered before the deadline. */
  standIn: string | null
  /** The ids of the persons who were asked in place of a role. */
  people: string[]
  /** Of an event its id, of a worker the connection, of an agent its name on its card, of a connection and a file its name, of a stop the id of what it covers. */
  name: string | null
  /** Of an event which one of them, of a worker the function, of an agent the connection, of a connection that is not there the kind that it has to have, of a stop what it covers. Of a time the code of the outcome after which the call is made again then, such as `in_use`, or `not_at_this_hour` when something is ready and nobody is to be disturbed now, and null where the package names the time. Null also when the area hides the key of the event, or it is too long. */
  key: string | null
  since: Date
  /** When it is over without an answer. Of a time: when the step goes on. Of a stop: when it ends by itself. Null: only the end of the run ends it. */
  until: Date | null
  /** Of a file: so many of its pages are read, of so many that the run needs. */
  pages: { read: number; of: number } | null
}

/**
 * What is open for these runs, the oldest first. Of the steps of a run that wait for a time, only the one that goes on first. For a read and
 * an action, a run waits until a worker is there and asks then (`wanted`). A step of the kind `code` asks at once, and its run goes to sleep
 * (`signal_due`) when no worker takes it.
 */
export async function listWaitsFor(tx: AreaTx, runIds: readonly string[]): Promise<RunWaitsFor[]> {
  if (runIds.length === 0) return []
  const ids = JSON.stringify(runIds)
  const rows = await sqlOf(tx)<Omit<RunWaitsFor, 'people' | 'pages'> & { people: string; read: number | null; of: number | null }>`
    with asked as (select id from runs where area_id = ${tx.area} and ended_at is null and id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))),
    outside as (
      select *, row_number() over (partition by run_id, about order by since, id) as place from (
        select run_id, 'event' as about, step as id, event as name, case when key like 'sha256:%' or key like 'hidden:%' then null else key end as key, created_at as since, until, null::int as read, null::int as of
          from event_waits where area_id = ${tx.area} and run_id in (select id from asked)
        union all
        select run_id, 'worker', id, connection, function, asked_at, begin_by, null, null from worker_calls where area_id = ${tx.area} and (state = 'wanted' or (state = 'waiting' and signal_due)) and run_id in (select id from asked)
        union all
        select t.run_id, 'agent', t.id, t.agent, t.connection, t.changed_at, t.ends_at, null, null from a2a_talks t where t.area_id = ${tx.area} and t.state = 'at_work' and t.run_id in (select id from asked)
          and exists (select 1 from a2a_waits w where w.area_id = t.area_id and w.talk_id = t.id and w.told_at is null)
        union all
        (select distinct on (run_id, connection) run_id, 'connection', id, connection, case when is_missing then kind end, since, null::timestamptz, null, null
          from connection_waits where area_id = ${tx.area} and told_at is null and run_id in (select id from asked) order by run_id, connection, since, id)
        union all
        (select distinct on (w.run_id, w.file_id) w.run_id, 'file', w.file_id, coalesce(f.name, q.name), null, w.asked_at, null::timestamptz,
          (select count(*)::int from read_pages p where p.area_id = w.area_id and p.file_id = w.file_id and p.state <> 'reading' and p.page = any(w.pages)), cardinality(w.pages)
          from page_waits w left join files f on f.area_id = w.area_id and f.id = w.file_id left join question_files q on q.area_id = w.area_id and q.id = w.file_id
          where w.area_id = ${tx.area} and w.told_at is null and w.run_id in (select id from asked) order by w.run_id, w.file_id, w.asked_at, w.id)
        union all
        (select distinct on (w.run_id, w.stop_id) w.run_id, 'stop', w.stop_id, nullif(s.target, ''), s.covers, w.since, s.until, null::int, null::int
          from stopped_runs w join stops s on s.id = w.stop_id and (s.ended_at is null or s.old_releases is not null) where w.area_id = ${tx.area} and w.told_at is null and w.run_id in (select id from asked) order by w.run_id, w.stop_id, w.since)
        union all
        -- it comes back for its turn again and again, and each time is a wait of its own
        (select distinct on (w.run_id) w.run_id, 'model', substr(w.signal_name, length(${IN_LINE}::text) + 1), null, null,
            (select min(before.opened_at) from agent_engine.waits before where before.run_id = w.run_id and before.signal_name = w.signal_name), null::timestamptz, null::int, null::int
          from agent_engine.waits w where w.outcome is null and starts_with(w.signal_name, ${IN_LINE}) and w.run_id in (select id from asked) order by w.run_id, w.opened_at)
        union all
        -- what is ready goes out at another hour. It asks again when an administrator changes the rule, and each time is a wait of its own
        (select distinct on (w.run_id) w.run_id, 'time', substr(w.signal_name, length(${FOR_MORNING}::text) + 1), null, 'not_at_this_hour',
            (select min(before.opened_at) from agent_engine.waits before where before.run_id = w.run_id and before.signal_name = w.signal_name), w.until, null::int, null::int
          from agent_engine.waits w where w.outcome is null and starts_with(w.signal_name, ${FOR_MORNING}) and w.run_id in (select id from asked) order by w.run_id, w.until, w.signal_name)
        union all
        -- what an agent asks for, and its system takes it later: each time that it tries again is a wait of its own
        (select distinct on (w.run_id) w.run_id, 'time', substr(w.signal_name, length(${TRIES_AGAIN}::text) + length(split_part(w.signal_name, ':', 2)) + 2), null, split_part(w.signal_name, ':', 2),
            (select min(before.opened_at) from agent_engine.waits before where before.run_id = w.run_id and before.signal_name = w.signal_name), w.until, null::int, null::int
          from agent_engine.waits w where w.outcome is null and starts_with(w.signal_name, ${TRIES_AGAIN}) and w.run_id in (select id from asked) order by w.run_id, w.until, w.signal_name)
      ) one
    )
    -- a yes for a later time was said, or a decision that can be taken back for some seconds: it waits for that time and for no person
    select run_id as "runId", case when coalesce(goes_at, counts_at) is null then 'approval' else 'time' end as about, id, case when coalesce(goes_at, counts_at) is null then role end as role, case when stand_in_asked_at is not null and coalesce(goes_at, counts_at) is null then stand_in_role end as "standIn", '[]' as people,
        null as name, null as key, created_at as since, coalesce(goes_at, counts_at, ends_at) as until, null::int as read, null::int as of
      from approvals where area_id = ${tx.area} and state = 'open' and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))
    union all
    select run_id, 'question', id, role, case when stand_in_asked_at is null then null else stand_in_role end, to_jsonb(coalesce(to_people, '{}'))::text, null, null, created_at, ends_at, null, null
      from questions where area_id = ${tx.area} and state = 'open' and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))
    union all
    select run_id, about, id, null, null, '[]', name, key, since, until, read, of from outside where place <= ${MOST_NAMED}
    union all
    (select distinct on (run_id) run_id, 'time', key, null, null, '[]', null, waits_because, started_at, waits_until, null, null
      from run_steps where area_id = ${tx.area} and ended_at is null and state = 'waiting' and waits_until is not null and run_id in (select id from asked)
      order by run_id, waits_until, key)
    order by since, id`
  return rows.map(({ read, of, ...row }) => ({ ...row, people: JSON.parse(row.people) as string[], pages: read === null || of === null ? null : { read, of } }))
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
  /** The runs that this one started, the oldest first. At most 200: of more, those that are not done stand first, because they are what somebody looks for. */
  children: Array<{ id: string; package: string; workflow: string; subject: string | null; state: RunState; /** The key of the step there that started it, or that of the call of an agent. Null for a run of long ago. */ step: string | null }>
  /** So many that it started are not in `children`. */
  moreChildren: number
}

const MOST_CHILDREN = 200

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
    select l.version, l.digest, l.state, r.event_count as events, c.data_key_destroyed_at is not null or r.values_deleted_at is not null as values_deleted, r.record_deleted_by is not null as record_deleted,
      (select at from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.number = r.event_count) as last_event_at
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.id = ${runId}`)
  if (!row) return null
  const children = all(await sqlOf(tx)<RunFacts['children'][number] & { all: number }>`
    select id, package, workflow, subject, state, parent_step as step, "all" from (
      select *, count(*) over ()::int as "all", row_number() over (order by state = 'done', created_at, id) as place from runs where area_id = ${tx.area} and parent_run_id = ${runId}
    ) r where place <= ${MOST_CHILDREN} order by "all" > ${MOST_CHILDREN} and state = 'done', created_at, id`)
  return {
    release: { version: row.version, digest: row.digest, state: row.state },
    events: row.events,
    lastEventAt: row.last_event_at,
    valuesDeleted: row.values_deleted,
    recordDeleted: row.record_deleted,
    children: children.map(({ all: _, ...child }) => child),
    moreChildren: (children[0]?.all ?? 0) - children.length,
  }
}

/**
 * The names of people and of access keys, as colleagues read them: behind the name of a person whose name somebody else has too stands the address
 * (`shown_name` of the database). One that is not there any more is left out.
 */
export async function namesOfIds(tx: AreaTx, ids: { people?: readonly string[]; keys?: readonly string[] }): Promise<{ people: Record<string, string>; keys: Record<string, string> }> {
  const sql = sqlOf(tx)
  const people = ids.people?.length ? await sql<{ id: string; name: string }>`select p.id, shown_name(p) as name from people p where p.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids.people)}::text::jsonb)))` : []
  const keys = ids.keys?.length ? await sql<{ id: string; name: string }>`select id, name from access_keys where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids.keys)}::text::jsonb)))` : []
  // an id comes from a request, too, and nobody is called "constructor"
  const named = (rows: ReadonlyArray<{ id: string; name: string }>): Record<string, string> => Object.assign(Object.create(null) as Record<string, string>, Object.fromEntries(rows.map(({ id, name }) => [id, name])))
  return { people: named(people), keys: named(keys) }
}
