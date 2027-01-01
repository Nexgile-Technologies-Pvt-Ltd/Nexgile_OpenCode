/**
 * RPO-2.1: the file lists of repositories whose host gives them page by page (`GitHostClient.readTreePage`: GitLab, 100
 * entries a call, so 300 calls for 30,000 files), kept in `repository_trees` so that the list of a commit is read once
 * and survives a restart. GitHub gives a whole tree in one call: its lists stay in the instance's memory (tree-cache.ts).
 * RPO-6: but it stops at 100,000 entries, and a tree that is larger is read folder by folder (`readTreePart`) and kept
 * here like GitLab's; `keepsTrees` says that a repository's lists are.
 *
 * How the list of the default branch's head comes about (`readyCommit`):
 *
 * 1. It is there: nothing is asked.
 * 2. An earlier commit's list is there: the host's comparison of the two commits (`changedFiles`, one call) says which
 *    files came and went, and the new list is the old one with those changes. The blob of a changed file is not in a
 *    comparison, so it is unknown until someone needs it (`knownBlob`). A comparison the host cut, or one it does not
 *    give, is never used: the whole tree is read then.
 *    GitHub's comparison ends at 300 files, so there every folder that changed is read again, and one whose tree is the
 *    same is copied from the earlier list (`knownTree`): a push costs a few calls, and all of it is known.
 * 3. The whole tree is read, up to `inlinePages` pages at once and the rest by the job `specs.trees.read`, which saves
 *    what it read and the place it stopped at every few seconds. A rate limit, a stopped worker or a new release costs at
 *    most the pages since the last save. While it is read the caller gets `TreeReadingError`, or with `stale` the last
 *    list there is (the path search and the coverage, which name the commit they show). When the list is complete, or can
 *    not be read, the links of every document that points into the repository are checked (`queueChecks`).
 *
 * Every page is of one commit, so a push while the tree is read changes nothing of it: the next check asks for the new
 * head and finds the list just read to start from. `busy_until` lets one reader at a time work on a list, and keeps
 * everyone away until the host's rate limit is over.
 *
 * At most `entries` files and folders are read; a longer list is `truncated`. The two
 * newest lists of a repository are kept, and `forgetTrees` drops those of repositories no project is connected to.
 *
 * Paths are the organisation's data: they are never logged. Logs: `specs.trees.read` (a list is complete: the
 * repository, a short commit, the entries, how it was made and how long the last step took) and `specs.trees.failed`.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { RetryJobAt, type JobPlaces, type JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { ChangedTreeFile, GitHostClient, GitTreeEntry, KnownTree, RepoRef, TreePage } from '../repo-sync/git-host.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { connectedRepository, type ConnectedRepository } from '../repo-sync/store.ts'
import type { RepositoryTree, TreeFile } from './tree-cache.ts'

export const TREE_READ_JOB = 'specs.trees.read'
/** A rate limit and a lost lock count as attempts, and a large repository can meet several. */
export const TREE_READ_MAX_ATTEMPTS = 20

export const TREE_STORE_LIMITS = {
  /** Files and folders of one list. */
  entries: 300_000,
  /** Pages (100 entries each) and time a request or a link check reads itself before the job goes on. */
  inlinePages: 20,
  inlineMs: 8_000,
  /** How long one run of the job reads; the next run goes on. */
  sliceMs: 240_000,
  /** What was read is saved after so many pages, or so long. */
  savePages: 50,
  saveMs: 15_000,
  /** A reader that saved nothing for so long is gone: the next one goes on. */
  leaseMs: 90_000,
  /** The lists kept of one repository. */
  kept: 2,
  /** Folders of a commit that is not kept, read one by one before its list counts as cut (`listOfCommit`). */
  commitParts: 300,
  /** After so many comparisons in a row the whole tree is read again. */
  patches: 500,
  /** A list that could not be read is not tried again before. */
  failedMs: 600_000,
} as const

/** The list of the commit is being read: `entries` so far, not before `resumeAt` when the host limits calls. */
export class TreeReadingError extends Error {
  override readonly name = 'TreeReadingError'
  constructor(
    readonly entries: number,
    readonly resumeAt: number | null,
  ) {
    super('The list of files of the repository is still being read.')
  }
}

/** The list could not be read a moment ago (`error`: one of the link check's codes; `provider`: the repository's host). */
export class TreeFailedError extends Error {
  override readonly name = 'TreeFailedError'
  constructor(
    readonly error: string,
    readonly provider: string,
  ) {
    super('The list of files of the repository could not be read.')
  }
}

