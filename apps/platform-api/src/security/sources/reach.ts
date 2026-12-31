/**
 * Whether the program reaches a weak place (SCN-3): a hint beside a finding, from the scanner or from the code graph of a workspace. Nothing is hidden, closed or
 * put behind others because of it: what is not seen may be reached all the same, through a name that is made at run time, a file of settings or another program.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodeReachRequest, CodeReachStart } from '@nexgile/shared/protocol'
import { type Reach, reachAnswer } from '../../specs/impact/answer.ts'
import { inArea } from '../findings/rows.ts'
import { CODE_GRAPH } from '../findings/store.ts'
import { inParts } from '../findings/take.ts'
import type { SourcesEnv } from './env.ts'

export const REACH_LIMITS = {
  /** The code moves on: what was seen is looked at again after this. */
  againMs: 7 * 86_400_000,
  /** Repositories, and findings of one, in one round. The next one, five minutes later, takes the others. */
  repositories: 20,
  findings: 100,
  atOnce: 4,
  /** Of one question. A runner takes 25 s at most for an answer. */
  timeoutMs: 30_000,
  /** Ways that are shown, and their letters. */
  from: 8,
  chars: 200,
} as const

/** What a scanner says. One that sees the way outweighs one that sees none. */
export async function reachThere(tx: OrgTx, by: string, now: Date, said: ReadonlyArray<{ id: string; reach: 'reached' | 'not_seen' }>): Promise<void> {
  const best = new Map<string, 'reached' | 'not_seen'>()
  for (const { id, reach } of said) if (best.get(id) !== 'reached') best.set(id, reach)
  await inParts([...best].map(([id, reach]) => ({ id, reach })), (json) => tx.named('security.reach_there')`
    update security_findings f set reach = r.reach, reach_by = ${by.slice(0, 60)}, reach_from = null, reach_at = ${now} from jsonb_to_recordset(${json}::text::jsonb) as r(id uuid, reach text)
    where f.org_id = ${tx.orgId} and f.id = r.id and (f.reach is null or f.reach_by = ${by.slice(0, 60)} or (r.reach = 'reached' and f.reach = 'not_seen'))`)
}

type Said = 'reached' | 'not_seen' | null
interface Seen {
  reach: Said
  from: string[]
}
const way = ({ name, file, line }: { name: string; file: string | null; line: number | null }): string => [name, file && `${file}${line ? `:${line}` : ''}`].filter(Boolean).join(' · ').slice(0, REACH_LIMITS.chars)
const ENTRY = new Set(['route', 'job', 'step'])

/**
 * Of the lines of a file: they are reached when the program uses them outside of its tests; how it is entered (a route, a job) is shown first. Lines that stand in
 * no routine run when their file does, and who runs a file from outside, no graph knows. Null: the graph cannot say.
 */
export function seenOf({ starts: [start], groups }: Reach): Seen {
  if (!start || start.state !== 'found') return { reach: null, from: [] }
  const itself = start.things.filter(({ what }) => ENTRY.has(what))
  const ways = [...itself, ...groups.routes.entries, ...groups.jobs.entries, ...groups.code.entries]
  if (ways.length > 0) return { reach: 'reached', from: [...new Set(ways.map(way))].slice(0, REACH_LIMITS.from) }
  return { reach: start.things.some(({ what }) => what === 'file') || start.direct > (start.tests ?? 0) ? null : 'not_seen', from: [] }
}

/** Of a package: it is reached when a file that is no test loads it. `isSure`: it is loaded by its own name in that ecosystem, so that none says something too. */
export function loadedOf(start: Reach['starts'][number] | undefined, isSure: boolean): Seen {
  if (!start || (start.state !== 'found' && start.state !== 'not_found')) return { reach: null, from: [] }
  if (start.direct > 0) return { reach: 'reached', from: start.things.slice(0, Math.min(start.direct, REACH_LIMITS.from)).map(({ file, line }) => way({ name: '', file, line })) }
  return { reach: isSure ? 'not_seen' : null, from: [] }
}

