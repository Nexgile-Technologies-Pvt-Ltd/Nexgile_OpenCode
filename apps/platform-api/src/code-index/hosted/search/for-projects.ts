/**
 * The code of a Specs project, searched in the platform's own index where it has one, and in the project's machine for the rest (WIS-1,
 * docs/cloud/code-index-on-the-platform.md). For whoever asks nothing changes, except that a machine that sleeps, or still reads a repository for the first time,
 * is no longer in the way.
 *
 * - A project may say of a repository which folders count, which come first, or in which code page it is written. The platform's index knows nothing of that, so such a
 *   repository is asked at the machine alone.
 * - While the machine runs, it is asked for what a push of a moment ago has changed, and for what is open there: the agent may have changed that itself.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodebaseSearchHit } from '@nexgile/shared/codebase-index'
import { CODE_READING_LIMITS, type CodeReadingSearchHit } from '@nexgile/shared/protocol'
import type { AppDeps } from '../../../http/deps.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { searchHits, searchReading, type SearchedCode, type SearchedRepository } from '../../reading.ts'
import type { Answer } from './service.ts'

export type ProjectCodeDeps = Pick<AppDeps, 'db' | 'runnerCalls' | 'hostedCode'>

/** What the platform has of a repository of the project. */
export interface PlatformHas {
  /** No push came that is not in it. */
  isCurrent: boolean
  /** It can say who calls something. */
  hasGraph: boolean
}

/** Those of the repositories whose index on the platform says what the project's machine would say. */
async function platformIndexes(tx: OrgTx, projectId: string, repositoryIds: readonly string[]): Promise<Map<string, PlatformHas>> {
  const rows = await tx.named('hosted_code.for_project')<{ id: string } & PlatformHas>`
    select h.repository_id::text as id, h.wanted_at is null and h.building_at is null as "isCurrent",
      exists (select 1 from hosted_code_files g where g.org_id = h.org_id and g.repository_id = h.repository_id and g.kind = 'graph' and g.object_id is not null) as "hasGraph"
    from hosted_code_indexes h join hosted_code_files f on f.org_id = h.org_id and f.repository_id = h.repository_id and f.kind = 'index' and f.object_id is not null
    where h.org_id = ${tx.orgId} and h.repository_id = any(${`{${repositoryIds.join(',')}}`}::uuid[]) and not exists (
      select 1 from spec_project_repositories c where c.org_id = h.org_id and c.project_id = ${projectId} and c.git_repository_id = h.repository_id
        and (c.code_folders <> '[]' or c.code_page is not null or (c.code_areas <> '[]' and f.files < f.files_total)))`
  return new Map(rows.map(({ id, ...has }) => [id, has]))
}

export async function platformHas(deps: Pick<ProjectCodeDeps, 'db' | 'hostedCode'>, asked: { orgId: string; projectId: string; repositoryIds: readonly string[] }): Promise<Map<string, PlatformHas>> {
  if (!deps.hostedCode.isOn(asked.orgId) || asked.repositoryIds.length === 0) return new Map()
  return deps.db.withOrg(asked.orgId, (tx) => platformIndexes(tx, asked.projectId, asked.repositoryIds), { name: 'hosted_code.for_project' })
}

export interface ProjectCodeQuestion {
  orgId: string
  projectId: string
  userId: string
  /** The machine of the project that runs now; null: none does, and none is started. */
  workspaceId: string | null
  /** The repositories that the person may read. */
  repositoryIds: readonly string[]
  /** Those that are open in the machine. */
  openIds?: readonly string[]
  query: string
  session: string
  /** How long the machine may read repositories for the first time. */
  waitMs: number
}

export interface ProjectCodeFound extends SearchedCode {
  /** What the machine had to do with it; `repositoryIds`: those that only it could have searched. */
  machine: { state: 'answered' | 'not_needed' | 'asleep' | 'no_answer'; repositoryIds: string[] }
}

/** The platform has it on a disk or fetches it: a search page does not wait longer. */
const PLATFORM_WAIT_MS = 5_000
/** After the machine had its time. */
const PLATFORM_AFTER_MS = 2_000
const NO_ANSWER = "the agent's workspace did not answer"