export interface TreeStoreEnv {
  db: Db
  now: () => number
  logger: Pick<Logger, 'info' | 'warn'>
  limits?: Partial<Record<keyof typeof TREE_STORE_LIMITS, number>>
}

const limitsOf = (env: TreeStoreEnv): Record<keyof typeof TREE_STORE_LIMITS, number> => ({ ...TREE_STORE_LIMITS, ...env.limits })

// ── the stored form ─────────────────────────────────────────────────────────

/** A blob a comparison did not name. */
const UNKNOWN_SHA = '-'

/** The entries as they are stored: `<mode> <blob>[:<size>] <path>`, each with a NUL after it, as one gzip member. */
export function packEntries(entries: readonly GitTreeEntry[]): Buffer {
  return gzipSync(entries.map((e) => `${e.mode} ${e.sha || UNKNOWN_SHA}${typeof e.size === 'number' ? `:${e.size}` : ''} ${e.path}\0`).join(''))
}

const typeOfMode = (mode: string): GitTreeEntry['type'] => (mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : 'blob')

/** The entries of any number of gzip members in a row. */
export function unpackEntries(data: Uint8Array): GitTreeEntry[] {
  if (data.byteLength === 0) return []
  const out: GitTreeEntry[] = []
  for (const line of gunzipSync(data).toString('utf8').split('\0')) {
    const a = line.indexOf(' ')
    const b = line.indexOf(' ', a + 1)
    if (a < 0 || b < 0) continue
    const mode = line.slice(0, a)
    const [sha, size] = line.slice(a + 1, b).split(':') as [string, string | undefined]
    out.push({ mode, type: typeOfMode(mode), sha: sha === UNKNOWN_SHA ? '' : sha, ...(size === undefined ? {} : { size: Number(size) }), path: line.slice(b + 1) })
  }
  return out
}

/** A list as a host that reads folder by folder asks it (`readTreePart`). */
export function knownTree(entries: readonly GitTreeEntry[]): KnownTree {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const folders = new Map(sorted.filter((e) => e.type === 'tree' && e.sha).map((e) => [e.path, e.sha]))
  /** The place of the first path that is not before `path`. */
  const from = (path: string): number => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (sorted[mid]!.path < path) low = mid + 1
      else high = mid
    }
    return low
  }
  return {
    folder: (path) => folders.get(path),
    // `0` is the character after `/`: whatever is between `<path>/` and `<path>0` is below the folder
    below: (path) => sorted.slice(from(`${path}/`), from(`${path}0`)),
  }
}

/** The entries of an earlier commit with what a comparison says of the later one. */
export function applyChanges(entries: readonly GitTreeEntry[], changes: readonly ChangedTreeFile[]): GitTreeEntry[] {
  const files = new Map<string, GitTreeEntry>()
  const folders = new Map<string, GitTreeEntry>()
  for (const e of entries) (e.type === 'tree' ? folders : files).set(e.path, e)
  for (const c of changes) {
    if (c.mode !== null) {
      files.set(c.path, { path: c.path, mode: c.mode, type: typeOfMode(c.mode), sha: '' })
      continue
    }
    files.delete(c.path)
    // Git has no empty folders: one that still has a file is made from that file's path again (tree-cache.ts' treeOf)
    for (let i = c.path.lastIndexOf('/'); i > 0; i = c.path.lastIndexOf('/', i - 1)) folders.delete(c.path.slice(0, i))
  }
  return [...folders.values(), ...files.values()]
}

// ── the rows ────────────────────────────────────────────────────────────────

interface TreeRow {
  state: 'reading' | 'ready' | 'failed'
  entries: number
  nextPage: string | null
  error: string | null
  busyUntil: Date | null
  updatedAt: Date
}

/** Which list: of one Git repository (`repositories.id`) at one commit. */
export interface TreeKey {
  orgId: string
  gitRepositoryId: string
  commitSha: string
}

async function rowOf(tx: OrgTx, k: TreeKey): Promise<TreeRow | null> {
  const rows = await tx.named('specs.trees.row')<TreeRow>`
    select state, entries, next_page as "nextPage", error, busy_until as "busyUntil", updated_at as "updatedAt"
    from repository_trees where org_id = ${tx.orgId} and repository_id = ${k.gitRepositoryId} and commit_sha = ${k.commitSha}`
  return rows[0] ?? null
}

