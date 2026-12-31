/**
 * The files of a repository at one commit, as its wiki reads them (docs/cloud/repository-wiki.md): from the Git host, through the
 * connection that the organisation has, without a workspace. Which files count is said by the rules that the code index and the
 * coverage of a project use (`RepositoryRules`): no copied library, nothing that a tool wrote, nothing of `.nexgileignore`.
 */
import type { Db } from '@nexgile/db'
import type { WikiProblem } from '@nexgile/platform-client'
import { RepositoryRules, RULE_FILE_MAX_BYTES, ruleFilesOf } from '@nexgile/shared/codebase-index/repository-rules'
import { listOfCommit, loadTree, TREE_STORE_LIMITS } from '../specs/design-docs/tree-store.ts'
import { textOfSource } from '../specs/repo-sync/files-once.ts'
import { blobUpTo, gitBlobSha, type GitHostClient, type GitTreeEntry, type RepoRef } from '../specs/repo-sync/git-host.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import type { RepositoryPlace } from '../specs/repo-sync/hosts.ts'
import { READ_LIMITS, type RepoFile } from './choose.ts'
import { readFile, type ReadFile } from './reading.ts'
import type { RepositoryRow } from './store.ts'

export interface SourceEnv {
  db: Pick<Db, 'withOrg'>
  host: (orgId: string, repository: RepositoryPlace) => GitHostClient
  /** Whether the files of this kind of host are read for the organisation now. */
  isHostOn: (orgId: string, provider: string) => boolean
}

/** The repository cannot be read. `retryAt`: when it may be possible again (ms); null: soon; not there: only when somebody does something. */
export class SourceError extends Error {
  override readonly name = 'SourceError'
  constructor(
    readonly problem: WikiProblem,
    readonly retryAt?: number | null,
  ) {
    super(`The repository cannot be read: ${problem}`)
  }
}

/** The error of a Git host as one of the wiki's; any other as it is. */
export function sourceErrorOf(err: unknown): unknown {
  if (err instanceof SourceError) return err
  const failure = hostFailureOf(err)
  if (!failure) return err
  switch (failure.kind) {
    case 'rate_limited':
      return new SourceError('host', failure.retryAt)
    case 'unavailable':
      return failure.retry ? new SourceError('host', failure.retryAt) : new SourceError('host')
    case 'gone':
      return new SourceError('host_access')
    default:
      return new SourceError('host_access')
  }
}

export const refOf = (orgId: string, repository: Pick<RepositoryRow, 'id' | 'fullName'>): RepoRef => {
  const cut = repository.fullName.lastIndexOf('/')
  return { orgId, repositoryId: repository.id, owner: repository.fullName.slice(0, Math.max(0, cut)), name: repository.fullName.slice(cut + 1) }
}

export interface Connected {
  orgId: string
  repository: RepositoryRow
  host: GitHostClient
  ref: RepoRef
}

export function connected(env: SourceEnv, orgId: string, repository: RepositoryRow): Connected {
  if (repository.provider === 'generic') throw new SourceError('plain_server')
  if (!env.isHostOn(orgId, repository.provider)) throw new SourceError('host', null)
  try {
    const host = env.host(orgId, { installationId: repository.installationId, gitRepositoryId: repository.id, provider: repository.provider })
    return { orgId, repository, host, ref: refOf(orgId, repository) }
  } catch {
    // the GitHub App is not configured, or the connection is of a kind that this service does not read
    throw new SourceError('host_access')
  }
}

/** The commit that the default branch is at. */
export async function headOf({ host, ref, repository }: Connected): Promise<{ commitSha: string; treeSha: string }> {
  if (!repository.defaultBranch) throw new SourceError('no_branch')
  try {
    const head = await host.getBranchHead(ref, repository.defaultBranch)
    if (head) return head
    await host.assertReadable?.(ref)
  } catch (err) {
    throw sourceErrorOf(err)
  }
  throw new SourceError('no_branch')
}

/** Every entry of a commit's tree, whatever the rules say of it. */
export async function entriesAt(env: Pick<SourceEnv, 'db'>, { orgId, host, ref, repository }: Connected, at: { commitSha: string; treeSha: string }): Promise<GitTreeEntry[]> {
  if (!host.readTreePage) return (await listOfCommit(env.db, host, ref, repository.id, at)).entries
  const kept = await loadTree(env.db, { orgId, gitRepositoryId: repository.id, commitSha: at.commitSha })
  // one that was made from a comparison does not know the blob of each file
  if (kept && kept.entries.every((entry) => entry.sha !== '')) return kept.entries
  const entries: GitTreeEntry[] = []
  let cursor: string | null = null
  do {
    const page = await host.readTreePage(ref, at.commitSha, cursor)
    if (!page) break
    entries.push(...page.entries)
    cursor = page.next
  } while (cursor !== null && entries.length < TREE_STORE_LIMITS.entries)
  return entries
}

