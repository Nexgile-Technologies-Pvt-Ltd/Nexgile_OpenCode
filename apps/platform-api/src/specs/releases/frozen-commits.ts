/**
 * #1325: the commits of a frozen release's branches (docs/specs/releases.md "Ask about the code of a release"). A branch
 * moves on after the freeze. So right after the transaction of a freeze the Git host is asked once for each branch that the
 * release names, and the commit is kept beside it (`spec_release_repositories.frozen_commit`).
 *
 * - The repository's **default branch** gets the changes of every day, so the release's code is read at the kept commit
 *   (`readAt`). Any other branch is one of the release itself, `release/5`: its fixes belong to the release, and it is
 *   read as it is. The page of the release says the commit of both.
 * - A host that does not answer in time or no longer has the branch keeps nothing and stops no freeze. The branch is then
 *   read as it is, and the agent is told so (mcp/tools/code-releases.ts).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { ReleaseCheck, ReleaseRepositoryInput } from '@nexgile/platform-client'
import type { Logger } from '../../observability/logger.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import type { RepositoryPlace } from '../repo-sync/hosts.ts'

/** How long the answer of a freeze waits for the Git hosts, all of them together. */
const WAIT_MS = 5_000
const COMMIT = /^[0-9a-f]{40,64}$/

export interface FrozenCommitsEnv {
  db: Db
  logger: Logger
  host: (orgId: string, repo: RepositoryPlace) => Pick<GitHostClient, 'getBranchHead'>
  waitMs?: number
}

/**
 * The kind and the name of what stands for the code, of `spec_release_repositories c` and its `repositories g`: the kept
 * commit in place of the default branch.
 */
export const readAt = (tx: OrgTx) => {
  const kept = tx.fragment`c.ref_type = 'branch' and c.frozen_commit is not null and c.ref = g.default_branch`
  return { type: tx.fragment`case when ${kept} then 'commit' else c.ref_type end`, name: tx.fragment`case when ${kept} then c.frozen_commit else c.ref end` }
}

const repoOf = (orgId: string, row: { gitRepositoryId: string; fullName: string }): RepoRef => {
  const [owner = '', ...name] = row.fullName.split('/')
  return { orgId, repositoryId: row.gitRepositoryId, owner, name: name.join('/') }
}

/** Waits for the answers of the Git hosts, all of them together, and no longer than the freeze waits. */
async function inTime(env: Pick<FrozenCommitsEnv, 'waitMs'>, asked: ReadonlyArray<Promise<void>>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.all(asked), new Promise<void>((done) => (timer = setTimeout(done, env.waitMs ?? WAIT_MS)))])
  clearTimeout(timer)
}

interface BranchRow extends RepositoryPlace {
  id: string
  fullName: string
  branch: string
}

/** Asks the Git hosts for the commits of the branches that these releases name, and keeps them. Never throws. */
export async function keepBranchCommits(env: FrozenCommitsEnv, orgId: string, releaseIds: readonly string[]): Promise<void> {
  if (releaseIds.length === 0) return
  try {
    const rows = await env.db.withOrg(
      orgId,
      (tx) => tx.named('specs.releases.freeze.branches')<BranchRow>`
        select c.id, c.ref as branch, g.id as "gitRepositoryId", g.installation_id as "installationId", g.provider, g.full_name as "fullName"
        from spec_release_repositories c
        join spec_releases r on r.org_id = c.org_id and r.id = c.release_id and r.state = 'frozen' and r.deleted_at is null
        join spec_project_repositories p on p.org_id = c.org_id and p.id = c.repository_id
        join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id and g.removed_at is null
        where c.org_id = ${tx.orgId} and c.release_id = any(${`{${releaseIds.join(',')}}`}::uuid[]) and c.ref_type = 'branch' and c.frozen_commit is null
        order by c.id`,
      { name: 'specs.releases.freeze.branches' },
    )
    if (rows.length === 0) return
    const found = new Map<string, string>()
    let failed = 0
    const ask = async (row: BranchRow) => {
      const head = await env.host(orgId, row).getBranchHead(repoOf(orgId, row), row.branch)
      if (head && COMMIT.test(head.commitSha)) found.set(row.id, head.commitSha)
    }
    await inTime(env, rows.map((row) => ask(row).catch(() => void failed++)))
    const kept = [...found].map(([id, commit]) => ({ id, commit }))
    if (kept.length > 0)
      await env.db.withOrg(
        orgId,
        (tx) => tx.named('specs.releases.freeze.commits')`
          update spec_release_repositories c set frozen_commit = k.commit
          from jsonb_to_recordset((${{ v: kept }}::jsonb) -> 'v') as k(id uuid, commit text)
          where c.org_id = ${tx.orgId} and c.id = k.id and c.frozen_commit is null`,
        { name: 'specs.releases.freeze.commits' },
      )
    env.logger.info('The commits of a frozen release were read', { event: 'specs.release.commits_kept', org_id: orgId, releases: releaseIds.length, branches: rows.length, kept: kept.length, failed })
  } catch (err) {
    env.logger.warn('The commits of a frozen release could not be kept', { event: 'specs.release.commits_failed', org_id: orgId, releases: releaseIds.length, err: err as Error })
  }
}

export interface CodeCheckEnv extends Pick<FrozenCommitsEnv, 'db' | 'waitMs'> {
  host: (orgId: string, repo: RepositoryPlace) => Pick<GitHostClient, 'getReleaseCommit' | 'assertReadable'>
}

/**
 * What the Git hosts say they do not have, of the code that a release would name: asked before a freeze, since a frozen
 * release keeps a typing mistake for good. A host that does not answer, or that no longer shows the repository, says
 * nothing about it. The versions of uploaded code are on no host and are not asked about.
 */
export async function codeNotFound(env: CodeCheckEnv, orgId: string, projectId: string, wanted: readonly ReleaseRepositoryInput[]): Promise<NonNullable<ReleaseCheck['codeMissing']>> {
  if (wanted.length === 0) return []
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.releases.check.code')<RepositoryPlace & { id: string; fullName: string }>`
      select p.id, g.id as "gitRepositoryId", g.installation_id as "installationId", g.provider, g.full_name as "fullName"
      from spec_project_repositories p join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id and g.removed_at is null
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = any(${`{${wanted.map((w) => w.repositoryId).join(',')}}`}::uuid[]) and g.provider <> 'import'`,
    { name: 'specs.releases.check.code' },
  )
  const missing = new Set<ReleaseRepositoryInput>()
  await inTime(
    env,
    wanted.map(async (w) => {
      const row = rows.find((r) => r.id === w.repositoryId)
      if (!row) return
      try {
        const [host, repo] = [env.host(orgId, row), repoOf(orgId, row)]
        if (await host.getReleaseCommit(repo, { type: w.refType, name: w.ref })) return
        await host.assertReadable?.(repo)
        missing.add(w)
      } catch {
        // not known, so nothing is said
      }
    }),
  )
  return wanted.filter((w) => missing.has(w)).map((w) => ({ ...w, fullName: rows.find((r) => r.id === w.repositoryId)!.fullName }))
}