/** The last commit whose list is complete: the one that was the head last, not the one that was read last. */
async function lastReady(tx: OrgTx, gitRepositoryId: string): Promise<{ commitSha: string; patches: number } | null> {
  const rows = await tx.named('specs.trees.last')<{ commitSha: string; patches: number }>`
    select commit_sha as "commitSha", patches from repository_trees
    where org_id = ${tx.orgId} and repository_id = ${gitRepositoryId} and state = 'ready'
    order by created_at desc, commit_sha limit 1`
  return rows[0] ?? null
}

/** The entries of a complete list, or null when it is not there (any more). */
export async function loadTree(db: Pick<Db, 'withOrg'>, k: TreeKey): Promise<{ entries: GitTreeEntry[]; truncated: boolean } | null> {
  const rows = await db.withOrg(
    k.orgId,
    (tx) => tx.named('specs.trees.load')<{ data: Uint8Array; truncated: boolean }>`
      select data, truncated from repository_trees
      where org_id = ${tx.orgId} and repository_id = ${k.gitRepositoryId} and commit_sha = ${k.commitSha} and state = 'ready'`,
    { name: 'specs.trees.load' },
  )
  return rows[0] ? { entries: unpackEntries(rows[0].data), truncated: rows[0].truncated } : null
}

/**
 * The list of a commit that is not the default branch's head now, from a host that gives a tree in one call; it is not
 * kept. RPO-6: where the host stops early at a large repository, the tree is read folder by folder. A folder that the last
 * kept list has with the same tree is taken from there, so a commit of last week costs a few calls. `truncated`: it has
 * more than `TREE_STORE_LIMITS.commitParts` such folders, or the host cuts one of them too.
 */
export async function listOfCommit(
  db: Pick<Db, 'withOrg'>,
  host: GitHostClient,
  ref: RepoRef,
  gitRepositoryId: string,
  at: { commitSha: string; treeSha: string },
  limit: number = TREE_STORE_LIMITS.commitParts,
): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
  // one that was too large for one call is not asked for in one again (link-check.ts does the same for the head)
  const large = host.readTreePart !== undefined && (await keepsTrees(db, ref.orgId, gitRepositoryId))
  if (large) {
    const kept = await loadTree(db, { orgId: ref.orgId, gitRepositoryId, commitSha: at.commitSha })
    if (kept) return kept
  } else {
    const listing = await host.readTreeListing(ref, at.treeSha)
    if (!listing.truncated || !host.readTreePart) return listing
  }
  let last: Promise<KnownTree | null> | undefined
  const lastList = () =>
    (last ??= (async () => {
      const ready = await db.withOrg(ref.orgId, (tx) => lastReady(tx, gitRepositoryId), { name: 'specs.trees.last' })
      const list = ready && (await loadTree(db, { orgId: ref.orgId, gitRepositoryId, commitSha: ready.commitSha }))
      return list && !list.truncated ? knownTree(list.entries) : null
    })())
  const entries: GitTreeEntry[] = []
  let truncated = false
  let cursor: string | null = null
  for (let part = 0; part < limit; part++) {
    const page: TreePage | null = await host.readTreePart!(ref, at.commitSha, cursor, lastList)
    // a commit without a tree has no files
    if (!page) return { entries, truncated: cursor !== null }
    entries.push(...page.entries)
    truncated ||= page.truncated === true
    cursor = page.next
    if (cursor === null) return { entries, truncated }
  }
  return { entries, truncated: true }
}

/** Whether the lists of a repository are kept here: its host gives them in parts, or it was too large for one call. */
export async function keepsTrees(db: Pick<Db, 'withOrg'>, orgId: string, gitRepositoryId: string): Promise<boolean> {
  const rows = await db.withOrg(orgId, (tx) => tx.named('specs.trees.kept')`select 1 from repository_trees where org_id = ${tx.orgId} and repository_id = ${gitRepositoryId} limit 1`, { name: 'specs.trees.kept' })
  return rows.length > 0
}

/** Drops the lists of a repository but the newest `keep` complete ones and those begun after them. */
async function prune(tx: OrgTx, gitRepositoryId: string, keep: number): Promise<void> {
  await tx.named('specs.trees.prune')`
    delete from repository_trees t
    where t.org_id = ${tx.orgId} and t.repository_id = ${gitRepositoryId}
      and t.created_at < (
        select min(k.created_at) from (
          select created_at from repository_trees
          where org_id = ${tx.orgId} and repository_id = ${gitRepositoryId} and state = 'ready' order by created_at desc, commit_sha limit ${keep}
        ) k)`
}

