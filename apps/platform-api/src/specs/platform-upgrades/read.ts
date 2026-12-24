/**
 * The inventory of a project on SAP or Salesforce (IMP-9 step 1): the job that lists the default branch of each repository, reads
 * the files that belong to a component, each text once (`vendor_files` keeps what it said, never the text), and writes the
 * components. Then it compares the upgrades that wait for it (`compare.ts`).
 *
 * - **One row of a project waits, runs or failed.** An upgrade that asks while one runs takes its place with a new row, so the
 *   job of the old one finds nothing to write to and stops; what it had read is kept for the next.
 * - Uploaded code (RPO-17) is read like that of a Git host: SAP and Salesforce code often comes as an archive. An imported
 *   database is no code.
 * - A repository that cannot be read is named with a note. When none can, the reading failed, and the inventory of before stays.
 * - A host that asks for time gets it: the job goes on from what is kept.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { PLATFORM_LIMITS, type PlatformReadNote } from '@nexgile/platform-client'
import { FACTS_VERSION, factsKind, INVENTORY_FILE_BYTES, placeOf, type FileFacts, type InventoryFile, type PlatformObject } from '@nexgile/shared/platform-inventory'
import { RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createThreadRunner, type ThreadRunner } from '../checks/runner.ts'
import { isDatabaseCopy } from '../code-imports/kinds.ts'
import { projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import { defaultBranchTree, failureOf } from '../design-docs/link-check.ts'
import { knownBlob, TreeReadingError } from '../design-docs/tree-store.ts'
import { FILES_AT_ONCE, readFilesOnce, textOfSource, type TextRead } from '../repo-sync/files-once.ts'
import type { RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { compareWaiting, failWaiting } from './compare.ts'
import * as store from './store.ts'
import type { PlatformRequest, PlatformResult, PlatformTasks } from './worker.ts'

export const PLATFORM_READ_JOB = 'specs.platform_upgrades.read'
export const PLATFORM_READ_ATTEMPTS = 20
/** A Git host whose list of files is still being read. */
const LISTING_WAIT_MS = 30_000
const THREAD_TIMEOUT_MS = 60_000
/** A reading that runs for longer has lost its job: it can be asked for again. */
const LOST_AFTER_MS = 6 * 3_600_000

export interface PlatformEnv extends CoverageEnv {
  /** `specs.platform_upgrades` for the organisation. */
  upgradesEnabled: (orgId: string) => boolean
}

// ── asking for one ──────────────────────────────────────────────────────────

/** `anew`: for an upgrade, which needs what the repositories hold now; else one that waits or runs is the same one, and nothing new is asked for (false). */
export async function askForInventory(tx: OrgTx, db: Db, projectId: string, by: string, at: Date, opts: { anew: boolean }): Promise<boolean> {
  await store.lockProject(tx, projectId)
  const open = await store.unfinished(tx, projectId)
  if (open && !opts.anew && open.state !== 'failed' && at.getTime() - open.askedAt.getTime() < LOST_AFTER_MS) return false
  const inventoryId = await store.insertInventory(tx, projectId, by, at)
  await createJobQueue(db).enqueue({ kind: PLATFORM_READ_JOB, orgId: tx.orgId, payload: { orgId: tx.orgId, inventoryId }, dedupeKey: `${PLATFORM_READ_JOB}:${inventoryId}`, maxAttempts: PLATFORM_READ_ATTEMPTS }, tx)
  return true
}

// ── reading ─────────────────────────────────────────────────────────────────

export type PlatformThreads = { run<K extends keyof PlatformTasks>(task: K, input: PlatformTasks[K]['in']): Promise<PlatformTasks[K]['out']>; close(): void }

export function platformThreads(): PlatformThreads {
  const threads: ThreadRunner<PlatformRequest, PlatformResult> = createThreadRunner<PlatformRequest, PlatformResult>({
    timeoutMs: THREAD_TIMEOUT_MS,
    maxQueued: FILES_AT_ONCE * 4,
    workers: 1,
    createWorker: () => new Worker(new URL('./worker.ts', import.meta.url).href),
  })
  return {
    run: <K extends keyof PlatformTasks>(task: K, input: PlatformTasks[K]['in']) => threads.run({ task, ...input } as unknown as Omit<PlatformRequest, 'id'>) as Promise<PlatformTasks[K]['out']>,
    close: () => threads.close(),
  }
}

/** Why the job stops and when it goes on. */
class Later extends Error {
  constructor(readonly at: Date | null) {
    super('the Git host asks for a later try')
  }
}
/** Another reading took this one's place, or the project is gone. */
class Superseded extends Error {}

interface ReadRepository {
  repository: store.InventoryRepository
  /** What was read of it: only that is kept for the next time. */
  texts: TextRead[]
  objects: PlatformObject[]
}

