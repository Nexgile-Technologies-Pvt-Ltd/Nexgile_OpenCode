/**
 * The routines of an imported database against those of the project's other repositories (DBR-1.2): which are in both and
 * differ, and which are only in the database. `@nexgile/shared/db-export` says what a difference is.
 *
 * A job compares after each version, after a push to a repository of the project, after one was connected or
 * disconnected, and when a person asks. It lists the default branch of each repository, reads the files that hold SQL by
 * their ending, each blob once (`code_import_files` keeps the names, the lines and a sign of each routine's text, never
 * the text), and writes the lists with the commit of each repository it read. A repository that cannot be read, or whose
 * Git host does not answer in some tries, is named in the result with a note, so a list never says "only in the database"
 * of routines nobody looked for. When no host answers, the comparison failed and the lists of before stay.
 *
 * A comparison that is asked for while another one reads takes its place (`asked_at`): the older one stops at its next
 * hundred files and writes no lists, for they would be those of a version that is not the newest any more.
 */
import { createHash } from 'node:crypto'
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CODE_IMPORT_LIMITS, type CodeComparison, type ComparedRepository } from '@nexgile/platform-client'
import { FILE_TYPES } from '@nexgile/shared/codebase-index/file-types'
import type { RepositoryRoutine, RoutineComparison } from '@nexgile/shared/db-export'
import type { JobContext } from '../../jobs/registry.ts'
import { ofClosedProject } from '../authz.ts'
import { createThreadRunner, type ThreadRunner } from '../checks/runner.ts'
import { projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import { defaultBranchTree, failureOf } from '../design-docs/link-check.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import { FILES_AT_ONCE, readFilesOnce, textOfSource, type FilesOnce } from '../repo-sync/files-once.ts'
import type { RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { repositoryUrlSql } from './address.ts'
import type { ComparedFile, CompareRequest, CompareResult } from './compare-worker.ts'
import { isDatabaseCopy } from './kinds.ts'
import { getImport, readyVersion, routinesOfVersion } from './store.ts'

export const COMPARE_JOB = 'specs.code_imports.compare'
export const COMPARE_ATTEMPTS = 12
/** Changes that follow each other are one comparison. */
const WAIT_MS = 60_000
/** Files larger than this are data, not routines. */
export const COMPARED_FILE_BYTES = 2 * 1024 * 1024
const THREAD_TIMEOUT_MS = 60_000
/** Changes when the signs of routines are made another way (`packages/shared/src/db-export/routines.ts`). */
const RULES = '1'

const SQL_ENDINGS: ReadonlySet<string> = new Set(FILE_TYPES.filter((t) => t.language === 'SQL' || t.language === 'PL/SQL').flatMap((t) => t.extensions))
export const holdsSql = (path: string): boolean => SQL_ENDINGS.has(/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '')

// ── asking for one ──────────────────────────────────────────────────────────

/** False when somebody deletes the import at this moment: then there is nothing to compare any more, and nobody waits for it. */
export async function askForComparison(tx: OrgTx, db: Db, importId: string, at: Date, opts: { soon?: boolean } = {}): Promise<boolean> {
  const asked = await tx.named('specs.code_imports.comparison_ask')`
    with there as (select id from code_imports where org_id = ${tx.orgId} and id = ${importId} for key share skip locked)
    insert into code_import_comparisons as c (org_id, import_id, state, asked_at) select ${tx.orgId}, id, 'waiting', ${at} from there
    on conflict (org_id, import_id) do update set state = 'waiting', error = null, asked_at = excluded.asked_at returning 1`
  if (asked.length === 0) return false
  const minute = Math.floor(at.getTime() / WAIT_MS)
  await createJobQueue(db).enqueue(
    {
      kind: COMPARE_JOB,
      orgId: tx.orgId,
      payload: { orgId: tx.orgId, importId },
      dedupeKey: opts.soon ? `${COMPARE_JOB}:${importId}:p:${minute}` : `${COMPARE_JOB}:${importId}:${at.getTime()}`,
      ...(opts.soon ? { runAt: new Date((minute + 1) * WAIT_MS), seesThis: true } : {}),
      maxAttempts: COMPARE_ATTEMPTS,
    },
    tx,
  )
  return true
}

/** The imports with a version in the projects that use a repository, or in one project. */
async function importsBeside(tx: OrgTx, where: { gitRepositoryId: string } | { projectId: string }): Promise<string[]> {
  const rows = await tx.named('specs.code_imports.beside')<{ id: string }>`
    select i.id from code_imports i
    where i.org_id = ${tx.orgId} and i.kind = 'database' and i.repository_id is not null and (
      i.project_id = ${'projectId' in where ? where.projectId : null}::uuid
      or i.project_id in (select c.project_id from spec_project_repositories c where c.org_id = ${tx.orgId} and c.git_repository_id = ${'gitRepositoryId' in where ? where.gitRepositoryId : null}::uuid and not ${ofClosedProject(tx, tx.fragment`c.org_id`, tx.fragment`c.project_id`)}))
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
    select r.id, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and r.id = any(${`{${r.repositories.map((x) => x.gitRepositoryId).join(',')}}`}::uuid[])`)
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

/** Another comparison of the import was asked for since this one began. */
class AskedAgain extends Error {}

interface ReadRepository {
  repository: StoredResult['repositories'][number]
  files: Array<{ path: string; routines: RepositoryRoutine[] }>
  /** Its Git host did not answer in all tries: later it may. */
  silent?: true
}

/** What the repository holds. It throws while the Git host is to be asked again; after some tries the others are compared without this one. */
async function readRepository(env: ComparisonEnv, threads: Threads, orgId: string, importId: string, askedAt: Date, repo: ConnectedRepository, schemas: string[], job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<ReadRepository> {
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
    const read = await readFilesOnce<RepositoryRoutine[]>({
      host,
      ref,
      tree,
      paths,
      maxBytes: COMPARED_FILE_BYTES,
      read: async (_, bytes) => (await threads.run({ task: 'routines', text: textOfSource(bytes), schemas } as Omit<CompareRequest, 'id'>)) as RepositoryRoutine[],
      ...keptRoutines(env, orgId, importId, askedAt, repo.gitRepositoryId, rules),
    })
    const left = read.left + (tree.truncated ? 1 : 0)
    const files = read.files.map(({ path, value }) => ({ path, routines: value }))
    return {
      repository: { ...about, commitSha: tree.commitSha, files: files.length, routines: files.reduce((n, f) => n + f.routines.length, 0), note: all.length > paths.length ? 'too_many_files' : left > 0 ? 'part' : null },
      files,
    }
  } catch (error) {
    if (error instanceof AskedAgain) throw error
    errorOrWait(env, repo, error, job, 'specs.code_imports.not_compared')
    const f = failureOf(error, env.now())
    return f.retry !== 'no' || f.error === 'reading_files' ? { ...notRead, silent: true } : notRead
  }
}

/** The routines of the files that were read before (`code_import_files`). */
function keptRoutines(env: ComparisonEnv, orgId: string, importId: string, askedAt: Date, gitRepositoryId: string, rules: string): Pick<FilesOnce<RepositoryRoutine[]>, 'kept' | 'keep'> {
  return {
    async kept(texts) {
      const rows = await env.db.withOrg(
        orgId,
        (tx) => tx.named('specs.code_imports.kept_files')<{ sha: string; routines: RepositoryRoutine[] }>`
          select blob_sha as sha, routines from code_import_files
          where org_id = ${orgId} and import_id = ${importId} and repository_id = ${gitRepositoryId} and rules = ${rules} and blob_sha = any(${`{${texts.map((t) => t.sha).join(',')}}`}::text[])`,
        { name: 'specs.code_imports.kept_files' },
      )
      return new Map(rows.map((r) => [r.sha, r.routines]))
    },
    async keep(read) {
      const values = read.map(({ sha, value }) => ({ sha, routines: value }))
      const isStillAsked = await env.db.withOrg(
        orgId,
        async (tx) => {
          // deleted meanwhile: there is nothing to keep it for
          if (!(await getImport(tx, importId))) return false
          await tx.named('specs.code_imports.keep_files')`
            insert into code_import_files (org_id, import_id, repository_id, blob_sha, rules, routines)
            select ${orgId}, ${importId}, ${gitRepositoryId}, f.sha, ${rules}, f.routines from jsonb_to_recordset((${{ v: values } as unknown as Record<string, unknown>}::jsonb) -> 'v') as f(sha text, routines jsonb)
            on conflict (org_id, import_id, repository_id, blob_sha) do update set rules = excluded.rules, routines = excluded.routines`
          const asked = await tx.named('specs.code_imports.comparison_asked')`select 1 from code_import_comparisons where org_id = ${orgId} and import_id = ${importId} and asked_at = ${askedAt}`
          return asked.length === 1
        },
        { name: 'specs.code_imports.keep_files' },
      )
      if (!isStillAsked) throw new AskedAgain()
    },
  }
}

const listed = <T>(items: T[]) => ({ total: items.length, items: items.slice(0, CODE_IMPORT_LIMITS.listed) })

export async function compareImport(env: ComparisonEnv, orgId: string, importId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getImport(tx, importId)
      const version = row && (await readyVersion(tx, importId))
      if (!row || !version) return null
      const [claimed] = await tx.named('specs.code_imports.comparison_start')<{ askedAt: Date }>`
        update code_import_comparisons set state = 'running' where org_id = ${orgId} and import_id = ${importId} and state in ('waiting', 'running') returning asked_at as "askedAt"`
      if (!claimed) return null
      return { ...claimed, version, ...(await routinesOfVersion(tx, version.id)), repositories: await projectRepositories(tx, row.projectId) }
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
        where org_id = ${orgId} and import_id = ${importId} and state = 'running' and asked_at = ${start.askedAt}`,
      { name: 'specs.code_imports.comparison_done' },
    )
  if (!env.importsEnabled(orgId)) return void (await finish('failed', null))
  const started = env.now()
  const threads: Threads = createThreadRunner<CompareRequest, CompareResult>({ timeoutMs: THREAD_TIMEOUT_MS, maxQueued: FILES_AT_ONCE * 4, workers: 1, createWorker: () => new Worker(new URL('./compare-worker.ts', import.meta.url).href) })
  try {
    const others = start.repositories.filter((r) => !isDatabaseCopy(r) && !r.removed)
    const read: ReadRepository[] = []
    // one after the other: each host has its own limits, and the job is in no hurry
    for (const repo of others) read.push(await readRepository(env, threads, orgId, importId, start.askedAt, repo, start.schemas, job))
    // no host answered: the lists of before say more than "everything is only in the database"
    if (read.some((r) => r.silent) && read.every((r) => r.repository.commitSha === null)) {
      await finish('failed', null)
      job.log.warn('No repository answered for a comparison', { event: 'specs.code_imports.nothing_read', import_id: importId, repositories: read.length })
      return
    }
    const files: ComparedFile[] = read.flatMap((r, repository) => r.files.map((f) => ({ repository, ...f })))
    const found = (await threads.run({ task: 'compare', database: start.routines, files } as Omit<CompareRequest, 'id'>)) as RoutineComparison
    await finish('ready', { same: found.same, different: listed(found.different), onlyInDatabase: listed(found.onlyInDatabase), unreadable: listed(found.unreadable), repositories: read.map((r) => r.repository) })
    job.log.info('The routines of a database are compared', {
      event: 'specs.code_imports.compared', import_id: importId, version: start.version.number, repositories: others.length, files: files.length,
      same: found.same, different: found.different.length, only_in_database: found.onlyInDatabase.length, unreadable: found.unreadable.length, ms: env.now() - started,
    })
  } catch (error) {
    if (error instanceof AskedAgain) {
      job.log.info('A newer comparison takes the place of this one', { event: 'specs.code_imports.compare_replaced', import_id: importId, version: start.version.number })
      return
    }
    const last = job.attempt >= job.maxAttempts
    await finish(last ? 'failed' : 'waiting', null)
    if (last) {
      job.log.warn('The routines of a database could not be compared', { event: 'specs.code_imports.compare_failed', import_id: importId, error_name: error instanceof Error ? error.name : typeof error })
      return
    }
    throw error
  } finally {
    threads.close()
  }
}