/** Drops the lists of repositories that no project is connected to any more (a repository was disconnected). */
export async function forgetTrees(tx: OrgTx): Promise<void> {
  await tx.named('specs.trees.forget')`
    delete from repository_trees t
    where t.org_id = ${tx.orgId} and not exists (select 1 from spec_project_repositories c where c.org_id = t.org_id and c.git_repository_id = t.repository_id)`
}

/** Where the reading of a list goes on: `truncated` when the host did not give all of an earlier page. */
interface ReadFrom {
  entries: number
  nextPage: string | null
  truncated: boolean
}

/**
 * Takes the list for one reader until `until`; null when it is complete or somebody else has it. A list that is new, or
 * that failed, starts from the beginning.
 */
async function claim(tx: OrgTx, k: TreeKey, at: Date, until: Date): Promise<ReadFrom | null> {
  const rows = await tx.named('specs.trees.claim')<ReadFrom>`
    insert into repository_trees as t (org_id, repository_id, commit_sha, state, busy_until, created_at, updated_at)
    values (${tx.orgId}, ${k.gitRepositoryId}, ${k.commitSha}, 'reading', ${until}, ${at}, ${at})
    on conflict (org_id, repository_id, commit_sha) do update set state = 'reading', busy_until = excluded.busy_until, error = null, updated_at = excluded.updated_at
    where t.state <> 'ready' and (t.busy_until is null or t.busy_until <= ${at})
    returning entries, next_page as "nextPage", truncated`
  return rows[0] ?? null
}

// ── reading ─────────────────────────────────────────────────────────────────

/** The commit is not in the repository any more, or the credential does not see it. */
class TreeGoneError extends Error {
  override readonly name = 'TreeGoneError'
}

/** The host does not take the place to go on from any more: the list is read from its beginning again. */
class TreeRestartError extends Error {
  override readonly name = 'TreeRestartError'
}

/** The code the link checks and the coverage show for a list that cannot be read. */
export function treeErrorCode(err: unknown): string {
  if (err instanceof TreeGoneError) return 'repository_removed'
  const f = hostFailureOf(err)
  if (f?.kind === 'gone') return 'repository_removed'
  if (f?.kind === 'access') return 'access_refused'
  if (f?.kind === 'scope') return 'missing_scope'
  return 'host_unavailable'
}

/**
 * Reads the list from where it stopped, saving on the way, until it is complete (`ready`) or `pages` or `ms` are used
 * (`more`: the row is free for the next reader). `dropped`: a newer list took its place meanwhile, or another reader went
 * on with it. What was read before an error is saved, then the error is thrown.
 */