async function readRepository(env: PlatformEnv, threads: PlatformThreads, orgId: string, projectId: string, repo: ConnectedRepository): Promise<ReadRepository> {
  const about = { repositoryId: repo.id, gitRepositoryId: repo.gitRepositoryId, fullName: repo.fullName }
  const notRead: ReadRepository = { repository: { ...about, commitSha: null, files: 0, others: 0, note: 'not_read', listed: false }, texts: [], objects: [] }
  if (unreadable(env, orgId, repo)) return notRead
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  try {
    const tree = await defaultBranchTree(env, host, ref, repo)
    const all: InventoryFile[] = []
    const wanted: string[] = []
    let others = 0
    for (const [path, file] of tree.files) {
      const place = file.type === 'blob' && !file.link ? placeOf(path) : null
      if (!place) others++
      else if (place.read === 'no') all.push({ path, sha: file.sha || ((await knownBlob(host, ref, tree, path))?.sha ?? ''), facts: null })
      else wanted.push(path)
    }
    wanted.sort()
    const paths = wanted.slice(0, PLATFORM_LIMITS.files)
    const read = await readFilesOnce<FileFacts>({
      host,
      ref,
      tree,
      paths,
      maxBytes: INVENTORY_FILE_BYTES,
      kindOf: factsKind,
      read: async (path, bytes) => threads.run('facts', { path, text: textOfSource(bytes) }),
      kept: (texts) => env.db.withOrg(orgId, (tx) => store.keptFacts(tx, projectId, repo.gitRepositoryId, FACTS_VERSION, texts), { name: 'specs.platform_upgrades.kept' }),
      keep: (facts) => env.db.withOrg(orgId, (tx) => store.keepFacts(tx, projectId, repo.gitRepositoryId, FACTS_VERSION, facts), { name: 'specs.platform_upgrades.keep' }),
    })
    const facts = new Map(read.files.map((f) => [f.path, f]))
    for (const path of wanted) {
      const known = facts.get(path)
      // a file that was not read is there all the same: by its path it is known which component it belongs to
      all.push({ path, sha: known?.sha ?? tree.files.get(path)?.sha ?? '', facts: known?.value ?? null })
    }
    const inventory = await threads.run('inventory', { files: all })
    const note: PlatformReadNote | null = wanted.length > paths.length ? 'too_many_files' : tree.truncated || read.left > 0 ? 'part' : null
    return { repository: { ...about, commitSha: tree.commitSha, files: inventory.files, others: others + inventory.others, note, listed: !tree.truncated }, texts: read.files.map((f) => ({ sha: f.sha, kind: factsKind(f.path) })), objects: inventory.objects }
  } catch (error) {
    if (error instanceof TreeReadingError) throw new Later(new Date(env.now() + LISTING_WAIT_MS))
    const f = failureOf(error, env.now())
    if (f.retry !== 'no') throw new Later(f.retry === 'backoff' ? null : f.retry)
    env.logger.info('A repository was left out of an inventory', { event: 'specs.platform_upgrades.not_read', repository_id: repo.id, error: f.error })
    return notRead
  }
}

export async function readPlatform(env: PlatformEnv, orgId: string, inventoryId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { name: `specs.platform_upgrades.${name}` })
  const started = env.now()
  const start = await inOrg('start', async (tx) => {
    const row = await store.claimInventory(tx, inventoryId)
    if (!row) return null
    return { ...row, repositories: row.state === 'ready' ? [] : (await projectRepositories(tx, row.projectId)).filter((r) => !isDatabaseCopy(r) && !r.removed) }
  })
  if (!start) return
  const { projectId } = start
  const fail = () =>
    inOrg('failed', async (tx) => {
      await store.setInventoryState(tx, inventoryId, 'failed')
      await failWaiting(tx, projectId)
    })
  if (!env.upgradesEnabled(orgId)) return void (await fail())
  const threads = platformThreads()
  try {
    if (start.state !== 'ready') {
      const read: ReadRepository[] = []
      // one after the other: each host has its own limits, and the job is in no hurry
      for (const repo of start.repositories) read.push(await readRepository(env, threads, orgId, projectId, repo))
      if (read.length > 0 && read.every((r) => r.repository.commitSha === null)) {
        job.log.info('No repository could be read for an inventory', { event: 'specs.platform_upgrades.nothing_read', project_id: projectId, repositories: read.length })
        return void (await fail())
      }
      const objects = read.flatMap((r) => r.objects.map((object) => ({ gitRepositoryId: r.repository.gitRepositoryId, object })))
      const kept = objects.slice(0, PLATFORM_LIMITS.objects)
      await inOrg('objects_clear', (tx) => store.clearObjects(tx, inventoryId))
      for (let at = 0; at < kept.length; at += store.OBJECTS_AT_ONCE) {
        const there = await inOrg('objects', (tx) => store.insertObjects(tx, projectId, inventoryId, kept.slice(at, at + store.OBJECTS_AT_ONCE)))
        if (!there) throw new Superseded()
      }
      const finished = await inOrg('ready', (tx) =>
        store.finishInventory(tx, projectId, inventoryId, { at: new Date(env.now()), repositories: read.map((r) => r.repository), objects: kept.map((o) => o.object), cut: objects.length > kept.length,
          texts: new Map(read.flatMap((r) => (r.repository.commitSha === null ? [] : [[r.repository.gitRepositoryId, r.texts] as const]))) }),
      )
      if (!finished) throw new Superseded()
      job.log.info('The components of a project are listed', {
        event: 'specs.platform_upgrades.read', project_id: projectId, inventory_id: inventoryId, repositories: read.length, objects: kept.length,
        files: read.reduce((n, r) => n + r.repository.files, 0), ms: env.now() - started,
      })
    }
    await compareWaiting(env, threads, orgId, projectId, inventoryId, job)
  } catch (error) {
    if (error instanceof Superseded) return
    if (job.attempt >= job.maxAttempts) {
      await fail()
      job.log.warn('The components of a project could not be listed', { event: 'specs.platform_upgrades.failed', project_id: projectId, error_name: error instanceof Error ? error.name : typeof error })
      return
    }
    await inOrg('later', (tx) => store.setInventoryState(tx, inventoryId, 'waiting'))
    if (error instanceof Later && error.at) throw new RetryJobAt(error.at, 'The Git host asks for a later try')
    throw error
  } finally {
    threads.close()
  }
}
