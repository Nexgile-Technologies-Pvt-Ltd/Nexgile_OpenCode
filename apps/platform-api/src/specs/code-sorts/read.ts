/**
 * OLD-2: the job `specs.code_sorts.read` cuts the code of one repository of a sorting into its pieces: when the sorting is
 * made or started, and after each push to the default branch (pushes.ts).
 *
 * - **Which files.** The code of the head, as the code coverage counts it: no tests, nothing that the repository's rules
 *   leave out, no documents of the project, and nothing that `.nexgileignore` keeps from agents. At most
 *   `CODE_SORT_LIMITS.files`.
 * - **Only what changed.** A file is read again when its blob is another one. In it, a piece that says the same keeps its
 *   row, so a change of one paragraph makes one piece wait again. A piece that went to another file keeps what is known of
 *   it, and code that stands elsewhere word for word is not looked at twice (pieces.ts).
 * - **In parts.** The files are written some at a time, so a host that limits its calls, or a worker that stops, costs
 *   nothing that was read. After `FILES_PER_RUN` files another job goes on.
 * - **Two at once.** Each reading writes the commit it reads into the repository's row; one that finds another commit there
 *   stops. A reading that took over from another looks at the head once more when it is done.
 *
 * No agent is asked here, and no line of code is kept. Logs hold ids, codes and counts, never a path.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CODE_SORT_LIMITS } from '@nexgile/platform-client'
import { codeFileOf, isCodeToSort } from '@nexgile/shared/codebase-index/code-pieces'
import { leftOutLabel } from '@nexgile/shared/codebase-index/file-rules'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { findOpenProject } from '../authz.ts'
import { exclusionsOf, headCode, isFile, leftOutOf, readProject, unreadable } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { knownBlob } from '../design-docs/tree-store.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, READS_AT_ONCE } from '../rule-evidence/check.ts'
import { codeFileText } from '../rule-evidence/file-text.ts'
import type { CodeSortsEnv } from './env.ts'
import { said } from './events.ts'
import { copied, moved, newPieces, readAgain } from './pieces.ts'
import {
  countFiles,
  deleteFiles,
  deleteLoose,
  filesOf,
  knownElsewhere,
  loosePieces,
  piecesOfFiles,
  piecesWithWords,
  readRepository,
  readSort,
  writeFiles,
  writePieces,
  writeRepository,
  type FileReason,
  type FileRow,
  type PieceRow,
  type RepositoryRow,
} from './store.ts'
import { unknownKinds } from './unknown.ts'
import { queueWork } from './work.ts'

export const CODE_SORTS_READ_JOB = 'specs.code_sorts.read'
/** Most of them are waits for a list of files that is still being read; a host that does not answer is given up earlier (`errorOrWait`). */
const READ_ATTEMPTS = 60
/** Files that are written together. */
const FILES_AT_ONCE = 40
/** Files that one job reads before another goes on. */
export const FILES_PER_RUN = 1_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the reading of code to sort is queued in the transaction of the change only')
    },
  }),
)

/** Has a repository's code read. `why` names the reason once: a second call with the same one adds nothing. */
export async function queueRead(tx: OrgTx, sortRepositoryId: string, why: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: CODE_SORTS_READ_JOB, payload: { repositoryId: sortRepositoryId }, dedupeKey: `code-sort-read:${sortRepositoryId}:${why}`, maxAttempts: READ_ATTEMPTS, ...(at ? { runAt: at } : {}) }, tx)
}

/** What stands for a blob that the host does not tell: such a file is read again each time. */
const NO_BLOB = '0'.repeat(40)

interface ReadFile {
  path: string
  blobSha: string
  reason: FileReason | null
  text: string
}

/** The code of the repository at its head: each file's blob, which of them agents may not read, and how many files are of no kind that is read. */
async function codeNow(env: CodeSortsEnv, orgId: string, repo: ProjectRepository, exportPaths: Parameters<typeof exclusionsOf>[0]) {
  const { tree, code } = await headCode(env.coverage, orgId, repo, { stale: false, cachedHead: false })
  const host = env.coverage.host(orgId, repo)
  const ref = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const isHidden = await env.hidden(host, ref, repo)
  const excluded = { ...exclusionsOf(exportPaths, repo), code: code.of, tests: true }
  const large = new Set<string>()
  const unknown: string[] = []
  const all = [...tree.files]
    .filter(([path, file]) => {
      if (!isFile(file)) return false
      const reason = leftOutOf(path, file, excluded)?.reason ?? null
      if (!isCodeToSort(path)) {
        if (reason === 'unknown_type') unknown.push(path)
        return false
      }
      // it is code of the system all the same, so it counts among the files that could not be read
      if (reason === 'too_large') large.add(path)
      return reason === null || reason === 'too_large'
    })
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const paths = all.slice(0, CODE_SORT_LIMITS.files).map(([path]) => path)
  // a list that was made from a comparison does not name the blobs of what changed
  const slot = atMost(READS_AT_ONCE)
  await Promise.all(paths.filter((path) => !tree.files.get(path)!.sha).map((path) => slot(() => knownBlob(host, ref, tree, path))))
  const files = new Map(
    paths.map((path) => {
      const { sha } = tree.files.get(path)!
      return [path, { sha: sha || NO_BLOB, hidden: isHidden(path), large: large.has(path) }]
    }),
  )
  return { commitSha: tree.commitSha, files, truncated: tree.truncated || all.length > files.size, unknown: unknownKinds(unknown.map((path) => ({ ending: leftOutLabel(path, 'unknown_type'), files: 1 }))), host, ref }
}
type CodeNow = Awaited<ReturnType<typeof codeNow>>