async function readSlice(
  env: TreeStoreEnv,
  host: GitHostClient,
  ref: RepoRef,
  k: TreeKey,
  from: ReadFrom,
  budget: { pages: number; ms: number },
): Promise<'ready' | 'more' | 'dropped'> {
  const limits = limitsOf(env)
  const started = env.now()
  let cursor = from.nextPage
  let total = from.entries
  let truncated = from.truncated
  let buffer: GitTreeEntry[] = []
  let pages = 0
  let saved = { pages: 0, at: started }
  /** What the row holds when nobody went on with it: this reader's last save, or what it began with. */
  let stood = { entries: from.entries, nextPage: from.nextPage }
  /**
   * Saves what was read since the last time; false when the row is not there any more, or not where this reader left it.
   * A reader that was away for longer than its lease finds the work of the next one there, and a save whose answer got
   * lost was made: what is added then would be there twice.
   */
  const save = async (o: { state?: 'ready'; busyUntil: number | null }): Promise<boolean> => {
    const at = new Date(env.now())
    const data = buffer.length > 0 ? packEntries(buffer) : Buffer.alloc(0)
    const kept = await env.db.withOrg(
      k.orgId,
      async (tx) => {
        const rows = await tx.named('specs.trees.save')`
          update repository_trees set state = ${o.state ?? 'reading'}, entries = ${total}, truncated = ${truncated}, next_page = ${o.state ? null : cursor},
            data = data || ${data}, busy_until = ${o.busyUntil === null ? null : new Date(o.busyUntil)}, updated_at = ${at}
          where org_id = ${tx.orgId} and repository_id = ${k.gitRepositoryId} and commit_sha = ${k.commitSha} and state = 'reading'
            and entries = ${stood.entries} and next_page is not distinct from ${stood.nextPage} returning 1`
        if (o.state && rows.length > 0) await prune(tx, k.gitRepositoryId, limits.kept)
        return rows.length > 0
      },
      { name: 'specs.trees.save' },
    )
    buffer = []
    saved = { pages, at: env.now() }
    stood = { entries: total, nextPage: o.state ? null : cursor }
    return kept
  }
  let known: Promise<KnownTree | null> | undefined
  /** The last complete list, for a host that asks which folders are still the same. */
  const lastList = () =>
    (known ??= (async () => {
      const last = await env.db.withOrg(k.orgId, (tx) => lastReady(tx, k.gitRepositoryId), { name: 'specs.trees.last' })
      const list = last && (await loadTree(env.db, { ...k, commitSha: last.commitSha }))
      return list ? knownTree(list.entries) : null
    })())
  const read = (at: string | null) => (host.readTreePage ? host.readTreePage(ref, k.commitSha, at) : host.readTreePart!(ref, k.commitSha, at, lastList))
  try {
    for (;;) {
      const page = await read(cursor)
      if (!page) {
        // no tree: the commit has no files at all, or it is not there any more
        if (cursor !== null || !(await host.getCommit(ref, k.commitSha))) throw new TreeGoneError('The commit is not in the repository.')
        return (await save({ state: 'ready', busyUntil: null })) ? 'ready' : 'dropped'
      }
      pages++
      const room = limits.entries - total
      buffer.push(...page.entries.slice(0, room))
      total += Math.min(room, page.entries.length)
      const full = page.entries.length > room || (page.next !== null && total >= limits.entries)
      truncated ||= full || page.truncated === true
      cursor = page.next
      if (full || cursor === null) {
        return (await save({ state: 'ready', busyUntil: null })) ? 'ready' : 'dropped'
      }
      const now = env.now()
      if (pages >= budget.pages || now - started >= budget.ms) {
        return (await save({ busyUntil: null })) ? 'more' : 'dropped'
      }
      if ((pages - saved.pages >= limits.savePages || now - saved.at >= limits.saveMs) && !(await save({ busyUntil: now + limits.leaseMs }))) return 'dropped'
    }
  } catch (err) {
    const f = hostFailureOf(err)
    if (f?.kind === 'unavailable' && cursor !== null && (f.status === 400 || f.status === 422)) {
      await env.db.withOrg(
        k.orgId,
        (tx) => tx.named('specs.trees.restart')`
          update repository_trees set entries = 0, next_page = null, truncated = false, data = ''::bytea, busy_until = null
          where org_id = ${tx.orgId} and repository_id = ${k.gitRepositoryId} and commit_sha = ${k.commitSha} and state = 'reading'
            and entries = ${stood.entries} and next_page is not distinct from ${stood.nextPage}`,
        { name: 'specs.trees.restart' },
      )
      throw new TreeRestartError('The Git host does not go on from the page the list stopped at.')
    }
    const kept = await save({ busyUntil: f && (f.kind === 'rate_limited' || f.kind === 'unavailable') ? (f.retryAt ?? null) : null })
    // what the host said is news for the reader that has the list now, and it asks the host itself
    if (!kept && (f || err instanceof TreeGoneError)) return 'dropped'
    throw err
  }
}

/** Marks a list that cannot be read, so that nobody asks the host for it in the next minutes. */
async function markFailed(env: TreeStoreEnv, k: TreeKey, err: unknown): Promise<void> {
  const error = treeErrorCode(err)
  await env.db.withOrg(
    k.orgId,
    (tx) => tx.named('specs.trees.failed')`
      update repository_trees set state = 'failed', error = ${error}, busy_until = null, updated_at = ${new Date(env.now())}
      where org_id = ${tx.orgId} and repository_id = ${k.gitRepositoryId} and commit_sha = ${k.commitSha} and state <> 'ready'`,
    { name: 'specs.trees.failed' },
  )
  env.logger.warn('The list of files of a repository could not be read', {
    event: 'specs.trees.failed',
    org_id: k.orgId,
    repository_id: k.gitRepositoryId,
    commit: k.commitSha.slice(0, 12),
    error,
    status: hostFailureOf(err)?.status ?? null,
  })
}

