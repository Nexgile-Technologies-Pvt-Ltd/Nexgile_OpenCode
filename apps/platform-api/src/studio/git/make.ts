/**
 * A new repository for a project (BLD-8, docs/agents/branches.md): the host makes it, the project is connected with a folder of it, and the
 * job does the rest: a first commit with a README, and then the project's files. A person who may connect a project may do this too; whether the
 * host lets the organisation's connection is the host's to say, and the page names the right before anybody presses the button.
 *
 * The host is called between two transactions. What it made is kept at once, so that it is in the list of repositories whatever comes after.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_GIT_LIMITS as L, type StudioGit, type StudioGitMake, type StudioGitNotMade, type StudioGitOwner, type StudioGitOwners } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { upsertRepositories } from '../../modules/git/github/store.ts'
import { HostAway, makeRepository, NotMade, placesOf, type MadeRepository, type RepositoryPlace } from '../../modules/git/new-repository.ts'
import { storeRepositoryPush } from '../../modules/git/token-store.ts'
import { holdProject, openProject, type StudioActor } from '../projects/service.ts'
import type { ProjectRow } from '../projects/store.ts'
import { findLink, type LinkRow } from './links.ts'
import { connectGit, gitOf, record, type GitServiceEnv } from './service.ts'

const conflict = (message: string, details: Record<string, unknown>): ApiError => new ApiError('conflict', message, { details })

/** A branch that the first commit makes where the host names none. */
const FIRST_BRANCH = 'main'

const hostName = (deps: Pick<AppDeps, 'git'>, { installation, credential }: RepositoryPlace): string => credential?.host ?? (installation.provider === 'github' ? new URL(deps.git.github.webUrl).host : '')

export async function ownersFor(deps: Pick<AppDeps, 'db' | 'git' | 'gitTokens'>, tx: OrgTx, projectId: string): Promise<StudioGitOwners> {
  await openProject(tx, projectId)
  const places = await placesOf(tx, deps)
  return {
    owners: places.slice(0, L.owners).map((place) => ({
      connectionId: place.installation.id, provider: place.installation.provider as StudioGitOwner['provider'], host: hostName(deps, place), owner: place.owner, right: place.right, sees: place.sees, problem: place.problem,
    })),
    more: places.length > L.owners,
  }
}

/** What a person is told when there is no repository. The page has words of its own for each reason; these are for everybody else. */
const WHY: Readonly<Record<StudioGitNotMade, string>> = {
  no_right: 'The connection to this Git host may not make repositories.',
  personal_account: 'GitHub makes repositories for an App only in an organisation, not in the account of a person.',
  one_repository: 'The token of this connection is for one repository alone.',
  behind_relay: 'This Git server is behind a relay, which passes calls on only for the repositories in its file.',
  suspended: 'The GitHub App is suspended there.',
  credential_invalid: 'The Git host does not take the token of this connection any more.',
  place_decides: 'Who sees the repositories there is the same for all of them, and it is not what was asked for.',
  not_allowed: 'The organisation at the Git host does not allow new repositories.',
  owner_unknown: 'The Git host knows no such owner, or does not show it to this connection.',
  name_taken: 'A repository with this name is there already, and it is not empty.',
  refused: 'The Git host refused to make this repository.',
}

/** Whether the project is connected with the very repository that is asked for: somebody pressed twice. */
const isThatOne = (link: LinkRow, wanted: z.output<typeof StudioGitMake>): boolean =>
  link.installationId === wanted.connectionId && link.folder === wanted.folder && link.fullName.split('/').at(-1)!.toLowerCase() === wanted.name.toLowerCase()

/** Refuses a project that has a repository already. True when it is the one that is asked for. */
async function hasIt(tx: OrgTx, project: ProjectRow, wanted: z.output<typeof StudioGitMake>): Promise<boolean> {
  if (project.branchOf !== null) throw conflict('The main branch says which repository it is. Make one there, and the others follow.', { reason: 'main_decides', main: project.branchOf })
  const link = await findLink(tx, project.id)
  if (link && !isThatOne(link, wanted)) throw conflict('This project is connected to a repository already. Disconnect it first.', { reason: 'already_connected', repository: link.fullName })
  return link !== null
}

export async function makeForProject(
  deps: AppDeps, env: GitServiceEnv, actor: StudioActor & { userId: string }, who: { orgId: string; requestId: string }, projectId: string, wanted: z.output<typeof StudioGitMake>,
): Promise<StudioGit> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => deps.db.withOrg(who.orgId, work, { userId: actor.userId, name })
  const before = await inOrg('studio.git.make_look', async (tx): Promise<StudioGit | RepositoryPlace> => {
    if (await hasIt(tx, await openProject(tx, projectId), wanted)) return gitOf(tx, projectId, env.now())
    const place = (await placesOf(tx, deps)).find(({ installation, owner }) => installation.id === wanted.connectionId && owner.toLowerCase() === wanted.owner.toLowerCase())
    if (!place) throw new ApiError('not_found', 'The organisation has no connection to this owner.', { details: { reason: 'owner_unknown' } })
    return place
  })
  if ('connection' in before) return before
  const { provider, id: installationId } = before.installation

  const { row, wasThere } = await atHost(deps, who, before, wanted)
  const at = new Date(env.now())
  const repositoryId = await inOrg('studio.git.make_keep', async (tx) => {
    await upsertRepositories(tx, installationId, provider, [row], at)
    const [kept] = await tx.named('studio.git.made')<{ id: string }>`
      select id from repositories where org_id = ${tx.orgId} and installation_id = ${installationId} and provider = ${provider} and external_id = ${row.externalId}`
    if (!kept) throw new ApiError('not_found', 'This connection is gone.', { details: { reason: 'owner_unknown' } })
    if (row.canPush !== undefined) await storeRepositoryPush(tx, kept.id, row.canPush)
    await record(env, tx, actor, 'studio.git.repository_made', projectId, { repositoryId: kept.id, provider: provider as StudioGitOwner['provider'], private: row.private, wasThere })
    return kept.id
  })
  return inOrg('studio.git.make_connect', async (tx) => {
    // somebody was faster, with this one or with another
    if (await hasIt(tx, await holdProject(tx, projectId), wanted)) return gitOf(tx, projectId, env.now())
    const { folder, mode, history } = wanted
    return connectGit(env, tx, actor, projectId, { repositoryId, folder, branch: row.defaultBranch ?? FIRST_BRANCH, mode, history })
  })
}

async function atHost(deps: AppDeps, who: { orgId: string; requestId: string }, place: RepositoryPlace, wanted: z.output<typeof StudioGitMake>): Promise<MadeRepository> {
  try {
    return await makeRepository(deps, who, place, wanted)
  } catch (err) {
    if (err instanceof NotMade) throw conflict(WHY[err.reason], { reason: err.reason, right: err.right, ...(err.said !== null && { said: err.said.slice(0, 300) }) })
    if (err instanceof HostAway) throw new ApiError('unavailable', 'The Git host does not answer now, and nothing was connected. Ask once more: what it made already is taken then.', { headers: { 'Retry-After': '30' }, details: { retryAfterSeconds: 30, reason: 'git_host_unavailable' } })
    throw err
  }
}
