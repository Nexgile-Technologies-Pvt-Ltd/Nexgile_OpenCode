/**
 * RPO-15 steps 1 and 2: the job `specs.forks.look` compares the code of one fork with its base (docs/specs/product-forks.md).
 *
 * - Both are read at the head of their default branch. The last commit that both have (history.ts) says for each file which
 *   side changed it since; without one the files are compared by path and content alone.
 * - The files are sorted by feature, and what no feature describes by folder (files.ts); what is only written differently is
 *   no difference (cells.ts). Nothing is asked of an agent: what is left waits until a person has it read (reading.ts).
 * - What the agent said before of the same files with the same content is taken over while it fits the feature's rules
 *   (fitting.ts), so a second comparison costs only what changed.
 * - The forks of a project are looked at one after another (`queueNextLook`): they are often on the same host, which limits
 *   calls. A list of files that is still being read, and a host that asks for a later try, make the look wait.
 *
 * Logs hold ids, codes and counts, never a path or a name.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { FORK_LIMITS, PROJECT_REPOSITORIES_MAX, type ForkError, type ForkFiles } from '@nexgile/platform-client'
import { isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'
import { codeLinesOf } from '@nexgile/spec-model/code-evidence'
import type { FeatureRule } from '@nexgile/spec-model/feature-rules'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { exclusionsOf, headCode, isCodeFile, readProject, unreadable, type CoverageEnv, type ProjectLinks } from '../design-docs/coverage.ts'
import { documentsAboutReleases } from '../design-docs/document-release.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'
import { comparedLines } from '../feature-rechecks/differences.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { renamesOf } from '../new-code/changes.ts'
import { compare, earlierFiles } from '../new-code/look.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { atMost, CODE_FILE_MAX_BYTES, READS_AT_ONCE } from '../rule-evidence/check.ts'
import { codeFileText } from '../rule-evidence/file-text.ts'
import { compareItems, type ReadBefore, type ReadPair, type ReadPairs, type Room, type Seen, type Sides, type StoredPair } from './cells.ts'
import { said, type ForkEvents } from './events.ts'
import { counterpartsOf, itemsOf, joined, likeness, namesakes, pairFiles, type CodeRules, type FeaturePlaces, type ForkFile, type TwoSides } from './files.ts'
import { stillFits, toldRules } from './fitting.ts'
import { commonHistory, type CommonHistory } from './history.ts'
import { deleteOthers, insertCells, lockForks, readCells, readComparison, readComparisons, readForks, readingCost, writeComparison, type CellRow, type ComparisonRow, type NewCell } from './store.ts'

export const FORK_LOOK_JOB = 'specs.forks.look'
/** The first list of a large repository's files takes some minutes, and the look waits for it. */
export const FORK_LOOK_ATTEMPTS = 60

export interface ForkLookEnv extends CoverageEnv, ForkEvents {
  /** The kill switch `specs.product_forks` for an organisation. */
  forksEnabled: (orgId: string) => boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a comparison of a fork is queued in the transaction of the change only')
    },
  }),
)

/** Has the next fork that waits looked at, unless one is being looked at. The caller holds the forks of the project. */
export async function queueNextLook(tx: OrgTx, projectId: string, now: number): Promise<void> {
  const all = await readComparisons(tx, projectId)
  if (all.some((c) => c.state === 'looking')) return
  const waiting = new Map(all.filter((c) => c.state === 'waiting').map((c) => [c.repositoryId, c]))
  const next = (await readForks(tx, projectId)).flatMap((f) => waiting.get(f.repositoryId) ?? [])[0]
  if (!next) return
  const at = new Date(now)
  await writeComparison(tx, { ...next, state: 'looking' }, at)
  await IN_TX.enqueue({ kind: FORK_LOOK_JOB, payload: { comparisonId: next.id }, dedupeKey: `specs-forks-look:${next.id}`, runAt: at, maxAttempts: FORK_LOOK_ATTEMPTS }, tx)
}

// ── the two repositories ────────────────────────────────────────────────────