/** The list of `k` from an earlier commit's and the host's comparison of the two; false when that is not possible. */
async function patchFrom(env: TreeStoreEnv, host: GitHostClient, ref: RepoRef, k: TreeKey, base: { commitSha: string; patches: number }): Promise<boolean> {
  const limits = limitsOf(env)
  if (!host.changedFiles || base.commitSha === k.commitSha || base.patches >= limits.patches) return false
  let changes: Awaited<ReturnType<NonNullable<GitHostClient['changedFiles']>>>
  try {
    changes = await host.changedFiles(ref, base.commitSha, k.commitSha)
  } catch (err) {
    // too slow or too large for the host: the whole tree is read. A limit or a refused credential holds for that too
    if (hostFailureOf(err)?.kind === 'unavailable') return false
    throw err
  }
  if (!changes || changes.truncated) return false
  const old = await loadTree(env.db, { ...k, commitSha: base.commitSha })
  if (!old) return false
  const entries = applyChanges(old.entries, changes.files)
  const truncated = old.truncated || entries.length > limits.entries
  const at = new Date(env.now())
  const data = packEntries(entries.slice(0, limits.entries))
  await env.db.withOrg(
    k.orgId,
    async (tx) => {
      await tx.named('specs.trees.patched')`
        insert into repository_trees as t (org_id, repository_id, commit_sha, state, entries, truncated, patches, data, created_at, updated_at)
        values (${tx.orgId}, ${k.gitRepositoryId}, ${k.commitSha}, 'ready', ${Math.min(entries.length, limits.entries)}, ${truncated}, ${base.patches + 1}, ${data}, ${at}, ${at})
        on conflict (org_id, repository_id, commit_sha) do update set state = 'ready', entries = excluded.entries, truncated = excluded.truncated, patches = excluded.patches,
          data = excluded.data, next_page = null, error = null, busy_until = null, updated_at = excluded.updated_at
        where t.state <> 'ready'`
      await prune(tx, k.gitRepositoryId, limits.kept)
    },
    { name: 'specs.trees.patched' },
  )
  return true
}

const flights = new Map<string, Promise<'ready' | 'reading'>>()

/** Reads the list of `k` as far as a request may (see the file comment). The host's errors are thrown. */
async function startReading(env: TreeStoreEnv, host: GitHostClient, ref: RepoRef, k: TreeKey, provider: string): Promise<'ready' | 'reading'> {
  const limits = limitsOf(env)
  const started = env.now()
  const done = (how: 'compared' | 'read') => {
    env.logger.info('The list of files of a repository is complete', { event: 'specs.trees.read', org_id: k.orgId, repository_id: k.gitRepositoryId, commit: k.commitSha.slice(0, 12), how, duration_ms: env.now() - started })
    return 'ready' as const
  }
  const { row, base } = await env.db.withOrg(k.orgId, async (tx) => ({ row: await rowOf(tx, k), base: await lastReady(tx, k.gitRepositoryId) }), { name: 'specs.trees.find' })
  if (row?.state === 'ready') return 'ready'
  if (row?.state === 'failed' && env.now() - row.updatedAt.getTime() < limits.failedMs) throw new TreeFailedError(row.error ?? 'host_unavailable', provider)
  if (row?.busyUntil && row.busyUntil.getTime() > env.now()) return 'reading'
  // a list that is half read goes on; else the comparison with the last one is one call instead of hundreds
  if (base && !(row && row.entries > 0) && (await patchFrom(env, host, ref, k, base))) return done('compared')
  const at = env.now()
  const from = await env.db.withOrg(k.orgId, (tx) => claim(tx, k, new Date(at), new Date(at + limits.leaseMs)), { name: 'specs.trees.claim' })
  if (!from) return 'reading'
  try {
    return (await readSlice(env, host, ref, k, from, { pages: limits.inlinePages, ms: limits.inlineMs })) === 'ready' ? done('read') : 'reading'
  } catch (err) {
    if (err instanceof TreeRestartError) return 'reading'
    const f = hostFailureOf(err)
    if (err instanceof TreeGoneError || (f && f.kind !== 'rate_limited' && !(f.kind === 'unavailable' && f.retry))) await markFailed(env, k, err)
    throw err
  }
}

/** The Git repository a list is for, by the project's connection. */
const keyOf = (orgId: string, repo: Pick<ConnectedRepository, 'gitRepositoryId'>, commitSha: string): TreeKey => ({ orgId, gitRepositoryId: repo.gitRepositoryId, commitSha })