/** Packages of Python that are loaded by another name than the one they are installed with. */
const PYTHON: Readonly<Record<string, string[]>> = {
  pyyaml: ['yaml'], pillow: ['PIL'], beautifulsoup4: ['bs4'], 'scikit-learn': ['sklearn'], 'opencv-python': ['cv2'], 'python-dateutil': ['dateutil'], pyjwt: ['jwt'], 'python-jose': ['jose'], djangorestframework: ['rest_framework'],
  protobuf: ['google.protobuf'], pycryptodome: ['Crypto'], pyopenssl: ['OpenSSL'], 'python-multipart': ['multipart', 'python_multipart'], mysqlclient: ['MySQLdb'], 'psycopg2-binary': ['psycopg2'], gitpython: ['git'], pyzmq: ['zmq'],
  attrs: ['attr', 'attrs'], setuptools: ['setuptools', 'pkg_resources'], 'python-ldap': ['ldap'],
}

/** The names that code loads a package by, as far as they follow from its own. Null: they do not (Maven and Composer name a package and its code apart). */
export function importsOf({ ecosystem, name }: { ecosystem: string; name: string }): { start: Extract<CodeReachStart, { imports: string[] }>; isSure: boolean } | null {
  const inside = (imports: string[], sign: string, isSure: boolean) => ({ start: { imports, inside: sign }, isSure })
  switch (ecosystem) {
    case 'npm': return inside([name], '/', true)
    case 'golang': return inside([name], '/', true)
    case 'cargo': return inside([name.replaceAll('-', '_')], '::', true)
    case 'pypi': return inside(PYTHON[name.toLowerCase().replaceAll(/[._]/g, '-')] ?? [...new Set([name.toLowerCase().replaceAll(/[-.]/g, '_'), name.replaceAll('-', '.')])], '.', false)
    case 'gem': return inside([...new Set([name, name.replaceAll('-', '/')])], '/', false)
    case 'nuget': return inside([name], '.', false)
    default: return null
  }
}

interface ToLook {
  id: string
  path: string | null
  line: number | null
  endLine: number | null
  dependency: { ecosystem: string; name: string } | null
}

/**
 * Asks the code graph about the findings that no scanner said it of. Only a workspace that runs already with the repository is asked: a hint wakes none. Which
 * repositories come first is left to chance, so that some without an answer do not hold up the others. Answers how many findings were looked at.
 */
export async function lookAtReach(env: SourcesEnv, signal: AbortSignal): Promise<number> {
  const old = new Date(env.now() - REACH_LIMITS.againMs)
  const due = await env.db.system(
    'security.findings',
    (tx) => tx.named('security.reach_due')<{ orgId: string; repositoryId: string; fullName: string; workspaceId: string }>`
      select * from (select distinct on (f.org_id, f.repository_id) f.org_id as "orgId", f.repository_id as "repositoryId", r.full_name as "fullName", w.id as "workspaceId"
      from (select org_id, repository_id from security_findings where state in ('new', 'confirmed', 'in_repair') and ${inArea(tx, tx.fragment`area`)} and (reach_by is null or reach_by = ${CODE_GRAPH}) and (reach_at is null or reach_at < ${old}) group by org_id, repository_id) f
        join repositories r on r.org_id = f.org_id and r.id = f.repository_id and r.removed_at is null
        join workspace_repositories wr on wr.org_id = f.org_id and wr.repository_id = f.repository_id and wr.index_status ->> 'state' = 'ready' and not wr.reading
        join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id and w.state = 'running' and w.desired_state = 'running' and w.kind not in ('environment_build', 'code_index')
      order by f.org_id, f.repository_id, w.last_active_at desc nulls last, w.id) due order by random() limit ${REACH_LIMITS.repositories}`,
    { name: 'security.reach_due' },
  )
  let looked = 0
  for (const one of due) {
    if (signal.aborted) break
    if (!env.codeGraph.enabled(one.orgId)) continue
    try {
      looked += await lookIn(env, one, old, signal)
    } catch (error) {
      env.logger.info('The code graph was not asked about findings', { event: 'security.reach.no_answer', org_id: one.orgId, repository_id: one.repositoryId, error: error instanceof Error ? error.name : 'error' })
    }
  }
  return looked
}

