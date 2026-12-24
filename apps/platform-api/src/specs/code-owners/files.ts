/**
 * RPO-12: the CODEOWNERS file of a connected repository, read at the head of its default branch where the list of its files
 * is at hand: by the plan of a long recovery run, by the check of the code links (after a push, and once a day) or, without such
 * a link, after a push alone (`pushes.ts`), and when a person asks. The list says whether the file changed, so it is asked for once for each version of it.
 *
 * The text is kept in `spec_code_owner_files` and what it says in this instance's memory. It is data: names from it are
 * shown and compared, and never logged.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CODE_OWNERS_LIMITS, CODE_OWNERS_PLACES, CodeOwners, type CodeOwnersSyntax } from '@nexgile/shared/codebase-index/code-owners'
import type { AppDeps } from '../../http/deps.ts'
import type { Logger } from '../../observability/logger.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'
import { knownBlob } from '../design-docs/tree-store.ts'
import { blobUpTo, type GitHostClient, type RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { readContents, readFile, writeFile, type OwnersFileRow } from './store.ts'

export const CODE_OWNERS_FLAG = 'specs.code_owners'

export interface OwnersFileEnv {
  db: Db
  now: () => number
  /** The kill switch for the organisation. */
  codeOwners: (orgId: string) => boolean
}

export const codeOwnersOn = (deps: Pick<AppDeps, 'flags'>): OwnersFileEnv['codeOwners'] => (orgId) => deps.flags.isEnabled(CODE_OWNERS_FLAG, { orgId })

export type OwnedRepository = Pick<ConnectedRepository, 'id' | 'provider' | 'owner' | 'name'>

/** Azure DevOps and an imported repository have no rules of their own for the file: it is read as GitHub reads it. */
export const ownersSyntaxOf = (repo: Pick<ConnectedRepository, 'provider'>): CodeOwnersSyntax => (repo.provider === 'gitlab' ? 'gitlab' : 'github')

const PARSED = 200
/** How exact "read at" is of a file that stays the same. */
const SEEN_MS = 60_000
const parsed = new Map<string, CodeOwners>()

/** What a text says, once for each version of the file. */
function saysOf(blobSha: string, syntax: CodeOwnersSyntax, text: string): CodeOwners {
  const key = `${syntax}:${blobSha}`
  const known = parsed.get(key)
  const owners = known ?? CodeOwners.parse(text, syntax)
  parsed.delete(key)
  parsed.set(key, owners)
  if (parsed.size > PARSED) parsed.delete(parsed.keys().next().value!)
  return owners
}

/** PostgreSQL keeps no NUL, and a file with other bytes than text can be larger as text. */
function textOf(bytes: Uint8Array): string | null {
  const text = new TextDecoder().decode(bytes).replaceAll('\u0000', '')
  return Buffer.byteLength(text) > CODE_OWNERS_LIMITS.bytes ? null : text
}

/** The owners as the kept files have them, by the connection; a repository without a file, or with one that is too large, is not in it. */
export async function keptOwners(tx: OrgTx, files: readonly OwnersFileRow[], repositories: ReadonlyMap<string, Pick<ConnectedRepository, 'provider'>>): Promise<Map<string, CodeOwners>> {
  const out = new Map<string, CodeOwners>()
  const unknown: OwnersFileRow[] = []
  for (const f of files) {
    const repo = repositories.get(f.repositoryId)
    if (!repo || !f.blobSha) continue
    const known = parsed.get(`${ownersSyntaxOf(repo)}:${f.blobSha}`)
    if (known) out.set(f.repositoryId, known)
    else unknown.push(f)
  }
  // one after another: each can be a megabyte
  for (const f of unknown) {
    const [row] = await readContents(tx, [f.repositoryId])
    if (row && row.content !== null) out.set(f.repositoryId, saysOf(f.blobSha!, ownersSyntaxOf(repositories.get(f.repositoryId)!), row.content))
  }
  return out
}

/**
 * What the repository's file says at the commit of `tree`, and keeps it; null: it has none, it is too large, or the switch
 * is off. The host's errors are thrown.
 */
export async function ownersAt(env: OwnersFileEnv, orgId: string, host: GitHostClient, repo: OwnedRepository, tree: Pick<RepositoryTree, 'commitSha' | 'files' | 'truncated'>): Promise<CodeOwners | null> {
  if (!env.codeOwners(orgId)) return null
  const syntax = ownersSyntaxOf(repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const place = CODE_OWNERS_PLACES[syntax].find((p) => tree.files.get(p)?.type === 'blob' && !tree.files.get(p)?.link) ?? null
  const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { name: 'specs.code_owners.file' })
  const kept = await inOrg((tx) => readFile(tx, repo.id))
  const seen = { repositoryId: repo.id, commitSha: tree.commitSha, readAt: new Date(env.now()) }
  const again = () => inOrg(async (tx) => (await keptOwners(tx, [kept!], new Map([[repo.id, repo]]))).get(repo.id) ?? null)
  if (place === null) {
    // a list that was cut does not say that the file is gone
    if (tree.truncated && kept?.path) return again()
    await inOrg((tx) => writeFile(tx, { ...seen, path: null, blobSha: null }, kept?.path === null ? undefined : null))
    return null
  }
  const file = await knownBlob(host, ref, tree, place)
  if (!file?.sha) return kept?.path ? again() : null
  if (kept?.path === place && kept.blobSha === file.sha) {
    if (kept.commitSha !== tree.commitSha || env.now() - kept.readAt.getTime() > SEEN_MS) await inOrg((tx) => writeFile(tx, { ...kept, ...seen }, undefined))
    return again()
  }
  const bytes = file.size !== null && file.size > CODE_OWNERS_LIMITS.bytes ? null : await blobUpTo(host, ref, file.sha, CODE_OWNERS_LIMITS.bytes)
  const text = bytes && textOf(bytes)
  await inOrg((tx) => writeFile(tx, { ...seen, path: place, blobSha: file.sha }, text))
  return text === null ? null : saysOf(file.sha, syntax, text)
}

/** The same where the list of files was read for something else: that goes on when the file cannot be read, and the next time tries again. */
export async function refreshOwners(env: OwnersFileEnv & { logger: Logger }, input: { orgId: string; host: GitHostClient; repo: OwnedRepository; tree: Parameters<typeof ownersAt>[4] }): Promise<void> {
  try {
    await ownersAt(env, input.orgId, input.host, input.repo, input.tree)
  } catch (err) {
    env.logger.warn('The code owners of a repository could not be read', { event: 'specs.code_owners.refresh_failed', repository_id: input.repo.id, error_name: err instanceof Error ? err.name : typeof err })
  }
}
