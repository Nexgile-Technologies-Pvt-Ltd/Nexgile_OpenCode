/**
 * Reads the files with the rules of a team (PRQ-2, rules.ts) from a branch of the code host, never from a pull request, and keeps them with the commit that
 * they were read at. While the branch is at that commit, nothing is read again; at the next one only files that are new or changed.
 *
 * A host that lists a repository in one call (GitHub) tells where such files are. For one that lists it page by page, and for a repository that is too large
 * to be listed, they are looked for in the folders of the files that a review is about.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../modules/directory/store.ts'
import { listOfCommit } from '../specs/design-docs/tree-store.ts'
import { textOfSource } from '../specs/repo-sync/files-once.ts'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../specs/repo-sync/git-host.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import type { ReviewEnv } from './env.ts'
import { HostTrouble } from './host.ts'
import { foldersOf, RULES_FILE, RULES_LIMITS, ruleFileOf, type RuleFile } from './rules.ts'
import type { ReviewRepositoryRow } from './store.ts'

const AT_ONCE = 6
/** Of the files of one branch so much is kept. */
const KEPT_BYTES = 3_000_000

export interface BranchRules {
  branch: string
  commit: string
  files: RuleFile[]
  readAt: Date
}

interface Kept {
  commit: string
  files: RuleFile[]
  /** Null: the whole repository was looked through. */
  folders: string[] | null
  readAt: Date
}

type RulesEnv = Pick<ReviewEnv, 'db' | 'now' | 'files'>

export const refOf = (orgId: string, repository: Pick<ReviewRepositoryRow, 'id' | 'fullName'>): RepoRef => {
  const cut = repository.fullName.lastIndexOf('/')
  return { orgId, repositoryId: repository.id, owner: repository.fullName.slice(0, Math.max(0, cut)), name: repository.fullName.slice(cut + 1) }
}

/** What a trouble of the Git host means for a review: the same three things as for its comments. Any other error as it is. */
export function troubleOf(err: unknown, op: string): unknown {
  const failure = hostFailureOf(err)
  if (!failure) return err
  const status = failure.status === null ? failure.kind : String(failure.status)
  if (failure.kind === 'rate_limited') return new HostTrouble('wait', op, failure.retryAt, status)
  // GitHub refuses a write that the App may not do with 403, and asking again changes nothing
  if (failure.kind === 'unavailable' && failure.status !== 401 && failure.status !== 403) return new HostTrouble('away', op, failure.retryAt, status)
  return new HostTrouble('lost', op, null, status)
}

/** The host of the repository's files, or null: it has none that this service reads. */
export function filesOf(env: Pick<ReviewEnv, 'files'>, orgId: string, repository: ReviewRepositoryRow, how: 'read' | 'write'): GitHostClient | null {
  if (!repository.installationId || !env.files.isHostOn(orgId, repository.provider)) return null
  return env.files[how](orgId, { installationId: repository.installationId, gitRepositoryId: repository.id, provider: repository.provider })
}

const isRules = (path: string): boolean => path === RULES_FILE || path.endsWith(`/${RULES_FILE}`)
const depth = (path: string): number => path.split('/').length

async function atOnce<A, B>(list: readonly A[], work: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = []
  for (let i = 0; i < list.length; i += AT_ONCE) out.push(...(await Promise.all(list.slice(i, i + AT_ONCE).map(work))))
  return out
}

async function readOne(host: GitHostClient, ref: RepoRef, commit: string, path: string, before: ReadonlyMap<string, RuleFile>, entry: GitTreeEntry | null): Promise<RuleFile | null> {
  if (entry?.mode === '120000') return { path, sha: entry.sha, state: 'link', text: '' }
  const known = before.get(path)
  if (entry && known && known.sha === entry.sha) return known
  if (entry?.size !== undefined && entry.size > RULES_LIMITS.fileBytes) return ruleFileOf(path, entry.sha, null)
  const file = await host.readFileAt(ref, commit, path, RULES_LIMITS.fileBytes)
  if (!file) return null
  return ruleFileOf(path, file.sha, file.bytes === null ? null : textOfSource(file.bytes))
}