async function lookIn(env: SourcesEnv, { orgId, repositoryId, fullName, workspaceId }: { orgId: string; repositoryId: string; fullName: string; workspaceId: string }, old: Date, signal: AbortSignal): Promise<number> {
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('security.reach_of')<ToLook>`
      select id, path, start_line as line, end_line as "endLine", case when dependency is null then null else jsonb_build_object('ecosystem', dependency ->> 'ecosystem', 'name', dependency ->> 'name') end as dependency
      from security_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state in ('new', 'confirmed', 'in_repair') and ${inArea(tx, tx.fragment`area`)} and (reach_by is null or reach_by = ${CODE_GRAPH}) and (reach_at is null or reach_at < ${old})
      order by severity_rank, opened_at desc, id limit ${REACH_LIMITS.findings}`,
    { name: 'security.reach_of' },
  )
  /** Null: there is no graph to ask, or it gave no answer. */
  const ask = async (starts: CodeReachStart[]): Promise<Reach | null> => {
    const answer = reachAnswer(await env.codeGraph.reach({ orgId, workspaceId }, { repository: fullName, starts }, REACH_LIMITS.timeoutMs), starts.length)
    return answer?.state === 'answered' ? answer : null
  }
  const found: Array<Seen & { id: string }> = []
  const nothing: Seen = { reach: null, from: [] }

  // one question for each place: an answer about several names only some of them for each way
  const places = rows.filter(({ dependency }) => !dependency)
  let isThere = true
  await Promise.all(Array.from({ length: REACH_LIMITS.atOnce }, async (_, first) => {
    for (let at = first; at < places.length && isThere && !signal.aborted; at += REACH_LIMITS.atOnce) {
      const { id, path, line, endLine } = places[at]!
      if (!path || !line) {
        found.push({ id, ...nothing })
        continue
      }
      const answer = await ask([{ file: path, from: line, to: Math.max(line, endLine ?? line) }])
      if (answer === null) isThere = false
      else if (answer.starts[0]!.state !== 'late') found.push({ id, ...seenOf(answer) })
    }
  }))

  const packages = [...Map.groupBy(rows.filter(({ dependency }) => dependency), ({ dependency }) => `${dependency!.ecosystem}:${dependency!.name}`).values()].map((of) => ({ of, by: importsOf(of[0]!.dependency!) }))
  for (const { of } of packages.filter(({ by }) => !by)) found.push(...of.map(({ id }) => ({ id, ...nothing })))
  const named = packages.filter(({ by }) => by)
  if (named.length > 0 && isThere && !signal.aborted) {
    // a runner of before does not know this question and refuses it: its next image does
    const answer = await ask(named.map(({ by }) => by!.start)).catch((error: unknown) => (/invalid_argument|imports|symbol or file/i.test(error instanceof Error ? error.message : '') ? null : Promise.reject(error)))
    for (const [at, { of, by }] of named.entries()) {
      const start = answer?.starts[at]
      if (start && start.state !== 'late') found.push(...of.map(({ id }) => ({ id, ...loadedOf(start, by!.isSure) })))
    }
  }

  const now = new Date(env.now())
  await env.db.withOrg(
    orgId,
    (tx) => inParts(found, (json) => tx.named('security.reach_seen')`
      update security_findings f set reach = r.reach, reach_by = ${CODE_GRAPH}, reach_from = case when jsonb_array_length(r."from") = 0 then null else r."from" end, reach_at = ${now}
      from jsonb_to_recordset(${json}::text::jsonb) as r(id uuid, reach text, "from" jsonb) where f.org_id = ${tx.orgId} and f.id = r.id and (f.reach_by is null or f.reach_by = ${CODE_GRAPH})`),
    { name: 'security.reach_seen' },
  )
  return found.length
}

export type AskReach = (target: { orgId: string; workspaceId: string }, request: CodeReachRequest, timeoutMs: number) => Promise<unknown>
