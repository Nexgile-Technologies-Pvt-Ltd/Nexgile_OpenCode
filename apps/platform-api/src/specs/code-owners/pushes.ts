/**
 * RPO-12: the CODEOWNERS file after a push to a repository that no document links code of. The checks of the code links
 * (`design-docs/push-rechecks.ts`) read the file with the list of files that they need; without a link there is no check, and
 * a requirement can still name code of the repository as its source, whose owners are then proposed.
 */
import { CODE_OWNERS_PLACES } from '@nexgile/shared/codebase-index/code-owners'
import { RetryJobAt } from '../../jobs/registry.ts'
import type { GitPush } from '../../modules/git/push.ts'
import { defaultBranchTree, failureOf, type LinkCheckEnv } from '../design-docs/link-check.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { TreeReadingError } from '../design-docs/tree-store.ts'
import { readFile } from './store.ts'

/** How long the job waits for the first list of a large repository before it asks again. */
const READING_WAIT_MS = 60_000
const PLACES = new Set(Object.values(CODE_OWNERS_PLACES).flat())

/** The push says all files it changed, and none is one that can name owners. */
export const keepsOwners = (push: Pick<GitPush, 'files' | 'complete'>): boolean => push.complete && !push.files.some((path) => PLACES.has(path))

export interface OwnersAfterPush {
  projectId: string
  /** The project's connection. */
  repositoryId: string
  /** `keepsOwners` of the push: the file is only read when it never was. */
  sameOwners?: boolean
}

/** Reads the file at the head of the default branch, through `env.owners`; throws when another try may work. */
export async function readOwnersAfterPush(env: LinkCheckEnv, orgId: string, p: OwnersAfterPush): Promise<void> {
  const { repo, isKnown } = await env.db.withOrg(
    orgId,
    async (tx) => ({ repo: (await projectRepositories(tx, p.projectId)).find((r) => r.id === p.repositoryId), isKnown: (await readFile(tx, p.repositoryId)) !== null }),
    { name: 'specs.code_owners.push' },
  )
  if (!repo || repo.removed || (p.sameOwners && isKnown) || (env.supported && !env.supported(orgId, repo))) return
  const host = env.host(orgId, repo)
  try {
    const tree = await defaultBranchTree(env, host, { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo)
    await env.owners?.({ orgId, host, repo, tree })
  } catch (err) {
    if (err instanceof TreeReadingError) throw new RetryJobAt(new Date(err.resumeAt ?? env.now() + READING_WAIT_MS), 'The list of files is still being read')
    const f = failureOf(err, env.now())
    if (f.retry instanceof Date) throw new RetryJobAt(f.retry, 'The Git host limits calls')
    if (f.retry === 'backoff') throw err
    env.logger.warn('The code owners of a repository could not be read after a push', { event: 'specs.code_owners.push_unread', org_id: orgId, repository_id: repo.id, error: f.error, github_status: f.githubStatus })
  }
}