/** Characters of the texts that one source keeps in memory. */
const KEPT_CHARS = 30_000_000
const AT_ONCE = 6

export interface Source {
  commit: string
  /** The repository's own files, those that are left out by the wiki too. */
  files: ReadonlyMap<string, RepoFile>
  /** A file as text; null when it is not there, is too large or is none. */
  read(path: string): Promise<ReadFile | null>
  /** The same for several, in their order, a few at a time. */
  readAll(paths: readonly string[]): Promise<Array<ReadFile | null>>
}

export async function openSource(env: SourceEnv, at: Connected, commit: { commitSha: string; treeSha: string }, isStopped: () => boolean = () => false): Promise<Source> {
  const { host, ref } = at
  let entries: GitTreeEntry[]
  const files = new Map<string, RepoFile>()
  try {
    entries = (await entriesAt(env, at, commit)).filter((entry) => entry.type === 'blob' && entry.mode !== '120000')
    const bySha = new Map(entries.map((entry) => [entry.path, entry]))
    const ruleFiles = []
    for (const path of ruleFilesOf(bySha.keys())) {
      const bytes = await blobUpTo(host, ref, bySha.get(path)!.sha, RULE_FILE_MAX_BYTES)
      if (bytes) ruleFiles.push({ path, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) })
    }
    const rules = new RepositoryRules({ files: entries.map((entry) => entry.path), ruleFiles, blobs: true })
    let seen = 0
    for (const { path, sha, size } of entries) {
      if (++seen % 5_000 === 0) await new Promise<void>((resolve) => setImmediate(resolve))
      if (rules.verdict(path, size ?? null).verdict === 'indexed') files.set(path, { path, sha, size: size ?? null })
    }
  } catch (err) {
    throw sourceErrorOf(err)
  }

  const texts = new Map<string, ReadFile | null>()
  const asked = new Map<string, Promise<ReadFile | null>>()
  let chars = 0
  const sizeOf = (file: ReadFile | null) => file?.lines.reduce((sum, line) => sum + line.length + 1, 0) ?? 0
  const fetchFile = async (path: string): Promise<ReadFile | null> => {
    const file = files.get(path)
    if (!file || (file.size ?? 0) > READ_LIMITS.fileBytes) return null
    if (isStopped()) throw new SourceError('stopped')
    let bytes: Uint8Array | null
    try {
      bytes = await blobUpTo(host, ref, file.sha, READ_LIMITS.fileBytes)
    } catch (err) {
      throw sourceErrorOf(err)
    }
    if (!bytes) return null
    const text = textOfSource(bytes)
    return text.includes('\0') ? null : readFile(path, file.sha, text)
  }
  const read = (path: string): Promise<ReadFile | null> => {
    const known = texts.get(path)
    if (known !== undefined) return Promise.resolve(known)
    const going = asked.get(path)
    if (going) return going
    const one = fetchFile(path)
      .then((file) => {
        texts.set(path, file)
        chars += sizeOf(file)
        for (const [oldest, old] of texts) {
          if (chars <= KEPT_CHARS || oldest === path) break
          texts.delete(oldest)
          chars -= sizeOf(old)
        }
        return file
      })
      .finally(() => asked.delete(path))
    asked.set(path, one)
    return one
  }
  return {
    commit: commit.commitSha,
    files,
    read,
    async readAll(paths) {
      const out: Array<ReadFile | null> = Array.from({ length: paths.length }, () => null)
      let next = 0
      let failed: { err: unknown } | null = null
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          while (next < paths.length && !failed) {
            const i = next++
            try {
              out[i] = await read(paths[i]!)
            } catch (err) {
              failed ??= { err }
            }
          }
        }),
      )
      if (failed) throw (failed as { err: unknown }).err
      return out
    },
  }
}

/** The text of one file at a commit, whether or not the wiki reads it: its settings file, or lines that a person names. */
export async function textAt({ host, ref }: Connected, commit: string, path: string, maxBytes: number): Promise<{ text: string; sha: string } | null> {
  try {
    const file = await host.readFileAt(ref, commit, path, maxBytes)
    if (!file?.bytes) return null
    const text = textOfSource(file.bytes)
    return text.includes('\0') ? null : { text, sha: file.sha ?? gitBlobSha(file.bytes) }
  } catch (err) {
    throw sourceErrorOf(err)
  }
}
