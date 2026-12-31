/** Who may read what the reviews of a repository say (PRQ-1, PRQ-2): one place for all routes. */
import type { OrgTx } from '@nexgile/db'
import { prRepoOf, requestHostOf } from '@nexgile/shared/threads/pull-requests'
import { type Who } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import { actingPerson, actsAsPerson } from '../http/acting.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { isReadByPerson } from '../modules/git/git-settings.ts'
import { personRepositoryAccess } from '../modules/repository-rights/person-access.ts'
import { cut } from '../modules/identity/store.ts'
import { openOf, type OpenRepositories } from '../security/findings/access.ts'
import { canBeReviewed } from './hosts.ts'
import { reviewRepository, type ReviewRepositoryRow } from './store.ts'

/** Who asks: null for a service token, behind which there is no person. */
export function personOf(ctx: RequestContext): string | null {
  const p = ctx.principal
  if (p.kind === 'user' || p.kind === 'oauth') return p.userId
  return p.kind === 'api_token' && p.tokenKind === 'personal' ? p.userId : null
}

/** The signed-in person, or the one of a token that keeps the settings in code. */
export const signedIn = actingPerson

export const sourceOf = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) })

/** The repository, when this person may read what is written about its code; else 404, as for one that does not exist. */
export async function readableRepository(deps: AppDeps, ctx: RequestContext, orgId: string, which: { repositoryId: string } | { fullName: string } | { url: string }): Promise<ReviewRepositoryRow> {
  const person = personOf(ctx)
  const { repository, isLimited } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const id = 'repositoryId' in which ? which.repositoryId : 'url' in which ? await idByUrl(tx, which.url) : await idByName(tx, which.fullName)
      return { repository: id === null ? null : await reviewRepository(tx, id), isLimited: await isReadByPerson(tx) }
    },
    { ...(person ? { userId: person } : {}), name: 'review.readable' },
  )
  if (!repository || !canBeReviewed(repository.provider)) throw new ApiError('not_found')
  if (!isLimited || !repository.isPrivate) return repository
  const access = person && (await personRepositoryAccess({ db: deps.db, git: deps.git, now: deps.now }, { orgId, userId: person, repositoryIds: [repository.id] }))
  if (!access || !access.readable.includes(repository.id)) throw new ApiError('not_found')
  return repository
}

/** By `owner/name`, as the host writes it in whatever letters; one that was removed and connected again is there twice. */
async function idByName(tx: OrgTx, fullName: string, provider: string | null = null): Promise<string | null> {
  const rows = await tx.named('review.repository_by_name')<{ id: string; provider: string }>`
    select id, provider from repositories where org_id = ${tx.orgId} and lower(full_name) = ${fullName.toLowerCase()} order by removed_at is null desc, id desc limit 100`
  return rows.find((r) => canBeReviewed(r.provider) && (provider === null || r.provider === provider))?.id ?? null
}

/**
 * By the page of a pull request. Its address begins with that of the repository, which tells two servers apart that have a repository of the same name.
 * Azure DevOps has more than one address for a repository (an older host, no project where it has the repository's name), and GitHub is
 * one server for all, which a workspace may know under another name than platform-api, as in the local stack: there the name counts.
 */
async function idByUrl(tx: OrgTx, url: string): Promise<string | null> {
  const page = url.replace(/[?#].*$/, '').toLowerCase()
  const rows = await tx.named('review.repository_by_url')<{ id: string; provider: string }>`
    select id, provider from repositories where org_id = ${tx.orgId} and html_url <> '' and starts_with(${`${page}/`}, rtrim(lower(html_url), '/') || '/')
    order by length(html_url) desc, removed_at is null desc, id desc limit 100`
  const found = rows.find((r) => canBeReviewed(r.provider))
  if (found) return found.id
  const host = requestHostOf(url)
  const fullName = host === undefined || host === 'azure_devops' ? prRepoOf(url) : undefined
  return fullName === undefined ? null : idByName(tx, fullName, host ?? 'github')
}

/**
 * The repositories whose numbers somebody sees: whoever says which repositories are reviewed (`git.installation.manage`) all of them; everybody else those of the workspaces that they may open, and of these only the
 * ones that they can open on the code host, where the organisation says that the host decides (BRN-4). Where each person sees what they may read there (CTL-5), that holds for whoever
 * says which ones are reviewed too. A service token stands for the organisation; where
 * the host decides there is nobody whom it could ask about, so only public ones are left.
 */
export async function numberedRepositories(deps: AppDeps, ctx: RequestContext, orgId: string, who: Who): Promise<OpenRepositories> {
  const person = personOf(ctx)
  // CLI-10: a service token that keeps the settings in code says it for the organisation
  const isAll = (person !== null || actsAsPerson(ctx)) && memberAllows(who, 'git.installation.manage')
  if (isAll && (person === null || !(await deps.rights.byPerson(orgId)))) return { ids: null, problem: null }
  const ids = await deps.db.withOrg(
    orgId,
    async (tx) => {
      if (person === null) {
        if (!(await isReadByPerson(tx))) return null
        return (await tx.named('review.public_repositories')<{ id: string }>`select id from repositories where org_id = ${tx.orgId} and removed_at is null and not private`).map((r) => r.id)
      }
      if (isAll) return (await tx.named('review.every_repository')<{ id: string }>`select id from repositories where org_id = ${tx.orgId}`).map((r) => r.id)
      const rows = await tx.named('review.workspace_repositories')<{ id: string }>`
        select distinct r.repository_id as id from workspace_access a join workspaces w on w.org_id = a.org_id and w.id = a.workspace_id and w.kind = 'interactive' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
          join workspace_repositories r on r.org_id = w.org_id and r.workspace_id = w.id
        where a.org_id = ${tx.orgId} and a.user_id = ${person}`
      return rows.map((r) => r.id)
    },
    { ...(person ? { userId: person } : {}), name: 'review.numbered' },
  )
  if (person === null || ids === null || ids.length === 0) return { ids, problem: null }
  const open = await openOf({ db: deps.db, git: deps.git, now: deps.now }, { orgId, userId: person }, ids)
  return open.ids === null ? { ids, problem: null } : open
}