export async function searchProjectCode(deps: ProjectCodeDeps, asked: ProjectCodeQuestion): Promise<ProjectCodeFound> {
  const { orgId, userId, query, workspaceId } = asked
  const ids = asked.repositoryIds.slice(0, CODE_READING_LIMITS.searchRepositories)
  const has = await platformHas(deps, { ...asked, repositoryIds: ids })
  const open = new Set(asked.openIds)
  const started = performance.now()
  const found: ProjectCodeFound = { words: 0, hits: [], repositories: new Map(), machine: { state: 'not_needed', repositoryIds: [] } }
  const lists: CodeReadingSearchHit[][] = []
  const left = () => ids.filter((id) => found.repositories.get(id.toLowerCase())?.state !== 'searched')

  /** Asks the platform for these; those that it could not answer for are left. */
  const askPlatform = async (repositoryIds: string[], waitMs: number) => {
    if (repositoryIds.length === 0) return
    const maxHitsEach = ids.length <= 3 ? CODE_READING_LIMITS.searchHitsFew : CODE_READING_LIMITS.searchHitsPerRepository
    const answer = await deps.hostedCode.words({ orgId, userId }, { query, repositoryIds, maxHitsEach, waitMs })
    found.words = Math.max(found.words, answer.words)
    lists.push(searchHits(answer.hits, (id) => id))
    // Without a word that can be looked for, all have been searched
    const missed = new Set(answer.problem ? repositoryIds : answer.notSearched.map((r) => r.id))
    for (const id of repositoryIds) if (!missed.has(id)) found.repositories.set(id.toLowerCase(), repositoryOf(answer, id))
  }

  await askPlatform(ids.filter((id) => has.has(id) && (workspaceId === null || (has.get(id)!.isCurrent && !open.has(id)))), PLATFORM_WAIT_MS)
  const rest = left()
  if (rest.length === 0) return finished(found, lists)
  found.machine = { state: 'asleep', repositoryIds: rest }
  if (workspaceId === null) return finished(found, lists)
  const spent = has.size > 0 ? performance.now() - started : 0
  let refused: RunnerCallError | null = null
  try {
    const machine = await searchReading(deps, { orgId, workspaceId, userId, repositoryIds: rest, query, session: asked.session, waitMs: Math.max(0, Math.round(asked.waitMs - spent)) })
    found.words = Math.max(found.words, machine.words)
    lists.push(machine.hits)
    for (const [id, repository] of machine.repositories) found.repositories.set(id, repository)
    found.machine.state = 'answered'
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    refused = err
    found.machine.state = 'no_answer'
  }
  // What the machine could not say, the platform may know as it was before the last push
  await askPlatform(left().filter((id) => has.has(id)), PLATFORM_AFTER_MS)
  if (refused && found.repositories.size === 0) throw refused
  found.machine.repositoryIds = left()
  if (refused) for (const id of left()) found.repositories.set(id.toLowerCase(), { state: 'not_searched', open: open.has(id), commit: null, indexedAt: null, partly: false, reason: NO_ANSWER })
  return finished(found, lists)
}

/** The repositories of the project with these names, by the name as it was asked for. */
async function projectRepositories(tx: OrgTx, projectId: string, names: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('hosted_code.project_names')<{ id: string; name: string }>`
    select r.id::text as id, lower(r.full_name) as name from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null order by c.created_at desc, c.id desc`
  const byName = new Map(rows.map((r) => [r.name, r.id]))
  return new Map(names.flatMap((name) => (byName.has(name.toLowerCase()) ? [[name, byName.get(name.toLowerCase())!] as const] : [])))
}

/**
 * Whole passages of the project's repositories `names`, as a prompt takes them (`code-index/search.ts`), by the repository's name; one that the platform cannot answer
 * for is missing. `userId` null: a job without a person, whose repositories were chosen for it before.
 */
export async function projectPassages(
  deps: Pick<ProjectCodeDeps, 'db' | 'hostedCode'>,
  asked: { orgId: string; projectId: string; userId: string | null; names: readonly string[]; query: string; maxHits: number; maxChars: number },
): Promise<Map<string, CodebaseSearchHit[]>> {
  const { orgId, projectId, userId, query, maxHits, maxChars } = asked
  if (!deps.hostedCode.isOn(orgId) || asked.names.length === 0) return new Map()
  const ids = await deps.db.withOrg(orgId, (tx) => projectRepositories(tx, projectId, asked.names), { name: 'hosted_code.project_names' })
  const has = await platformHas(deps, { orgId, projectId, repositoryIds: [...new Set(ids.values())] })
  if (has.size === 0) return new Map()
  const who = userId === null ? { orgId, userId, mayOpen: true as const } : { orgId, userId }
  const answer = await deps.hostedCode.words(who, { query, repositoryIds: [...has.keys()], maxHitsEach: maxHits, maxHits: maxHits * has.size, excerpt: null, maxChars, waitMs: PLATFORM_WAIT_MS })
  const missed = new Set(answer.problem ? has.keys() : answer.notSearched.map((r) => r.id))
  return new Map([...ids].flatMap(([name, id]) => (has.has(id) && !missed.has(id) ? [[name, answer.hits.filter((hit) => hit.repositoryId === id)] as const] : [])))
}

function repositoryOf(answer: Pick<Answer<unknown>, 'searched'>, id: string): SearchedRepository {
  const said = answer.searched.get(id)
  return { state: 'searched', open: false, commit: said?.commit ?? null, indexedAt: said?.builtAt ?? null, partly: said?.isPartly ?? false, reason: null }
}

function finished(found: ProjectCodeFound, lists: readonly CodeReadingSearchHit[][]): ProjectCodeFound {
  return { ...found, hits: lists.length === 1 ? lists[0]! : mergeHits(lists, CODE_READING_LIMITS.searchHits) }
}

/** The passages of several lists, each with its best first: most words first, and among as many words the lists take turns. Pure. */
export function mergeHits<H extends { matched: number }>(lists: readonly (readonly H[])[], max: number): H[] {
  const turn = new Map<string, number>()
  return lists
    .flatMap((list, l) =>
      list.map((hit) => {
        const key = `${l}:${hit.matched}`
        const at = turn.get(key) ?? 0
        turn.set(key, at + 1)
        return { hit, at, l }
      }),
    )
    .sort((a, b) => b.hit.matched - a.hit.matched || a.at - b.at || a.l - b.l)
    .slice(0, max)
    .map(({ hit }) => hit)
}
