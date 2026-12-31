/**
 * SWI-2 (#2272): the try of a connected document system with a real account: SharePoint, Google Drive, Notion and Confluence
 * (specs/connection-tries/plan.ts). `connectStep` is the first step of every system that is connected under Settings, Connections.
 */
import { CONNECTION_TRY_WRONGS, type KnowledgeConnectionKind, type TryPlace, type TryWrong } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { failed, lasted, type Look, numbersOf, passed, type TryAt, type TryPlan, type TryStep, waiting } from '../../specs/connection-tries/plan.ts'
import { overLimits, RUN_COUNTED, type Room } from '../sync-preview.ts'
import { ConnectionProblem } from './kinds.ts'
import { checkNow } from './service.ts'

const WRONGS: ReadonlySet<string> = new Set(CONNECTION_TRY_WRONGS)
/** A reason of ours as the page knows it; one that it does not know reads in general words. */
export const wrongOf = (code: string | null): TryWrong => (code !== null && WRONGS.has(code) ? (code as TryWrong) : code === 'sign_in' ? 'sign_in_ended' : 'other')

/** The connection is there, and the other system lets it in now. Of several, the newest that works counts. */
export const connectStep = (place: TryPlace & KnowledgeConnectionKind): TryStep => ({
  id: 'connect',
  async check(at) {
    const connections = at.deps.knowledgeConnections
    if (!connections.enabled(at.orgId)) return failed('switched_off')
    const ids = await at.read('connections', async (tx) => {
      const rows = await tx.named('specs.connection_tries.connections')<{ id: string }>`select id from knowledge_connections where org_id = ${at.orgId} and kind = ${place} order by created_at desc, id desc limit 5`
      return rows.map((r) => r.id)
    })
    let last: Look = waiting('no_connection')
    for (const id of ids) {
      const look = await lookAt(at, id)
      if (look.state === 'passed') return look
      if (last.state === 'waiting') last = look
    }
    return last
  },
})

/**
 * What is still missing may never come, because the other system lets the connection in no more or somebody paused it: then the step says that,
 * and not that one has to wait.
 */
export async function orNotLetIn(at: TryAt, place: TryPlace & KnowledgeConnectionKind, look: Look): Promise<Look> {
  if (look.state !== 'waiting') return look
  const connection = await connectStep(place).check!(at)
  return connection.state === 'failed' ? connection : look
}

async function lookAt(at: TryAt, id: string): Promise<Look> {
  try {
    const c = await checkNow(at.deps.knowledgeConnections, at.caller, id)
    const seen = { places: c.places.filter((p) => p.access !== 'none').length, rights_too_many: c.excessRights.length, own_account: c.ownAccount ? 1 : 0 }
    if (c.state === 'ok') return c.missingRights.length > 0 ? failed('rights_missing', { rights_missing: c.missingRights.length }) : passed(seen)
    return failed(c.state === 'expired' ? 'credential_expired' : wrongOf(c.lastErrorCode))
  } catch (err) {
    if (err instanceof ConnectionProblem) return failed(wrongOf(err.code))
    // somebody disconnected it a moment ago
    if (err instanceof ApiError) return err.code === 'conflict' ? failed('connection_paused') : err.code === 'not_found' ? waiting('no_connection') : failed('switched_off')
    throw err
  }
}

// ── folders ──────────────────────────────────────────────────────────────────

export type FolderPlace = Extract<TryPlace, 'sharepoint' | 'google_drive' | 'notion' | 'confluence_cloud' | 'confluence_datacenter'>

interface Runs {
  sources: number
  /** Files that the newest count found. */
  found: number
  copying: boolean
  copied: number
  leftOut: number
  seconds: number
  /** Why the newest run that ended did not work. */
  problem: string | null
  /** What the connection of the newest source says about itself. */
  connectionProblem: string | null
  /** What the newest count would copy, while nobody started it. */
  room: Room | null
  /** Of the runs after the first one that copied something. */
  changed: number
  gone: number
}