/**
 * The rules on `branch` now. `changed`: the files that they are for; null: whatever is known without looking into every folder. Null: there is no such branch.
 * Rejects with {@link HostTrouble}.
 */
export async function readRules(env: RulesEnv, orgId: string, repository: ReviewRepositoryRow, branch: string, changed: readonly string[] | null): Promise<BranchRules | null> {
  const host = filesOf(env, orgId, repository, 'read')
  if (!host) throw new HostTrouble('lost', 'rules.host')
  const ref = refOf(orgId, repository)
  const folders = foldersOf(changed ?? []).slice(0, RULES_LIMITS.folders)
  try {
    const head = await host.getBranchHead(ref, branch)
    if (!head) {
      await host.assertReadable?.(ref)
      return null
    }
    const kept = await env.db.withOrg(orgId, (tx) => keptRules(tx, repository.id, branch), { name: 'review.rules_kept' })
    if (kept && kept.commit === head.commitSha && (kept.folders === null || folders.every((f) => kept.folders!.includes(f)))) {
      return { branch, commit: kept.commit, files: kept.files, readAt: kept.readAt }
    }
    const before = new Map((kept?.files ?? []).map((f) => [f.path, f]))
    const list = host.readTreePage ? null : await listOfCommit(env.db, host, ref, repository.id, head)
    let files: RuleFile[]
    let looked: string[] | null = null
    if (list && !list.truncated) {
      const entries = list.entries.filter((e) => e.type === 'blob' && isRules(e.path)).sort((a, b) => depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : 1))
      files = (await atOnce(entries.slice(0, RULES_LIMITS.files), (e) => readOne(host, ref, head.commitSha, e.path, before, e))).filter((f) => f !== null)
    } else {
      // at the same commit what was looked at before still holds
      const same = kept?.commit === head.commitSha ? (kept.folders ?? []) : []
      const more = folders.filter((f) => !same.includes(f))
      files = [
        ...(same.length > 0 ? kept!.files : []),
        ...(await atOnce(more, (f) => readOne(host, ref, head.commitSha, f === '' ? RULES_FILE : `${f}/${RULES_FILE}`, before, null))).filter((f) => f !== null),
      ]
      looked = [...same, ...more]
    }
    let bytes = 0
    files = files.map((f) => ((bytes += Buffer.byteLength(f.text)) <= KEPT_BYTES ? f : { ...f, state: 'too_large', text: '' }))
    const readAt = new Date(env.now())
    await env.db.withOrg(orgId, (tx) => keepRules(tx, repository.id, branch, { commit: head.commitSha, files, folders: looked, readAt }), { name: 'review.rules_keep' })
    return { branch, commit: head.commitSha, files, readAt }
  } catch (err) {
    throw troubleOf(err, 'rules.read')
  }
}

export async function keptRules(tx: OrgTx, repositoryId: string, branch: string): Promise<Kept | null> {
  const [row] = await tx.named('review.rules_kept')<Kept>`
    select commit_sha as commit, files, folders, read_at as "readAt" from review_rules where org_id = ${tx.orgId} and repository_id = ${repositoryId} and branch = ${branch}`
  return row ?? null
}

async function keepRules(tx: OrgTx, repositoryId: string, branch: string, rules: Kept): Promise<void> {
  // PostgreSQL takes no text with a NUL, and `ruleFileOf` keeps none
  await tx.named('review.rules_keep')`
    insert into review_rules (org_id, repository_id, branch, commit_sha, files, folders, read_at)
    values (${tx.orgId}, ${repositoryId}, ${branch.slice(0, 255)}, ${rules.commit}, (${{ v: rules.files }}::jsonb) -> 'v', ${rules.folders && textArray(rules.folders)}::text[], ${rules.readAt})
    on conflict (org_id, repository_id, branch) do update set commit_sha = excluded.commit_sha, files = excluded.files, folders = excluded.folders, read_at = excluded.read_at`
}