async function readOne({ host, ref, commitSha, files }: CodeNow, path: string, codePage: ProjectRepository['codePage']): Promise<ReadFile> {
  const { sha, hidden, large } = files.get(path)!
  const without = (reason: FileReason): ReadFile => ({ path, blobSha: sha, reason, text: '' })
  if (hidden) return without('hidden')
  if (large) return without('too_large')
  const got = await host.readFileAt(ref, commitSha, path, CODE_FILE_MAX_BYTES)
  if (!got) return without('no_text')
  if (!got.bytes) return without('too_large')
  const text = codeFileText(path, got.bytes, codePage)
  if (text === null) return without('no_text')
  // PostgreSQL keeps no NUL, and no name of a piece needs one
  return isCodeToSort(path, text.split(/\r?\n/)) ? { path, blobSha: sha, reason: null, text: text.replaceAll('\0', ' ') } : without('not_code')
}

/** Starts to read a commit, unless it is read already: which files to read. Null when the repository is in no sorting any more. */
async function begin(env: CodeSortsEnv, tx: OrgTx, id: string, now: CodeNow): Promise<{ pending: string[]; tookOver: boolean; isOver: boolean } | null> {
  const row = await locked(tx, id)
  if (!row) return null
  const before = await filesOf(tx, id)
  const known = new Map(before.map((f) => [f.path, f]))
  const gone = before.filter((f) => !now.files.has(f.path))
  const pending = [...now.files].flatMap(([path, f]) => {
    const was = known.get(path)
    // one that was read before its language was written down is read once more
    return was?.blobSha === f.sha && (was.reason === 'hidden') === f.hidden && (was.reason !== null || was.language !== null) ? [] : [path]
  })
  if (row.state === 'read' && pending.length === 0 && gone.length === 0) {
    if (row.commitSha !== now.commitSha || !Bun.deepEquals(row.unknown, now.unknown)) await writeRepository(tx, { ...row, commitSha: now.commitSha, truncated: now.truncated, unknown: now.unknown, readAt: new Date(env.now()) })
    return { pending: [], tookOver: false, isOver: true }
  }
  await deleteFiles(tx, gone.map((f) => f.id))
  await writeRepository(tx, { ...row, state: 'reading', error: null, commitSha: now.commitSha, truncated: now.truncated, unknown: now.unknown })
  return { pending, tookOver: row.state === 'reading' && row.commitSha !== now.commitSha, isOver: false }
}

/** The repository's row under the lock of its sorting. */
async function locked(tx: OrgTx, id: string): Promise<RepositoryRow | null> {
  const row = await readRepository(tx, id)
  if (!row || !(await readSort(tx, row.sortId, { lock: true }))) return null
  return readRepository(tx, id)
}
const isMine = (row: RepositoryRow | null, now: CodeNow): row is RepositoryRow => row?.state === 'reading' && row.commitSha === now.commitSha

/** Writes files that were read; false when another reading took over. */
async function keep(tx: OrgTx, id: string, now: CodeNow, read: readonly ReadFile[], at: Date): Promise<boolean> {
  const row = await locked(tx, id)
  if (!isMine(row, now)) return false
  const known = new Map((await filesOf(tx, id)).map((f) => [f.path, f]))
  // two readings of one commit: the first one wrote it
  const news = read.filter((f) => {
    const was = known.get(f.path)
    return was?.blobSha !== f.blobSha || (was.reason === 'hidden') !== (f.reason === 'hidden') || (was.reason === null && was.language === null)
  })
  const cut = news.map((f) => {
    const file = { id: known.get(f.path)?.id ?? Bun.randomUUIDv7(), path: f.path, blobSha: f.blobSha, commitSha: now.commitSha, reason: f.reason }
    if (f.reason !== null) return { file: { ...file, language: null, unit: null, codeLines: null }, pieces: [] }
    const found = newPieces(file, id, f.text)
    return { file: { ...file, ...codeFileOf(f.path, f.text), codeLines: found.reduce((n, p) => n + p.codeLines, 0) }, pieces: found }
  })
  const files = cut.map((c): FileRow => c.file)
  const before = Map.groupBy(await piecesOfFiles(tx, files.map((f) => f.id)), (p) => p.fileId!)
  await writeFiles(tx, row, files, at)
  const pieces: PieceRow[] = cut.flatMap(({ file, pieces: found }) => {
    const after = readAgain(before.get(file.id) ?? [], found)
    return [...after.loose, ...after.pieces]
  })
  await writePieces(tx, row, pieces, at)
  return true
}