const runsOf = (at: TryAt, place: FolderPlace): Promise<Runs> =>
  at.read('runs', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.runs')<Runs>`
      with ours as (select s.id, s.state from knowledge_sources s join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id where s.org_id = ${at.orgId} and c.kind = ${place}),
        runs as (select r.*, not r.preview or r.confirmed_at is not null as is_copy from knowledge_sync_runs r join ours on ours.id = r.source_id where r.org_id = ${at.orgId} and r.started_at >= ${at.began}),
        firsts as (select distinct on (source_id) source_id, id, added, left_out, started_at, finished_at from runs where state = 'done' and is_copy order by source_id, started_at),
        later as (select r.* from runs r join firsts f on f.source_id = r.source_id and r.started_at > f.started_at where r.state = 'done')
      select (select count(distinct source_id)::int from runs) as sources,
        coalesce((select listed from runs order by started_at desc limit 1), 0)::int as found,
        exists (select 1 from runs where finished_at is null and is_copy) as copying,
        coalesce((select sum(added)::int from firsts), 0) as copied, coalesce((select sum(left_out)::int from firsts), 0) as "leftOut",
        coalesce((select max(extract(epoch from finished_at - started_at))::float8 from firsts), 0) as seconds,
        (select error_code from runs where finished_at is not null order by finished_at desc limit 1) as problem,
        (select c.last_error_code from knowledge_connections c join knowledge_sources s on s.org_id = c.org_id and s.connection_id = c.id
          where s.org_id = ${at.orgId} and s.id = (select source_id from runs order by started_at desc limit 1)) as "connectionProblem",
        (select found -> 'room' from runs where state = ${RUN_COUNTED} order by started_at desc limit 1) as room,
        coalesce((select sum(changed + added)::int from later), 0) as changed, coalesce((select sum(withdrawn)::int from later), 0) as gone`
    return row!
  })

/** The words of a run that ended (`SyncErrorCode`) that a connection has no word for. */
const RUN_PROBLEMS: Readonly<Record<string, TryWrong>> = {
  throttled: 'too_many_requests',
  unavailable: 'unreachable',
  place_gone: 'places_closed',
  source_paused: 'connection_paused',
  source_max_files: 'too_many_files',
  source_max_bytes: 'too_many_files',
  too_many_files: 'too_many_files',
  storage_full: 'project_full',
}
/** A run that was refused: the connection says why, and when it is well, the place alone was closed to it. */
const wrongOfRun = (code: string, connection: string | null): TryWrong => (code === 'unauthorized' ? (connection ? wrongOf(connection) : 'places_closed') : (RUN_PROBLEMS[code] ?? wrongOf(code)))

const chosen = async (at: TryAt, place: FolderPlace): Promise<Look> => {
  const runs = await runsOf(at, place)
  if (runs.sources === 0) return waiting('no_folder_chosen')
  if (runs.found > 0) return passed({ files: runs.found })
  return runs.problem ? failed(wrongOfRun(runs.problem, runs.connectionProblem)) : waiting('being_counted')
}

const copied = async (at: TryAt, place: FolderPlace): Promise<Look> => {
  const runs = await runsOf(at, place)
  if (runs.copied > 0) return passed({ files: runs.copied, left_out: runs.leftOut, ...lasted('took', runs.seconds) })
  if (runs.copying) return waiting('being_copied')
  if (runs.sources === 0) return waiting('no_folder_chosen')
  // Start is not offered for it
  if (runs.room && overLimits(runs.room, at.deps.config.knowledge, 'copied').length > 0) return failed('too_many_files', { files: runs.room.files })
  return runs.problem ? failed(wrongOfRun(runs.problem, runs.connectionProblem)) : waiting('not_copied_yet')
}

/** Who may open each file there was read. Nobody can say here whether it is right: that is the question after it. */
const readers = (at: TryAt, place: FolderPlace): Promise<Look> =>
  at.read('readers', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.readers')<{ named: number; everybody: number; closed: number }>`
      select count(*) filter (where f.access_state = 'mirrored')::int as named, count(*) filter (where f.access_state = 'open')::int as everybody, count(*) filter (where f.access_state = 'unknown')::int as closed
      from knowledge_files f join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
      where f.org_id = ${at.orgId} and c.kind = ${place} and f.status <> 'deleted' and f.created_at >= ${at.began}`
    const { named, everybody, closed } = row!
    if (named + everybody + closed === 0) return waiting('not_copied_yet')
    return named + everybody > 0 ? passed({ readers_named: named, readers_everybody: everybody, readers_unknown: closed }) : failed('nobody_may_read', { readers_unknown: closed })
  })

/** What a later copy has to show. When the newest one did not work, it says why it did not. */
const later = async (at: TryAt, place: FolderPlace, what: 'changed' | 'gone'): Promise<Look> => {
  const runs = await runsOf(at, place)
  if (runs[what] > 0) return passed({ files: runs[what] })
  if (runs.copied === 0) return waiting('not_copied_yet')
  return runs.problem ? failed(wrongOfRun(runs.problem, runs.connectionProblem)) : orNotLetIn(at, place, waiting(what === 'changed' ? 'nothing_changed_yet' : 'nothing_gone_yet'))
}

const plan = (place: FolderPlace, minutes: number, cost: TryPlan['cost'], needs: TryPlan['needs']): TryPlan => ({
  place, minutes, cost, needs,
  steps: [
    connectStep(place),
    { id: 'choose', check: (at) => chosen(at, place) },
    { id: 'copy', check: (at) => copied(at, place) },
    { id: 'readers', check: (at) => readers(at, place) },
    { id: 'same_people' },
    { id: 'change', check: (at) => later(at, place, 'changed') },
    { id: 'delete', check: (at) => later(at, place, 'gone') },
  ],
  numbers: async (tx, orgId, since) => {
    const [row] = await tx.named('specs.connection_tries.folder_numbers')`
      select sum(r.added + r.changed)::int as arrived, (sum(r.failed) + count(*) filter (where r.state = 'failed'))::int as failed,
        count(*) filter (where r.finished_at > r.started_at + interval '1 hour')::int as slow
      from knowledge_sync_runs r join knowledge_sources s on s.org_id = r.org_id and s.id = r.source_id join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
      where c.kind = ${place} and r.finished_at >= ${since} and (not r.preview or r.confirmed_at is not null) and (${orgId}::uuid is null or r.org_id = ${orgId}::uuid)`
    return numbersOf(row)
  },
})

export const FOLDER_TRIES: readonly TryPlan[] = [
  plan('sharepoint', 45, 'paid_plan', ['microsoft_tenant', 'microsoft_admin', 'made_up_files', 'second_person']),
  plan('google_drive', 45, 'paid_plan', ['google_workspace', 'google_admin', 'made_up_files', 'second_person']),
  plan('notion', 25, 'nothing', ['notion_workspace', 'made_up_files', 'other_member']),
  plan('confluence_cloud', 30, 'nothing', ['confluence_site', 'made_up_files', 'second_person']),
  plan('confluence_datacenter', 40, 'paid_plan', ['confluence_server', 'made_up_files', 'second_person']),
]
