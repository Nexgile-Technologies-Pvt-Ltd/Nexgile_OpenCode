/**
 * The right that the credential of a connection lacks for the review of a repository (PRQ-3), as the page of the reviews names it, in the words of the host.
 * It is kept with the repository when the host refuses a call for it, and forgotten when the same kind of call works again.
 */
import type { ReviewEnv } from './env.ts'
import type { HostTrouble } from './host.ts'
import type { ReviewProduct } from './hosts/words.ts'
import type { ReviewRepositoryRow } from './store.ts'

/** What Nexgile wanted to do: read the pull request, write comments, show the check. */
export type RightFor = 'read' | 'comments' | 'status'
const FOR: Readonly<Record<string, RightFor>> = {
  open: 'read', pull_request: 'read', files: 'read', threads: 'read', answers: 'read', comment_read: 'read',
  review: 'comments', solved: 'comments', answer: 'comments', summary: 'comments', check: 'status',
}

/**
 * What a call needs when the host refuses it and does not say why. GitLab: a Reporter comments, a Developer sets the status of a commit
 * (https://docs.gitlab.com/user/permissions/); Azure DevOps: https://learn.microsoft.com/en-us/azure/devops/organizations/security/permissions#git-repository-object-level.
 */
const USUAL: Readonly<Partial<Record<ReviewProduct, Record<RightFor, string>>>> = {
  gitlab: { read: 'read_api', comments: 'api, role Reporter', status: 'api, role Developer' },
  azure_devops: { read: 'Read', comments: 'Contribute to pull requests', status: 'Contribute to pull requests' },
  bitbucket_cloud: { read: 'pullrequest', comments: 'pullrequest', status: 'repository' },
  bitbucket_server: { read: 'Repository read', comments: 'Repository read', status: 'Repository read' },
}

/** Of GitLab alone: who may not set the status of a commit may comment all the same. Elsewhere, and where the scope is missing, both need the same. */
const onlyStatus = (product: ReviewProduct, right: string | null): boolean => product === 'gitlab' && right === USUAL.gitlab!.status

export interface RightNotes {
  /** Whether comments were refused when something was written last: then nobody is paid before it is tried again. */
  forbidsWriting(): Promise<boolean>
  missing(op: string, trouble: HostTrouble): Promise<void>
  works(op: string): Promise<void>
}

export function rightNotes(env: Pick<ReviewEnv, 'db' | 'now' | 'logger'>, orgId: string, repository: Pick<ReviewRepositoryRow, 'id' | 'missingFor' | 'missingRight'>, product: ReviewProduct): RightNotes {
  let known = repository.missingFor === null ? null : { what: repository.missingFor, right: repository.missingRight }
  const put = async (next: { what: RightFor; right: string } | null, before: RightFor | null): Promise<void> => {
    known = next
    await env.db.withOrg(
      orgId,
      (tx) => tx.named('review.missing_right')`
        update review_repositories set missing_right = ${next?.right ?? null}, missing_for = ${next?.what ?? null}, missing_since = ${next ? new Date(env.now()) : null}
        where org_id = ${tx.orgId} and repository_id = ${repository.id} and (missing_right, missing_for) is distinct from (${next?.right ?? null}::text, ${next?.what ?? null}::text) and (${before}::text is null or missing_for = ${before}::text)`,
      { name: 'review.missing_right' },
    )
  }
  return {
    async forbidsWriting() {
      const [now] = await env.db.withOrg(
        orgId,
        (tx) => tx.named('review.right_now')<{ what: RightFor | null; right: string | null }>`select missing_for as what, missing_right as right from review_repositories where org_id = ${tx.orgId} and repository_id = ${repository.id}`,
        { name: 'review.right_now' },
      )
      known = now?.what ? { what: now.what, right: now.right } : null
      return known !== null && known.what !== 'read' && !(known.what === 'status' && onlyStatus(product, known.right))
    },
    async missing(op, trouble) {
      const what = FOR[op]
      const right = trouble.kind !== 'lost' ? null : (trouble.right ?? (trouble.status === '403' && what ? (USUAL[product]?.[what] ?? null) : null))
      if (!what || !right || (known?.what === what && known.right === right)) return
      env.logger.warn('The connection may not do what the review of a repository needs', { event: 'review.right_missing', org_id: orgId, repository_id: repository.id, for: what, right })
      await put({ what, right: right.slice(0, 200) }, null)
    },
    async works(op) {
      if (known && FOR[op] === known.what) await put(null, known.what as RightFor)
    },
  }
}