/**
 * The commit whose complete list can be read now: `commitSha`, or with `stale` the last one while its own is being read.
 * Throws `TreeReadingError` when there is none yet, and the host's errors.
 */
export async function readyCommit(
  env: TreeStoreEnv,
  o: { orgId: string; repo: ConnectedRepository; ref: RepoRef; host: GitHostClient; commitSha: string; stale: boolean },
): Promise<string> {
  const k = keyOf(o.orgId, o.repo, o.commitSha)
  const flightKey = `${k.orgId}:${k.gitRepositoryId}:${k.commitSha}`
  const last = async () => (o.stale ? await env.db.withOrg(k.orgId, (tx) => lastReady(tx, k.gitRepositoryId), { name: 'specs.trees.last' }) : null)
  let result: 'ready' | 'reading'
  try {
    let flight = flights.get(flightKey)
    if (!flight) {
      flight = startReading(env, o.host, o.ref, k, o.repo.provider).finally(() => flights.delete(flightKey))
      flights.set(flightKey, flight)
    }
    result = await flight
  } catch (err) {
    // the host limits calls or does not answer: what is known of an earlier commit is better than nothing
    const f = hostFailureOf(err)
    const known = f?.kind === 'rate_limited' || (f?.kind === 'unavailable' && f.retry) ? await last() : null
    if (known) return known.commitSha
    throw err
  }
  if (result === 'ready') return k.commitSha
  const row = await env.db.withOrg(
    k.orgId,
    async (tx) => {
      const now = env.now()
      const found = await rowOf(tx, k)
      if (found && found.state !== 'ready') await enqueueTreeRead(env.db, tx, k, now, found.busyUntil)
      return found
    },
    { name: 'specs.trees.queue' },
  )
  if (row?.state === 'ready') return k.commitSha
  const known = await last()
  if (known) return known.commitSha
  throw new TreeReadingError(row?.entries ?? 0, row?.busyUntil?.getTime() ?? null)
}

/** A file of `tree` with its blob: a list made from a comparison does not name the blobs of changed files. */
export async function knownBlob(host: GitHostClient, ref: RepoRef, tree: Pick<RepositoryTree, 'commitSha' | 'files'>, path: string): Promise<TreeFile | null> {
  const file = tree.files.get(path)
  if (!file || file.sha || !host.blobAt) return file ?? null
  const blob = await host.blobAt(ref, tree.commitSha, path)
  if (!blob) return file
  const known: TreeFile = { ...file, sha: blob.sha, size: blob.size }
  tree.files.set(path, known)
  return known
}

// ── the job ─────────────────────────────────────────────────────────────────

const JOB_BUCKET_MS = 600_000

/** Queues the job that reads the rest; at most one in ten minutes for each point the reading has reached. */
async function enqueueTreeRead(db: Db, tx: OrgTx, k: TreeKey, now: number, notBefore: Date | null): Promise<void> {
  const row = await rowOf(tx, k)
  const runAt = new Date(Math.max(now, notBefore?.getTime() ?? 0))
  await createJobQueue(db).enqueue(
    {
      kind: TREE_READ_JOB,
      payload: { repositoryId: k.gitRepositoryId, commit: k.commitSha },
      dedupeKey: `specs-trees:${k.gitRepositoryId}:${k.commitSha}:${row?.entries ?? 0}:${Math.floor(now / JOB_BUCKET_MS)}`,
      runAt,
      maxAttempts: TREE_READ_MAX_ATTEMPTS,
    },
    tx,
  )
}

export interface TreeReadJobDeps {
  env: () => TreeStoreEnv
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  /** Whether the repositories of this host may be read for the organisation (the kill switches). */
  enabled: (orgId: string, repo: ConnectedRepository) => boolean
  /** Checks the links that point into the project's connection, now that its files are known (or cannot be). */
  queueChecks: (tx: OrgTx, o: { projectId: string; repositoryId: string; commit: string; now: Date; after: 'read' | 'failed' }) => Promise<number>
}

/** The connections of the projects to a Git repository. */
async function connectionsOf(tx: OrgTx, gitRepositoryId: string): Promise<Array<{ projectId: string; repositoryId: string }>> {
  return tx.named('specs.trees.connections')<{ projectId: string; repositoryId: string }>`
    select c.project_id as "projectId", c.id as "repositoryId" from spec_project_repositories c
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} order by c.created_at, c.id`
}

