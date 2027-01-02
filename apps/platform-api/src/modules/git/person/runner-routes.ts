/**
 * PRQ-6, on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client`
 * internal/person-git.ts):
 *
 * POST /internal/v1/runner/person-git        runner.personGit       600 an hour per runner instance
 * POST /internal/v1/runner/person-git/push   runner.personGitPush   600 an hour per runner instance
 * POST /internal/v1/runner/person-git/pull   runner.personGitPull   120 an hour per runner instance
 * POST /internal/v1/runner/person-git/read   runner.personGitRead   600 an hour per runner instance
 * POST /internal/v1/runner/person-git/bot    runner.personGitBot    600 an hour per runner instance
 *
 * The workspace and the organisation come from the runner's credential, never from the request. The person whom it names counts only
 * while they are in the workspace (workspace.ts); the machine of a thread (MCH-1) is the workspace's. No answer and no log line holds what a person allowed at a Git server.
 *
 * A no has `details.reason`: `not_here` (404), `account_needed` with `details.needs` (409), `host_refused` (409) or `host_away` (503).
 * Its message is for the person who reads the thread.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { PERSON_PUSH_USER, type RunnerPersonGit, type RunnerPersonPull, type RunnerPersonPush } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { openedByChat } from '../../../pull-requests/chats.ts'
import { runnerPrincipal, runnerRoute } from '../../runners/control-handlers.ts'
import { HostAway } from './hosts.ts'
import { openPull } from './pulls.ts'
import { rulesOf } from '../connections.ts'
import { signAccess } from './access.ts'
import { mustMayWrite, repositoryOfBot, writersOf } from './bot-writes.ts'
import { workAt } from './guard.ts'
import { accountNeeded, PersonRefusal } from './words.ts'
import { personGitOf, repositoryFor, repositoryToRead, type PersonRepository, type Worker } from './workspace.ts'

type Routes = typeof ROUTES
const PULL_MS = 25_000

export function personGitRunnerHandlers(deps: AppDeps): {
  'runner.personGit': HandlerDef<Routes['runner.personGit']>
  'runner.personGitPush': HandlerDef<Routes['runner.personGitPush']>
  'runner.personGitPull': HandlerDef<Routes['runner.personGitPull']>
  'runner.personGitRead': HandlerDef<Routes['runner.personGitRead']>
  'runner.personGitBot': HandlerDef<Routes['runner.personGitBot']>
} {
  const { personGit: people, db } = deps
  const workerOf = (ctx: RequestContext, userId: string): Worker => {
    const p = runnerPrincipal(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { orgId: p.orgId, workspaceId: p.homeWorkspaceId, userId: userId.toLowerCase() }
  }
  /** An address as the runner reaches it: the local stack's own are others in a container. */
  const reachableFor = (ctx: RequestContext) => {
    const { orgId, ownMachineId = null } = runnerPrincipal(ctx)
    const provider = deps.runners.providerOf({ orgId, ownMachineId })
    return (url: string): string => provider?.reachableFromRunner(url) ?? url
  }
  const placeOf = async (who: Worker, repositoryId: string): Promise<PersonRepository> => {
    const repository = await db.withOrg(who.orgId, (tx) => repositoryFor(people, tx, who, repositoryId.toLowerCase(), deps.now()), { userId: who.userId, name: 'git.person.runner_place' })
    if (!repository) throw new ApiError('not_found', 'Nothing is done in this person\'s name here now.', { details: { reason: 'not_here' } })
    return repository
  }
  /** A no, as the runner reads it. */
  const inOurWords = (err: unknown): unknown => {
    if (err instanceof HostAway) return new ApiError('unavailable', 'The Git server does not answer now. Try again in a minute.', { details: { reason: 'host_away' }, headers: { 'Retry-After': '30' } })
    if (!(err instanceof PersonRefusal)) return err
    return new ApiError('conflict', err.message, { details: err.needs ? { reason: 'account_needed', needs: err.needs } : { reason: 'host_refused' } })
  }

  return {
    'runner.personGit': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: what is done in a person\'s name is audited as git.person_push and git.person_pull_request' },
      async handle(ctx, { body }): Promise<RunnerPersonGit> {
        const p = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const userId = body.userId?.toLowerCase() ?? null
        return db.withOrg(p.orgId, (tx) => personGitOf({ config: deps.config, people, now: deps.now(), reachable: reachableFor(ctx) }, tx, p.homeWorkspaceId, userId), { ...(userId ? { userId } : {}), name: 'git.person.runner' })
      },
    },
    'runner.personGitPush': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it opens our own address only: each push there is audited as git.person_push' },
      async handle(ctx, { body }): Promise<RunnerPersonPush> {
        const who = workerOf(ctx, body.userId)
        const repository = await placeOf(who, body.repositoryId)
        const account = (await db.withOrg(who.orgId, (tx) => people.accountsOf(tx, who.userId), { userId: who.userId, name: 'git.person.runner_account' })).find((a) => a.baseUrl === repository.baseUrl)
        if (account?.state !== 'valid') throw inOurWords(accountNeeded(account?.state === 'ended' || account?.state === 'sso' ? account.state : 'not_linked', repository))
        return { username: PERSON_PUSH_USER, ...(await signAccess(deps.keys, deps.config.publicUrl, 'push', { ...who, repositoryId: repository.id }, deps.now())) }
      },
    },
    'runner.personGitRead': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it opens our own address only, for the repositories that this runner reads anyway (git.token.issued says when it began to)' },
      async handle(ctx, { body }): Promise<RunnerPersonPush> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const place = { orgId, workspaceId }
        const repository = await db.withOrg(orgId, (tx) => repositoryToRead(people, tx, place, body.repositoryId.toLowerCase()), { name: 'git.person.runner_read' })
        if (!repository) throw new ApiError('not_found', 'This repository is not fetched through the platform now.', { details: { reason: 'not_here' } })
        return { username: PERSON_PUSH_USER, ...(await signAccess(deps.keys, deps.config.publicUrl, 'read', { ...place, repositoryId: repository.id }, deps.now())) }
      },
    },
    'runner.personGitBot': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it opens our own address only: each push there is audited as git.bot_push, and a refusal here leaves no push to audit' },
      async handle(ctx, { body }): Promise<RunnerPersonPush> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const place = { orgId, workspaceId }
        const asked = [...new Set(body.for.map((id) => id.toLowerCase()))]
        const found = await db.withOrg(orgId, async (tx) => {
          const writers = await writersOf(tx, place, asked)
          const repository = writers && (await repositoryOfBot(people, tx, place, body.repositoryId.toLowerCase()))
          return repository && { writers: writers!, repository }
        }, { name: 'git.bot.runner_place' })
        if (!found) throw new ApiError('not_found', 'Somebody whose work this is may do no work in this workspace, or the repository is not in it any more. Nothing was pushed.', { details: { reason: 'not_here' } })
        try {
          await mustMayWrite(deps, orgId, found.writers, found.repository, asked)
        } catch (err) {
          throw inOurWords(err)
        }
        return { username: PERSON_PUSH_USER, ...(await signAccess(deps.keys, deps.config.publicUrl, 'bot', { ...place, repositoryId: found.repository.id, for: asked }, deps.now())) }
      },
    },
    'runner.personGitPull': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 3600 },
      audit: { none: 'the handler writes git.person_pull_request once the Git server opened it' },
      async handle(ctx, { body: { userId, repositoryId, isByChat, ...pull } }): Promise<RunnerPersonPull> {
        const who = workerOf(ctx, userId)
        const repository = await placeOf(who, repositoryId)
        let opened: RunnerPersonPull
        try {
          opened = await openPull({ people, work: workAt(repository.provider, deps.git, rulesOf(deps.gitTokens)) }, who, repository, pull, AbortSignal.timeout(PULL_MS))
        } catch (err) {
          throw inOurWords(err)
        }
        await db.withOrg(
          who.orgId,
          async (tx) => {
            if (isByChat) await openedByChat(tx, { workspaceId: who.workspaceId, repositoryId: repository.id, ...pull, ...opened }, new Date(deps.now()))
            await deps.auditSink.record({
              action: 'git.person_pull_request', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'repository', id: repository.id }, outcome: 'success',
              details: { provider: repository.provider, workspace_id: who.workspaceId, number: opened.number }, requestId: ctx.requestId,
            }, tx)
          },
          { userId: who.userId, name: 'git.person.pull_audit' },
        )
        ctx.log.info('Pull request opened in the name of a person', { event: 'git.person_pull_opened', org_id: who.orgId, workspace_id: who.workspaceId, user_id: who.userId, provider: repository.provider })
        return { ...opened, url: reachableFor(ctx)(opened.url) }
      },
    },
  }
}