/** A repository at a commit. */
export interface SideAt {
  repo: ProjectRepository
  host: GitHostClient
  ref: RepoRef
  commit: string
}

export const sideAt = (env: Pick<CoverageEnv, 'host'>, orgId: string, repo: ProjectRepository, commit: string): SideAt => ({ repo, host: env.host(orgId, repo), ref: { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, commit })

/** The repository that a failure is about, by the error itself: both are read at the same time. */
const SIDES = new WeakMap<object, 'base' | 'fork'>()
const sideOfError = (err: unknown): 'base' | 'fork' | null => (typeof err === 'object' && err !== null ? (SIDES.get(err) ?? null) : null)
async function on<T>(side: 'base' | 'fork', work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (err) {
    if (typeof err === 'object' && err !== null) SIDES.set(err, side)
    throw err
  }
}

/** The lines of a file of one side at its commit; null: it holds no text, or too much of it. */
async function linesAt(side: 'base' | 'fork', { host, ref, commit, repo }: SideAt, path: string): Promise<string[] | null> {
  const file = await on(side, host.readFileAt(ref, commit, path, CODE_FILE_MAX_BYTES))
  const text = file?.bytes ? codeFileText(path, file.bytes, repo.codePage) : null
  return text === null ? null : codeLinesOf(text)
}

/** Reads files of both repositories, each at its commit. */
export function pairReader(base: SideAt, fork: SideAt): ReadPairs {
  const slot = atMost(READS_AT_ONCE)
  const lines = (side: 'base' | 'fork', path: string | null) => (path === null ? Promise.resolve(null) : slot(() => linesAt(side, side === 'base' ? base : fork, path)))
  return (pairs) =>
    Promise.all(
      pairs.map(async (file: StoredPair): Promise<ReadPair> => {
        const [before, after] = await Promise.all([lines('base', file.base), lines('fork', file.fork)])
        return { file, unread: (file.base !== null && before === null) || (file.fork !== null && after === null), path: file.fork, previousPath: file.base, before, after }
      }),
    )
}

/** Reads files of the last commit that both have, from the base; null without one. */
export function beforeReader(base: SideAt, ancestor: string | null): ReadBefore | null {
  if (ancestor === null) return null
  const slot = atMost(READS_AT_ONCE)
  return (path) => slot(() => linesAt('base', { ...base, commit: ancestor }, path))
}

/** The files of the last commit that both have, from the repository that is nearer to it; null when neither has them any more. */
async function ancestorOf(env: ForkLookEnv, history: CommonHistory, base: SideAt & { tree: RepositoryTree }, fork: SideAt & { tree: RepositoryTree }): Promise<TwoSides['ancestor']> {
  if (history.state !== 'common') return null
  const both = [
    { ...base, side: 'base' as const, away: history.behind },
    { ...fork, side: 'fork' as const, away: history.ahead },
  ].sort((a, b) => a.away - b.away)
  for (const { side, host, ref, repo, tree } of both) {
    const found = await on(side, earlierFiles(host, ref, env, repo, history.ancestor, tree))
    if (!found || found.truncated) continue
    const renames = async (at: SideAt, which: 'base' | 'fork') => renamesOf(at.commit === history.ancestor ? null : await on(which, compare(at.host, at.ref, history.ancestor, at.commit)))
    return { files: found.files, toBase: await renames(base, 'base'), toFork: await renames(fork, 'fork') }
  }
  return null
}

// ── the project ─────────────────────────────────────────────────────────────

/** Files that only one side has whose text is compared with one of the same name on the other. */
const MOVED_READ = 400

/** The files that hold evidence for the rules of each feature in a repository. */
const evidenceIn = (tx: OrgTx, projectId: string, repositoryId: string) => tx.named('specs.product_forks.evidence')<{ documentId: string; path: string }>`
  select distinct r.document_id as "documentId", coalesce(x.now_path, x.path) as path
  from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id and r.removed_at is null
  where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id = ${repositoryId} and x.state in ('checked', 'changed')`

interface Read {
  comparison: ComparisonRow
  project: ProjectLinks
  base: ProjectRepository
  fork: ProjectRepository
  features: FeaturePlaces[]
  /** Folders that the forks compared before are grouped by. */
  areas: string[]
}

async function readAll(tx: OrgTx, comparisonId: string): Promise<Read | null> {
  const comparison = await readComparison(tx, comparisonId)
  if (comparison?.state !== 'looking') return null
  const { projectId } = comparison
  const named = (await readForks(tx, projectId)).find((f) => f.repositoryId === comparison.repositoryId)!
  const project = await readProject(tx, projectId, PROJECT_REPOSITORIES_MAX)
  const [base, fork] = [project.repositories.find((r) => r.id === named.baseId)!, project.repositories.find((r) => r.id === named.repositoryId)!]
  // RPO-10: a feature about a release says what that release does, whatever the code of today does
  const ofReleases = await documentsAboutReleases(tx, projectId)
  const evidence = Map.groupBy(await evidenceIn(tx, projectId, base.id), (e) => e.documentId)
  const links = Map.groupBy(project.links.filter((l) => l.repositoryId === base.id), (l) => l.documentId)
  const features = arrangeFeatures(await liveFeatures(tx, projectId)).flatMap(({ id }): FeaturePlaces[] =>
    ofReleases.has(id) ? [] : [{ documentId: id, targets: new Set((links.get(id) ?? []).map((l) => l.targetPath)), evidence: new Set((evidence.get(id) ?? []).map((e) => e.path)) }],
  )
  const compared = (await readComparisons(tx, projectId)).filter((c) => c.lookedAt !== null)
  const areas = new Set([...base.codeAreas, ...(await readCells(tx, compared.map((c) => c.id))).flatMap((c) => (c.area ? [c.area] : []))])
  return { comparison, project, base, fork, features, areas: [...areas].sort() }
}

/** Whether the agent has something to say of it. What no feature describes, and only the base went on with, is read by nobody. */
export const isRead = (item: { documentId: string | null }, s: Seen): boolean => s.readable && (s.verdict === 'only' || (s.verdict === 'different' && (item.documentId !== null || s.cause !== 'base')))

/** The rules of features as they are now, by document. */
async function rulesOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, FeatureRule[]>> {
  if (documentIds.length === 0) return new Map()
  const docs = await tx.named('specs.product_forks.rules')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text((${{ v: documentIds }}::jsonb) -> 'v'))) and deleted_at is null`
  return new Map(docs.map((d) => [d.id, toldRules(d.markdown)]))
}

const keyOf = (c: Pick<CellRow, 'documentId' | 'area'>) => c.documentId ?? `/${c.area}`

export async function lookAtFork(env: ForkLookEnv, orgId: string, comparisonId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<void> {
  const read = await env.db.withOrg(orgId, (tx) => readAll(tx, comparisonId), { name: 'specs.product_forks.look_read' })
  if (!read) return
  const { base, fork, features } = read
  for (const [side, repo] of [['base', base], ['fork', fork]] as const) {
    const why = unreadable(env, orgId, repo)
    if (why) return endFailed(env, orgId, comparisonId, why, side)
  }
  let found: Awaited<ReturnType<typeof compareCode>>
  try {
    found = await compareCode(env, orgId, read)
  } catch (err) {
    const side = sideOfError(err)
    return endFailed(env, orgId, comparisonId, errorOrWait(env, side === 'fork' ? fork : base, err, job, 'specs.forks.repository_failed'), side)
  }
  if (found.error) return endFailed(env, orgId, comparisonId, 'files_unknown', found.error)
  const { history, commits, cells, files } = found
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await lockForks(tx, base.projectId)
      const now = await readComparison(tx, comparisonId)
      if (now?.state !== 'looking') return
      const before = (await readComparisons(tx, now.projectId)).filter((c) => c.repositoryId === now.repositoryId && c.id !== now.id).map((c) => c.id)
      const answered = (await readCells(tx, before)).filter((c) => c.state === 'done' && c.error === null && c.digest !== null)
      const rules = await rulesOf(tx, answered.flatMap((c) => (c.documentId !== null && c.findings.length > 0 ? [c.documentId] : [])))
      const fitting = answered.filter((c) => c.documentId === null || stillFits(c.findings, rules.get(c.documentId) ?? []))
      const known = new Map(fitting.map((c) => [`${keyOf(c)} ${c.digest}`, c]))
      const rows = cells.map(({ item, seen: s }, i): NewCell => {
        const read = s.digest === null ? undefined : known.get(`${item.documentId ?? `/${item.area}`} ${s.digest}`)
        const state = !isRead(item, s) ? null : read ? ('done' as const) : ('waiting' as const)
        const kept = state === 'done' ? read! : null
        return { position: i + 1, documentId: item.documentId, area: item.area, verdict: s.verdict, cause: s.cause, reason: s.reason, files: s.files, pairs: s.pairs, places: s.places, morePlaces: s.morePlaces, digest: s.digest, state, error: null, findings: kept?.findings ?? [], costBeforeUsd: kept ? readingCost(kept) : 0 }
      })
      await insertCells(tx, now, rows, at)
      const waiting = rows.filter((r) => r.state === 'waiting').length
      const state = waiting > 0 ? ('ready' as const) : ('done' as const)
      await writeComparison(tx, { ...now, state, error: null, errorSide: null, baseCommit: commits.base, forkCommit: commits.fork, history: history.state, ancestor: history.ancestor, ancestorAt: history.ancestorAt, behind: history.behind, ahead: history.ahead, files, lookedAt: at, endedAt: state === 'done' ? at : null }, at)
      await deleteOthers(tx, now)
      await said(tx, env.events, null, now, 'compared', { cells: waiting, behind: history.behind })
      await queueNextLook(tx, now.projectId, env.now())
    },
    { name: 'specs.product_forks.look_write' },
  )
  env.logger.info('The code of a fork was compared with its base', { event: 'specs.forks.looked', org_id: orgId, project_id: base.projectId, comparison_id: comparisonId, history: history.state, behind: history.behind, features: features.length, cells: cells.length, ...files })
}

/** Compares the code of a fork with its base at the heads of both; `error`: the side whose list of files is cut. */
export async function compareCode(env: ForkLookEnv, orgId: string, { project, base, fork, features, areas }: Omit<Read, 'comparison'>) {
  // the heads of now: somebody who compares has often just pushed
  const [b, f] = await Promise.all([on('base', headCode(env, orgId, base, { stale: false, cachedHead: false })), on('fork', headCode(env, orgId, fork, { stale: false, cachedHead: false }))])
  if (b.tree.truncated || f.tree.truncated) return { error: b.tree.truncated ? ('base' as const) : ('fork' as const) }
  const [sideB, sideF] = [{ ...sideAt(env, orgId, base, b.tree.commitSha), tree: b.tree }, { ...sideAt(env, orgId, fork, f.tree.commitSha), tree: f.tree }]
  const pages = (side: 'base' | 'fork', { host }: SideAt): Pick<GitHostClient, 'historyPage'> => (host.historyPage ? { historyPage: (...a) => on(side, host.historyPage!(...a)) } : {})
  const history = await commonHistory({ ...sideB, host: pages('base', sideB) }, { ...sideF, host: pages('fork', sideF) })
  const trees: TwoSides = { base: b.tree.files, fork: f.tree.files, ancestor: await ancestorOf(env, history, sideB, sideF) }
  const [ofBase, ofFork] = [{ ...exclusionsOf(project, base), code: b.code.of }, { ...exclusionsOf(project, fork), code: f.code.of }]
  const isCode: CodeRules = { base: (path, file) => isCodeFile(path, file, ofBase), fork: (path, file) => isCodeFile(path, file, ofFork) }
  const room: Room = { files: FORK_LIMITS.filesPerComparison }
  const readPairs = pairReader(sideB, sideF)
  const files = await withMoved(pairFiles(trees), trees, isCode, room, readPairs)
  const where = counterpartsOf(files)
  const { items, differing } = itemsOf(files, trees, features, isCode, areas, FORK_LIMITS.areas, where)
  const sides: Sides = { base: { files: trees.base, folders: b.tree.folders }, fork: { files: trees.fork, folders: f.tree.folders }, where, before: beforeReader(sideB, history.ancestor) }
  const seen = await compareItems(items, sides, differing, room, readPairs)
  const cells = items.map((item, i) => ({ item, seen: seen[i]! }))
  return { history, commits: { base: b.tree.commitSha, fork: f.tree.commitSha }, cells, files: countsOf(cells) }
}

/** Files of the two sides whose text says that they are one: it was moved, and changed or formatted anew. */
async function withMoved(files: readonly ForkFile[], trees: TwoSides, isCode: CodeRules, room: Room, read: ReadPairs): Promise<ForkFile[]> {
  const isWorth = (f: ForkFile) => (f.base !== null ? isWorthDocumenting(f.base) && isCode.base(f.base, trees.base.get(f.base)!) : isWorthDocumenting(f.fork!) && isCode.fork(f.fork!, trees.fork.get(f.fork!)!))
  const candidates = namesakes(files, isWorth, Math.min(MOVED_READ, room.files))
  room.files -= candidates.length
  const pairs = await read(candidates.map((c) => ({ base: c.base.base, fork: c.fork.fork, cause: null })))
  return joined(files, candidates.map((c, i) => ({ ...c, alike: pairs[i]!.unread ? 0 : likeness(comparedLines(pairs[i]!.before!, c.base.base!), comparedLines(pairs[i]!.after!, c.fork.fork!)) })))
}

/** Each file once, whatever number of features it belongs to; one that is only written differently is the same. */
function countsOf(cells: ReadonlyArray<{ item: { files: readonly ForkFile[] }; seen: Pick<Seen, 'rewritten'> }>): ForkFiles {
  const rewritten = new Set(cells.flatMap((c) => c.seen.rewritten))
  const files: ForkFiles = { same: 0, changed: 0, missing: 0, only: 0 }
  for (const f of new Set(cells.flatMap((c) => c.item.files))) files[f.isSame || rewritten.has(f) ? 'same' : f.fork === null ? 'missing' : f.base === null ? 'only' : 'changed']++
  return files
}

/** A look that cannot go on ends as failed, and the next fork is looked at. */
async function endFailed(env: ForkLookEnv, orgId: string, comparisonId: string, error: ForkError, side: 'base' | 'fork' | null): Promise<void> {
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = await readComparison(tx, comparisonId)
      if (!found) return
      await lockForks(tx, found.projectId)
      const comparison = await readComparison(tx, comparisonId)
      if (comparison?.state !== 'looking') return
      await writeComparison(tx, { ...comparison, state: 'failed', error, errorSide: side, endedAt: at }, at)
      await said(tx, env.events, null, comparison, 'failed')
      await queueNextLook(tx, comparison.projectId, env.now())
    },
    { name: 'specs.product_forks.look_failed' },
  )
}

export function registerForkLook(registry: JobRegistry, env: () => ForkLookEnv): void {
  if (registry.has(FORK_LOOK_JOB)) return
  registry.register(FORK_LOOK_JOB, {
    samplePayload: { comparisonId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: FORK_LOOK_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId } = ctx
      const comparisonId = String(payload.comparisonId ?? '')
      if (!orgId || !comparisonId) return
      const e = env()
      if (!e.forksEnabled(orgId)) return endFailed(e, orgId, comparisonId, 'paused', null)
      try {
        await lookAtFork(e, orgId, comparisonId, ctx)
      } catch (err) {
        // a look is never left waiting for a job that nobody runs any more
        if (ctx.attempt >= ctx.maxAttempts && !(err instanceof RetryJobAt)) await endFailed(e, orgId, comparisonId, 'internal', null)
        throw err
      }
    },
  })
}
