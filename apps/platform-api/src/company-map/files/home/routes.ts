/** The routes of the home of the map (USE-9, `COMPANY_MAP_HOME_ROUTES`). They say what is wanted and how it stands; the job does the work (jobs.ts). */
import type { OrgTx } from '@nexgile/db'
import type { COMPANY_MAP_HOME_ROUTES, CompanyMapHomeAnswer } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RateLimitRule } from '../../../http/middleware/rate-limit.ts'
import { githubNotConfigured } from '../../../modules/git/index.ts'
import { repositoriesByIds } from '../../../modules/git/github/store.ts'
import { commitPage } from '../../../specs/repo-sync/host-pages.ts'
import { assertHostOn, repoSyncHost } from '../../../specs/repo-sync/hosts.ts'
import { ConnectedPlace, repositoryOf, type RepositoryEnv } from '../../../studio/skills/connected-place.ts'
import { mayApprove, openSources, type Viewer } from '../../access.ts'
import { namesOfPeople } from '../../people.ts'
import { deciderOf, doerOf } from '../../routes.ts'
import { record } from '../../service.ts'
import { forgetCode, lockMap } from '../../store.ts'
import { viewerOf } from '../../viewer.ts'
import { MapFiles } from '../thread.ts'
import { homeEnv } from './env.ts'
import { lookSoon } from './jobs.ts'
import { countWaiting, deleteHome, putHome, putRequest, readHome } from './store.ts'

const READ = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
const DECIDE = { action: 'company_map.approve', orgFrom: 'params.orgId' } as const
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each one asks the host of the repository. */
const AT_HOST: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const HIDDEN = { home: null, isHidden: true } as const
const notThere = (message: string) => new ApiError('not_found', message)

/** What this person may know of it. */
async function homeFor(tx: OrgTx, viewer: Viewer, now: number): Promise<CompanyMapHomeAnswer> {
  const isAll = (await openSources(tx, viewer)).all
  const mayChoose = isAll && mayApprove(viewer)
  const home = await readHome(tx)
  if (!home) return { home: null, isHidden: false, mayChoose }
  // one that this person may not read at its host is not among them
  const [repository] = isAll ? await repositoriesByIds(tx, [home.repositoryId]) : []
  if (!repository) return { ...HIDDEN, mayChoose }
  const commitOf = (id: string) => ({ id, url: commitPage(repository, id) })
  const person = await namesOfPeople(tx, [home.chosenBy])
  const { request, problem } = home
  const isShown = request !== null && request.number !== null && request.state !== 'done' && request.state !== 'making'
  return {
    mayChoose, isHidden: false,
    home: {
      repository: { id: repository.id, name: repository.fullName, url: repository.htmlUrl, provider: repository.provider },
      branch: home.branch, folder: home.folder, chosenBy: person(home.chosenBy), chosenAt: home.chosenAt.toISOString(),
      isLooking: home.nextAt.getTime() <= now || (home.leaseUntil !== null && home.leaseUntil.getTime() > now),
      lookedAt: home.lookedAt?.toISOString() ?? null, commit: home.commit === null ? null : commitOf(home.commit), waits: await countWaiting(tx),
      request: isShown ? { number: request.number!, url: request.url!, state: request.state as 'open' | 'merged' | 'closed', entries: request.entries, isTakenOver: request.isTakenOver } : null,
      problem: problem && { code: problem.code, since: problem.since, said: problem.said ?? null, commit: problem.commit === undefined ? null : commitOf(problem.commit), total: problem.total ?? 0, mistakes: problem.mistakes ?? [] },
    },
  }
}

export function companyMapHomeHandlers(deps: AppDeps, files = new MapFiles()): Handlers<typeof COMPANY_MAP_HOME_ROUTES> {
  const env = homeEnv(deps, files)
  const place: RepositoryEnv = {
    now: deps.now, host: repoSyncHost(deps, 'repository_read'),
    assertHost(who, provider) {
      if (provider === 'github' && !deps.git.app) throw githubNotConfigured()
      if (provider === 'gitlab' || provider === 'azure_devops' || provider === 'bitbucket') assertHostOn(deps, who, provider)
    },
  }
  /** Whoever reads the repository reads the whole map, so only somebody decides on it who may ask every source. */
  const assertAll = async (tx: OrgTx, viewer: Viewer): Promise<void> => {
    if (!(await openSources(tx, viewer)).all) throw new ApiError('forbidden', 'Whoever reads the repository reads the whole map. Only somebody who may ask all of its sources decides on that.')
  }
  return {
    'companyMapHome.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx) => homeFor(orgScope(ctx).tx, viewerOf(ctx), env.now()) },
    'companyMapHome.choose': {
      authz: { ...DECIDE, transaction: 'authz-only' }, rateLimit: AT_HOST, audit: { none: 'company_map.home_chosen is written in the transaction that keeps it (none when it is the same one)' },
      async handle(ctx, { params: { orgId }, body: { repositoryId, branch, folder } }) {
        const viewer = viewerOf(ctx)
        const { person } = deciderOf(ctx)
        const { userId } = person
        const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => deps.rights.asPerson(userId, () => deps.db.withOrg(orgId, work, { userId, name }))
        await inOrg('company_map_home.may', (tx) => assertAll(tx, viewer))
        // where each person sees what they may read at the host, the host says it now. One that they may not read is as one that nobody has
        if ((await deps.rights.byPerson(orgId)) && (await deps.rights.access({ orgId, userId }, [repositoryId], 'now')).notReadable.length > 0) throw notThere('This repository does not exist.')
        const repository = await inOrg('company_map_home.repository', (tx) => repositoryOf(tx, repositoryId))
        const { ref } = await new ConnectedPlace(place, { orgId, userId }, repository).choose(branch === undefined ? { is: 'nothing' } : { is: 'ref', kind: 'branch', name: branch, path: '' })
        const on = ref.name!
        return inOrg('company_map_home.choose', async (tx) => {
          await assertAll(tx, viewer)
          const now = await readHome(tx)
          if (now?.repositoryId !== repositoryId || now.branch !== on || now.folder !== folder) {
            await putHome(tx, { repositoryId, branch: on, folder }, userId, new Date(env.now()))
            // what other code said, or the home before this one
            await lockMap(tx)
            await forgetCode(tx)
            await record(env, tx, doerOf(ctx), 'company_map.home_chosen', { repositoryId, again: now !== null })
            await lookSoon(env, tx)
          }
          return homeFor(tx, viewer, env.now())
        })
      },
    },
    'companyMapHome.look': {
      authz: READ, rateLimit: AT_HOST, audit: { none: 'changes nothing by itself: what the look finds is written down by the look' },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const viewer = viewerOf(ctx)
        const { home } = await homeFor(tx, viewer, env.now())
        if (!home) throw notThere('The map has no home in a repository.')
        // somebody closed the last one, and somebody wants another one
        const { request } = (await readHome(tx))!
        if (request?.state === 'closed') await putRequest(tx, { ...request, wants: '' })
        await lookSoon(env, tx)
        return homeFor(tx, viewer, env.now())
      },
    },
    'companyMapHome.leave': {
      authz: DECIDE, rateLimit: AT_HOST, audit: { none: 'company_map.home_left is written with it (none when there was none)' },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const viewer = viewerOf(ctx)
        await assertAll(tx, viewer)
        const home = await readHome(tx)
        if (home) {
          await deleteHome(tx)
          await lockMap(tx)
          await forgetCode(tx)
          await record(env, tx, doerOf(ctx), 'company_map.home_left', { repositoryId: home.repositoryId })
        }
        return homeFor(tx, viewer, env.now())
      },
    },
  }
}