/** Every file is read: pieces that went to another file, or say what others say, take over what is known. */
async function finish(env: CodeSortsEnv, tx: OrgTx, id: string, now: CodeNow): Promise<boolean> {
  const at = new Date(env.now())
  const row = await locked(tx, id)
  if (!isMine(row, now)) return false
  const loose = await loosePieces(tx, id)
  await writePieces(tx, row, moved(loose, await piecesWithWords(tx, row.sortId, loose.map((p) => p.wordsHash), { sortRepositoryId: id })), at)
  await deleteLoose(tx, id)
  await writePieces(tx, row, (await knownElsewhere(tx, row.sortId, id)).map(({ piece, from }) => copied(piece, from)), at)
  await writeRepository(tx, { ...row, ...(await countFiles(tx, id)), state: 'read', error: null, readAt: at })
  // once: a push says nothing here, and the sorting says it when it goes on for one
  if (row.readAt === null) await said(tx, env.events, null, { id: row.sortId, projectId: row.projectId }, 'read')
  await queueWork(tx, row.sortId)
  return true
}

async function fail(env: CodeSortsEnv, orgId: string, id: string, error: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await locked(tx, id)
      if (!row) return
      await writeRepository(tx, { ...row, state: 'failed', error })
      // the sorting may be done without it
      await queueWork(tx, row.sortId)
    },
    { name: 'specs.code_sorts.read_failed' },
  )
}

export async function readCode(env: CodeSortsEnv, orgId: string, id: string, job: Pick<JobContext, 'jobId' | 'attempt' | 'maxAttempts' | 'signal'>): Promise<void> {
  if (!env.flagEnabled({ orgId })) return
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRepository(tx, id)
      return row && (await findOpenProject(tx, row.projectId)) && { row, project: await readProject(tx, row.projectId) }
    },
    { name: 'specs.code_sorts.read_repository' },
  )
  const repo = read?.project.repositories.find((r) => r.id === read.row.repositoryId)
  if (!read || !repo) return
  const why = unreadable(env.coverage, orgId, repo)
  if (why) return fail(env, orgId, id, why)

  const again = (reason: string, at?: Date) => env.db.withOrg(orgId, (tx) => queueRead(tx, id, `${reason}:${job.jobId}`, at), { name: 'specs.code_sorts.read_on' })
  let done = 0
  try {
    const now = await codeNow(env, orgId, repo, read.project)
    const start = await env.db.withOrg(orgId, (tx) => begin(env, tx, id, now), { name: 'specs.code_sorts.read_begin' })
    if (!start || start.isOver) return
    const slot = atMost(READS_AT_ONCE)
    const files = start.pending.slice(0, FILES_PER_RUN)
    for (let i = 0; i < files.length; i += FILES_AT_ONCE) {
      if (job.signal.aborted) return
      const part = await Promise.all(files.slice(i, i + FILES_AT_ONCE).map((path) => slot(() => readOne(now, path, repo.codePage))))
      if (!(await env.db.withOrg(orgId, (tx) => keep(tx, id, now, part, new Date(env.now())), { name: 'specs.code_sorts.read_keep' }))) return
      done += part.length
    }
    if (start.pending.length > files.length) return void (await again('more'))
    const isMineStill = await env.db.withOrg(orgId, (tx) => finish(env, tx, id, now), { name: 'specs.code_sorts.read_finish' })
    if (isMineStill && start.tookOver) await again('after')
    env.logger.info('Code to sort: a repository was read', { event: 'specs.code_sorts.read', repository_id: repo.id, files: now.files.size, read: done })
  } catch (err) {
    let error: string
    try {
      error = errorOrWait(env, repo, err, job, 'specs.code_sorts.repository_failed')
    } catch (wait) {
      // a host that limits its calls does so again and again in a large repository: that is no failed try while files were read
      if (wait instanceof RetryJobAt && done > 0) return void (await again('limit', wait.retryAt))
      throw wait
    }
    await fail(env, orgId, id, error)
  }
}

export function registerReading(registry: JobRegistry, envOf: () => CodeSortsEnv): void {
  if (registry.has(CODE_SORTS_READ_JOB)) return
  registry.register(CODE_SORTS_READ_JOB, {
    samplePayload: { repositoryId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: READ_ATTEMPTS,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.repositoryId === 'string') await readCode(envOf(), ctx.orgId, payload.repositoryId, ctx)
    },
  })
}