/** One run of the job; exported for its tests. */
export async function runTreeRead(deps: TreeReadJobDeps, k: TreeKey, job: { attempt: number; maxAttempts: number }): Promise<void> {
  const env = deps.env()
  const limits = limitsOf(env)
  const started = env.now()
  const found = await env.db.withOrg(
    k.orgId,
    async (tx) => {
      const connections = await connectionsOf(tx, k.gitRepositoryId)
      const first = connections[0]
      return first ? { connections, repo: await connectedRepository(tx, first.projectId, first.repositoryId), row: await rowOf(tx, k) } : null
    },
    { name: 'specs.trees.job' },
  )
  // disconnected, or its list was dropped for a newer one
  if (!found?.row || found.repo.removed || !deps.enabled(k.orgId, found.repo)) return
  const { repo, connections } = found
  const queueChecks = (after: 'read' | 'failed') =>
    env.db.withOrg(
      k.orgId,
      async (tx) => {
        for (const c of connections) await deps.queueChecks(tx, { ...c, commit: k.commitSha, now: new Date(env.now()), after })
      },
      { name: 'specs.trees.checks' },
    )
  if (found.row.state === 'ready') return void (await queueChecks('read'))
  if (found.row.state === 'failed') return
  const at = env.now()
  const from = await env.db.withOrg(k.orgId, (tx) => claim(tx, k, new Date(at), new Date(at + limits.leaseMs)), { name: 'specs.trees.claim' })
  if (!from) {
    const now = await env.db.withOrg(k.orgId, (tx) => rowOf(tx, k), { name: 'specs.trees.job_again' })
    // completed in this moment by a request, which has nobody else's links checked
    if (now?.state === 'ready') return void (await queueChecks('read'))
    // somebody else reads it, or the host asked to wait: look again then
    if (now?.busyUntil && now.busyUntil.getTime() > at) throw new RetryJobAt(new Date(now.busyUntil.getTime() + 1000), 'The list is being read')
    return
  }
  const host = deps.host(k.orgId, repo)
  const ref: RepoRef = { orgId: k.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  let result: 'ready' | 'more' | 'dropped'
  try {
    result = await readSlice(env, host, ref, k, from, { pages: Number.POSITIVE_INFINITY, ms: limits.sliceMs })
  } catch (err) {
    const f = hostFailureOf(err)
    const wait = f?.kind === 'rate_limited' || (f?.kind === 'unavailable' && f.retry) ? f.retryAt : null
    const again = err instanceof TreeGoneError ? false : !f || f.kind === 'rate_limited' || (f.kind === 'unavailable' && f.retry)
    if (again && job.attempt < job.maxAttempts) {
      if (wait !== null) throw new RetryJobAt(new Date(Math.max(wait, env.now() + 1000)), 'The Git host limits calls')
      throw err
    }
    await markFailed(env, k, err)
    await queueChecks('failed')
    return
  }
  if (result === 'dropped') return
  if (result === 'more') {
    await env.db.withOrg(k.orgId, (tx) => enqueueTreeRead(env.db, tx, k, env.now(), null), { name: 'specs.trees.queue' })
    return
  }
  env.logger.info('The list of files of a repository is complete', {
    event: 'specs.trees.read',
    org_id: k.orgId,
    repository_id: k.gitRepositoryId,
    commit: k.commitSha.slice(0, 12),
    how: 'job',
    duration_ms: env.now() - started,
  })
  await queueChecks('read')
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** A long read leaves the other places of the worker free. */
const TREE_READ_PLACES: JobPlaces = { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) }

export function registerTreeReadJobs(registry: JobRegistry, deps: TreeReadJobDeps): void {
  if (registry.has(TREE_READ_JOB)) return
  registry.register(TREE_READ_JOB, {
    samplePayload: { repositoryId: '00000000-0000-4000-8000-000000000001', commit: 'a'.repeat(40) },
    maxAttempts: TREE_READ_MAX_ATTEMPTS,
    places: TREE_READ_PLACES,
    async handler(payload, ctx) {
      const { repositoryId, commit } = payload
      if (!ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof commit !== 'string' || !COMMIT.test(commit)) return
      await runTreeRead(deps, { orgId: ctx.orgId, gitRepositoryId: repositoryId, commitSha: commit }, { attempt: ctx.attempt, maxAttempts: ctx.maxAttempts })
    },
  })
}
