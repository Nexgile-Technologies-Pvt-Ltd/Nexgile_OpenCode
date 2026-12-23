/**
 * The routines of an imported database against those of the project's other repositories (DBR-1.2): which are in both and
 * differ, and which are only in the database. `@nexgile/shared/db-export` says what a difference is.
 *
 * A job compares after each version, after a push to a repository of the project, after one was connected or
 * disconnected, and when a person asks. It lists the default branch of each repository, reads the files that hold SQL by
 * their ending, each blob once (`code_import_files` keeps the names, the lines and a sign of each routine's text, never
 * the text), and writes the lists with the commit of each repository it read. A repository that cannot be read is named
 * in the result with a note, so a list never says "only in the database" of routines nobody looked for.
 */
import { createHash } from 'node:crypto'
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CODE_IMPORT_LIMITS, type CodeComparison, type ComparedRepository } from '@nexgile/platform-client'
import { FILE_TYPES } from '@nexgile/shared/codebase-index/file-types'
import { decodeDbExport, type RepositoryRoutine, type RoutineComparison } from '@nexgile/shared/db-export'
import { RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createThreadRunner, type ThreadRunner } from '../checks/runner.ts'
import { projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import { defaultBranchTree, failureOf } from '../design-docs/link-check.ts'
import type { TreeFile } from '../design-docs/tree-cache.ts'
import { knownBlob, TreeReadingError } from '../design-docs/tree-store.ts'
import { blobUpTo, type GitHostClient, type RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import type { ComparedFile, CompareRequest, CompareResult } from './compare-worker.ts'
import { getImport, readyVersion, routinesOfVersion } from './store.ts'

export const COMPARE_JOB = 'specs.code_imports.compare'
export const COMPARE_ATTEMPTS = 12
/** Changes that follow each other are one comparison. */
const WAIT_MS = 60_000
/** A Git host whose list of files is still being read. */
const READING_WAIT_MS = 30_000
/** Files larger than this are data, not routines. */
export const COMPARED_FILE_BYTES = 2 * 1024 * 1024
/** Files asked of a host at a time. */
const AT_ONCE = 5
/** Files whose routines are kept together, so that a job that stops goes on from there. */
const KEEP_EVERY = 100
const THREAD_TIMEOUT_MS = 60_000
/** Changes when the signs of routines are made another way (`packages/shared/src/db-export/routines.ts`). */
const RULES = '1'

const SQL_ENDINGS: ReadonlySet<string> = new Set(FILE_TYPES.filter((t) => t.language === 'SQL' || t.language === 'PL/SQL').flatMap((t) => t.extensions))
export const holdsSql = (path: string): boolean => SQL_ENDINGS.has(/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '')

// ── asking for one ──────────────────────────────────────────────────────────

export async function askForComparison(tx: OrgTx, db: Db, importId: string, at: Date, opts: { soon?: boolean } = {}): Promise<void> {
  await tx.named('specs.code_imports.comparison_ask')`
    insert into code_import_comparisons as c (org_id, import_id, state, asked_at) values (${tx.orgId}, ${importId}, 'waiting', ${at})
    on conflict (org_id, import_id) do update set state = 'waiting', error = null, asked_at = excluded.asked_at`
  const minute = Math.floor(at.getTime() / WAIT_MS)
  await createJobQueue(db).enqueue(
    {
      kind: COMPARE_JOB,
      orgId: tx.orgId,
      payload: { orgId: tx.orgId, importId },
      dedupeKey: opts.soon ? `${COMPARE_JOB}:${importId}:p:${minute}` : `${COMPARE_JOB}:${importId}:${at.getTime()}`,
      ...(opts.soon ? { runAt: new Date((minute + 1) * WAIT_MS) } : {}),
      maxAttempts: COMPARE_ATTEMPTS,
    },
    tx,
  )
}

/** The imports with a version in the projects that use a repository, or in one project. */
async function importsBeside(tx: OrgTx, where: { gitRepositoryId: string } | { projectId: string }): Promise<string[]> {
  const rows = await tx.named('specs.code_imports.beside')<{ id: string }>`
    select i.id from code_imports i
    where i.org_id = ${tx.orgId} and i.repository_id is not null and (
      i.project_id = ${'projectId' in where ? where.projectId : null}::uuid
      or i.project_id in (select c.project_id from spec_project_repositories c where c.org_id = ${tx.orgId} and c.git_repository_id = ${'gitRepositoryId' in where ? where.gitRepositoryId : null}::uuid))
    order by i.id`
  return rows.map((r) => r.id)
}

/** The other side changed: a push, or a repository that was connected to the project or left it. */
export async function comparedSideChanged(tx: OrgTx, db: Db, where: { gitRepositoryId: string } | { projectId: string }, at: Date): Promise<void> {
  for (const id of await importsBeside(tx, where)) await askForComparison(tx, db, id, at, { soon: true })
}

// ── reading the result ──────────────────────────────────────────────────────

interface StoredResult {
  same: number
  different: { total: number; items: RoutineComparison['different'] }
  onlyInDatabase: { total: number; items: RoutineComparison['onlyInDatabase'] }
  unreadable: { total: number; items: RoutineComparison['unreadable'] }
  repositories: Array<ComparedRepository & { gitRepositoryId: string }>
}

export async function readComparison(tx: OrgTx, importId: string): Promise<CodeComparison> {
  const [row] = await tx.named('specs.code_imports.comparison')<{ state: 'waiting' | 'running' | 'ready' | 'failed'; version: number | null; result: StoredResult | null; finishedAt: Date | null }>`
    select state, version, result, finished_at as "finishedAt" from code_import_comparisons where org_id = ${tx.orgId} and import_id = ${importId}`
  if (!row) return { state: 'none', result: null }
  const r = row.result
  if (!r || row.version === null || !row.finishedAt) return { state: row.state, result: null }
  const hosts = new Map<string, { provider: string; htmlUrl: string }>()
  for (const { id, ...host } of await tx.named('specs.code_imports.compared_hosts')<{ id: string; provider: string; htmlUrl: string }>`
    select id, provider, html_url as "htmlUrl" from repositories where org_id = ${tx.orgId} and removed_at is null and id = any(${`{${r.repositories.map((x) => x.gitRepositoryId).join(',')}}`}::uuid[])`)
    hosts.set(id, host)
  const routine = <T extends { detail?: string }>(x: T) => ({ ...x, detail: x.detail ?? null })
  return {
    state: row.state,
    result: {
      version: row.version,
      at: row.finishedAt.toISOString(),
      same: r.same,
      different: {
        total: r.different.total,
        items: r.different.items.map(({ other: { repository, ...place }, ...x }) => {
          const { repositoryId, gitRepositoryId, commitSha } = r.repositories[repository]!
          const host = hosts.get(gitRepositoryId) ?? { provider: null, htmlUrl: null }
          return { ...routine(x), other: { repositoryId, ...place, url: codeLinesUrl(host, { path: place.path, lineFrom: place.line, lineTo: place.endLine, commit: commitSha }) } }
        }),
      },
      onlyInDatabase: { total: r.onlyInDatabase.total, items: r.onlyInDatabase.items.map(routine) },
      unreadable: { total: r.unreadable.total, items: r.unreadable.items.map(routine) },
      repositories: r.repositories.map(({ gitRepositoryId: _, ...x }) => x),
    },
  }
}

// ── comparing ───────────────────────────────────────────────────────────────

export interface ComparisonEnv extends CoverageEnv {
  /** `specs.code_imports` for the organisation. */
  importsEnabled: (orgId: string) => boolean
}

type Threads = ThreadRunner<CompareRequest, CompareResult>

/** SQL files are often older than UTF-8. */
function textOf(bytes: Uint8Array): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return decodeDbExport(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

interface ReadRepository {
  repository: StoredResult['repositories'][number]
  files: Array<{ path: string; routines: RepositoryRoutine[] }>
}

/** Why the job stops and when it goes on. */
class Later extends Error {
  constructor(readonly at: Date | null) {
    super('the Git host asks for a later try')
  }
}

async function readRepository(env: ComparisonEnv, threads: Threads, orgId: string, importId: string, repo: ConnectedRepository, schemas: string[]): Promise<ReadRepository> {
  const about = { repositoryId: repo.id, gitRepositoryId: repo.gitRepositoryId, fullName: repo.fullName }
  const notRead: ReadRepository = { repository: { ...about, commitSha: null, files: 0, routines: 0, note: 'not_read' }, files: [] }
  if (unreadable(env, orgId, repo)) return notRead
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const rules = createHash('sha256').update(`${RULES}\n${schemas.join('\n')}`).digest('hex').slice(0, 32)
  try {
    const tree = await defaultBranchTree(env, host, ref, repo)
    const all = [...tree.files.keys()].filter(holdsSql).sort()
    const paths = all.slice(0, CODE_IMPORT_LIMITS.comparedFiles)
    let left = tree.truncated ? 1 : 0
    const files: ReadRepository['files'] = []
    for (let at = 0; at < paths.length; at += KEEP_EVERY) {
      const part = await readFiles(env, threads, host, ref, orgId, importId, repo.gitRepositoryId, rules, schemas, tree, paths.slice(at, at + KEEP_EVERY))
      left += part.left
      files.push(...part.files)
    }
    return {
      repository: { ...about, commitSha: tree.commitSha, files: files.length, routines: files.reduce((n, f) => n + f.routines.length, 0), note: all.length > paths.length ? 'too_many_files' : left > 0 ? 'part' : null },
      files,
    }
  } catch (error) {
    if (error instanceof TreeReadingError) throw new Later(new Date(env.now() + READING_WAIT_MS))
    const f = failureOf(error, env.now())
    if (f.retry !== 'no') throw new Later(f.retry === 'backoff' ? null : f.retry)
    env.logger.info('A repository was left out of a comparison', { event: 'specs.code_imports.not_compared', import_id: importId, repository_id: repo.id, error: f.error })
    return notRead
  }
}

async function readFiles(
  env: ComparisonEnv,
  threads: Threads,
  host: GitHostClient,
  ref: RepoRef,
  orgId: string,
  importId: string,
  gitRepositoryId: string,
  rules: string,
  schemas: string[],
  tree: { commitSha: string; files: Map<string, TreeFile> },
  paths: readonly string[],
): Promise<{ files: ReadRepository['files']; left: number }> {
  let left = 0
  const blobs: Array<{ path: string; sha: string }> = []
  for (const path of paths) {
    const file = tree.files.get(path)!
    // a GitLab list that was brought up to date does not know every blob
    const known = file.sha === '' ? await knownBlob(host, ref, tree, path) : file
    if (!known || known.sha === '' || (known.size ?? 0) > COMPARED_FILE_BYTES) left++
    else blobs.push({ path, sha: known.sha })
  }
  const kept = new Map<string, RepositoryRoutine[]>()
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.code_imports.kept_files')<{ sha: string; routines: RepositoryRoutine[] }>`
      select blob_sha as sha, routines from code_import_files
      where org_id = ${orgId} and import_id = ${importId} and repository_id = ${gitRepositoryId} and rules = ${rules} and blob_sha = any(${`{${blobs.map((b) => b.sha).join(',')}}`}::text[])`,
    { name: 'specs.code_imports.kept_files' },
  )
  for (const r of rows) kept.set(r.sha, r.routines)
  const wanted = [...new Set(blobs.map((b) => b.sha))].filter((sha) => !kept.has(sha))
  const read = new Map<string, RepositoryRoutine[]>()
  let failed: unknown
  const work = async () => {
    for (let sha = wanted.shift(); sha !== undefined && failed === undefined; sha = wanted.shift()) {
      try {
        const bytes = await blobUpTo(host, ref, sha, COMPARED_FILE_BYTES)
        if (!bytes) continue
        read.set(sha, (await threads.run({ task: 'routines', text: textOf(bytes), schemas } as Omit<CompareRequest, 'id'>)) as RepositoryRoutine[])
      } catch (error) {
        failed ??= error
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  if (read.size > 0) {
    const values = [...read].map(([sha, routines]) => ({ sha, routines }))
    await env.db.withOrg(
      orgId,
      async (tx) => {
        // deleted meanwhile: there is nothing to keep it for
        if (!(await getImport(tx, importId))) return
        await tx.named('specs.code_imports.keep_files')`
          insert into code_import_files (org_id, import_id, repository_id, blob_sha, rules, routines)
          select ${orgId}, ${importId}, ${gitRepositoryId}, f.sha, ${rules}, f.routines from jsonb_to_recordset((${{ v: values } as unknown as Record<string, unknown>}::jsonb) -> 'v') as f(sha text, routines jsonb)
          on conflict (org_id, import_id, repository_id, blob_sha) do update set rules = excluded.rules, routines = excluded.routines`
      },
      { name: 'specs.code_imports.keep_files' },
    )
  }
  if (failed !== undefined) throw failed
  const files: ReadRepository['files'] = []
  for (const { path, sha } of blobs) {
    const routines = kept.get(sha) ?? read.get(sha)
    if (routines) files.push({ path, routines })
    else left++
  }
  return { files, left }
}

const listed = <T>(items: T[]) => ({ total: items.length, items: items.slice(0, CODE_IMPORT_LIMITS.listed) })

export async function compareImport(env: ComparisonEnv, orgId: string, importId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getImport(tx, importId)
      const version = row && (await readyVersion(tx, importId))
      if (!row || !version) return null
      const claimed = await tx.named('specs.code_imports.comparison_start')`
        update code_import_comparisons set state = 'running' where org_id = ${orgId} and import_id = ${importId} and state in ('waiting', 'running') returning import_id`
      if (claimed.length === 0) return null
      return { version, ...(await routinesOfVersion(tx, version.id)), repositories: await projectRepositories(tx, row.projectId) }
    },
    { name: 'specs.code_imports.comparison_start' },
  )
  if (!start) return
  const finish = (state: 'ready' | 'failed' | 'waiting', result: StoredResult | null) =>
    env.db.withOrg(
      orgId,
      (tx) => tx.named('specs.code_imports.comparison_done')`
        update code_import_comparisons set state = ${state}, error = ${state === 'failed' ? 'failed' : null}, version = coalesce(${result ? start.version.number : null}::int, version),
          result = coalesce(${result as unknown as Record<string, unknown> | null}::jsonb, result), finished_at = case when ${state !== 'waiting'} then ${new Date(env.now())}::timestamptz else finished_at end
        where org_id = ${orgId} and import_id = ${importId} and state = 'running'`,
      { name: 'specs.code_imports.comparison_done' },
    )
  if (!env.importsEnabled(orgId)) return void (await finish('failed', null))
  const started = env.now()
  const threads: Threads = createThreadRunner<CompareRequest, CompareResult>({ timeoutMs: THREAD_TIMEOUT_MS, maxQueued: AT_ONCE * 4, workers: 1, createWorker: () => new Worker(new URL('./compare-worker.ts', import.meta.url).href) })
  try {
    const others = start.repositories.filter((r) => r.provider !== 'import' && !r.removed)
    const read: ReadRepository[] = []
    // one after the other: each host has its own limits, and the job is in no hurry
    for (const repo of others) read.push(await readRepository(env, threads, orgId, importId, repo, start.schemas))
    const files: ComparedFile[] = read.flatMap((r, repository) => r.files.map((f) => ({ repository, ...f })))
    const found = (await threads.run({ task: 'compare', database: start.routines, files } as Omit<CompareRequest, 'id'>)) as RoutineComparison
    await finish('ready', { same: found.same, different: listed(found.different), onlyInDatabase: listed(found.onlyInDatabase), unreadable: listed(found.unreadable), repositories: read.map((r) => r.repository) })
    job.log.info('The routines of a database are compared', {
      event: 'specs.code_imports.compared', import_id: importId, version: start.version.number, repositories: others.length, files: files.length,
      same: found.same, different: found.different.length, only_in_database: found.onlyInDatabase.length, unreadable: found.unreadable.length, ms: env.now() - started,
    })
  } catch (error) {
    const last = job.attempt >= job.maxAttempts
    await finish(last ? 'failed' : 'waiting', null)
    if (last) {
      job.log.warn('The routines of a database could not be compared', { event: 'specs.code_imports.compare_failed', import_id: importId, error_name: error instanceof Error ? error.name : typeof error })
      return
    }
    if (error instanceof Later && error.at) throw new RetryJobAt(error.at, 'The Git host asks for a later try')
    throw error
  } finally {
    threads.close()
  }
}
