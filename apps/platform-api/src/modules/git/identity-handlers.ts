/**
 * BRN-4: a person's own GitHub account, and the organisation setting "Agents read only repositories the person can open
 * on the Git host" (packages/platform-client/src/schemas/git-identities.ts has the routes).
 *
 * GET    /api/v1/me/git-identities                 me.gitIdentities.list    the signed-in person
 * POST   /api/v1/me/git-identities/github          me.gitIdentities.link    the signed-in person (503 without the App)
 * DELETE /api/v1/me/git-identities/github          me.gitIdentities.unlink  the signed-in person (404 when none)
 * POST   /api/v1/me/git-identities/accounts        me.gitAccounts.link      the signed-in person (PRQ-6, person/service.ts)
 * DELETE /api/v1/me/git-identities/accounts/:orgId/:accountId   me.gitAccounts.unlink
 * GET    /api/v1/orgs/:orgId/git/settings          git.settings.get         repo.list (every member)
 * PUT    /api/v1/orgs/:orgId/git/settings          git.settings.update      git.installation.manage (owners, admins)
 * POST   /api/v1/orgs/:orgId/git/settings/remind   git.settings.remind      git.installation.manage (PRQ-6)
 *
 * The link's callback is PLT-05's `git.callback` (handlers.ts asks `isLinkCallback` first). Turning the setting off
 * deletes the agent workspaces that held only some people's repositories (agent-workspace.ts
 * `retireAccessWorkspaces`), after the change commits.
 */
import type { OrgTx } from '@nexgile/db'
import type { OrgGitSettings, RepositoriesBy, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { mayApproveOwn, orgGitSettings, putApproveOwn, putCommitChoice, putOrgGitSettings } from './git-settings.ts'
import { PULL_REQUESTS_FLAG } from '../../pull-requests/env.ts'
import { gitIdentitiesOf, startLink, unlinkGitHub } from './github/identity-link.ts'
import { askTheOthers, gitOrganisationsOf, isMember, peopleLinked } from './person/places.ts'
import { forgetCommits } from './person/commits.ts'
import { commitChoice, PERSON_COMMITS_FLAG, type CommitChoice } from './person/service.ts'
import { sweepOrganisation } from '../repository-rights/jobs.ts'
import { chosenRule, isByPerson, putRepositoriesBy, REPOSITORY_RIGHTS_FLAG, repositoryRightsOn } from '../repository-rights/rule.ts'
import { rightsShown } from '../repository-rights/shown.ts'
import { metaOf } from './person/sign-in-handlers.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** An Owner or Admin reminds the others: nobody is asked twice a day anyway, but each press looks at everybody. */
const REMINDS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 600 }
/** Links a person may start per 10 minutes (each is a trip to GitHub). */
export const LINK_STARTS_PER_10_MINUTES = 10

const OWN_AUDIT = 'the git module writes its own audit rows in the same transaction as the change'

const signedIn = actingPerson

export function gitIdentityHandlers(deps: AppDeps): {
  'me.gitIdentities.list': HandlerDef<Routes['me.gitIdentities.list']>
  'me.gitIdentities.link': HandlerDef<Routes['me.gitIdentities.link']>
  'me.gitIdentities.unlink': HandlerDef<Routes['me.gitIdentities.unlink']>
  'me.gitAccounts.link': HandlerDef<Routes['me.gitAccounts.link']>
  'me.gitAccounts.unlink': HandlerDef<Routes['me.gitAccounts.unlink']>
  'git.settings.get': HandlerDef<Routes['git.settings.get']>
  'git.settings.update': HandlerDef<Routes['git.settings.update']>
  'git.settings.remind': HandlerDef<Routes['git.settings.remind']>
} {
  const git = deps.git
  const people = deps.personGit
  const readsPullRequests = (orgId: string): boolean => deps.flags.isEnabled(PULL_REQUESTS_FLAG, { orgId })
  /** ... with whether people may approve what is their own (PRQ-5), where they can approve something here. */
  const withApprovals = async (tx: OrgTx, settings: OrgGitSettings): Promise<OrgGitSettings> => (readsPullRequests(tx.orgId) ? { ...settings, approveOwn: await mayApproveOwn(tx) } : settings)
  /** The settings with whose name stands on commits, unless that is switched off. `counts`: with how many people have linked an account. */
  const withCommits = async (orgId: string, userId: string | undefined, settings: OrgGitSettings, choice: CommitChoice, counts: boolean): Promise<OrgGitSettings> =>
    people.isOn({ orgId, ...(userId ? { userId } : {}) }) ? { ...settings, commits: { ...choice, people: counts ? await peopleLinked(deps.db, orgId, { name: choice.identity, rights: false }) : null } } : settings
  /** ... and with which repositories a person sees (CTL-5), unless that is switched off. */
  const withRights = async (tx: OrgTx, settings: OrgGitSettings, counts: boolean): Promise<OrgGitSettings> => (repositoryRightsOn(tx.orgId) ? { ...settings, repositories: await rightsShown(tx, deps, counts) } : settings)
  return {
    'me.gitIdentities.list': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const identities = await gitIdentitiesOf(git, signedIn(ctx))
        const organisations = (await gitOrganisationsOf(deps.db, people, deps.commitSigning, signedIn(ctx))).filter((org) => !deps.addressLists.outside(ctx.principal, org.id))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { identities, github: { available: git.app !== null }, ...(organisations.length > 0 ? { organisations } : {}) }
      },
    },

    'me.gitIdentities.link': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: LINK_STARTS_PER_10_MINUTES, windowSeconds: 600 },
      audit: { none: 'the link is audited when GitHub sends the person back (user.git_identity_linked)' },
      async handle(ctx) {
        const url = await startLink(git, signedIn(ctx))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { url }
      },
    },

    'me.gitIdentities.unlink': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const gone = await unlinkGitHub(git, ctx, signedIn(ctx))
        // PRQ-6: and what organisations keep of it, whether or not it was linked for what agents read
        await people.unlinkEverywhere(signedIn(ctx), people.gitHubUrl(), metaOf(ctx))
        if (!gone) throw new ApiError('not_found', 'No GitHub account is linked.')
        ctx.log.info('GitHub account unlinked', { event: 'github_link_removed' })
        return undefined
      },
    },

    'me.gitAccounts.link': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: LINK_STARTS_PER_10_MINUTES, windowSeconds: 600 },
      audit: { none: 'the link is audited when the Git server sends the person back (user.git_account_linked)' },
      async handle(ctx, { body }) {
        const who = { orgId: body.orgId, userId: signedIn(ctx) }
        if (!(await isMember(deps.db, who))) throw new ApiError('not_found')
        deps.addressLists.require(ctx.principal, who.orgId)
        const url = await people.begin(who, body.baseUrl.replace(/\/+$/, ''))
        if (url === null) throw new ApiError('not_found', 'No account can be linked there for this organisation.')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { url }
      },
    },

    'me.gitAccounts.unlink': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const who = { orgId: params.orgId, userId: signedIn(ctx) }
        if (await isMember(deps.db, who)) deps.addressLists.require(ctx.principal, who.orgId)
        if (!(await isMember(deps.db, who)) || !(await people.unlink(who, params.accountId, metaOf(ctx)))) throw new ApiError('not_found', 'This account is not linked.')
        ctx.log.info('Git account unlinked', { event: 'git.person_account_unlinked', org_id: who.orgId })
        return undefined
      },
    },

    'git.settings.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const userId = ctx.principal.kind === 'user' ? ctx.principal.userId : undefined
        const mayChange = (await deps.authorizer.check(tx, ctx.principal, 'git.installation.manage', { orgId: tx.orgId })).allow
        return withRights(tx, await withCommits(tx.orgId, userId, await withApprovals(tx, await orgGitSettings(tx)), await commitChoice(tx), mayChange), mayChange)
      },
    },

    'git.settings.update': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const { settings, changed, was, choice, taken, rule } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            if (body.commits && !people.isOn({ orgId: tx.orgId, userId })) throw new ApiError('feature_disabled', 'Commits in the name of a person are turned off for now.', { details: { flag: PERSON_COMMITS_FLAG } })
            if (body.approveOwn !== undefined && !readsPullRequests(tx.orgId)) throw new ApiError('feature_disabled', 'The pages of pull requests are turned off for now.', { details: { flag: PULL_REQUESTS_FLAG } })
            if (body.repositories && !repositoryRightsOn(tx.orgId)) throw new ApiError('feature_disabled', 'Repositories by the rights of each person are turned off for now.', { details: { flag: REPOSITORY_RIGHTS_FLAG } })
            const now = new Date(deps.now())
            const ownBefore = await mayApproveOwn(tx)
            const isOwnChanged = body.approveOwn !== undefined && (await putApproveOwn(tx, userId, body.approveOwn, now)) && body.approveOwn !== ownBefore
            const reads = body.agentReadsPersonAccess === undefined ? null : await putOrgGitSettings(tx, userId, body.agentReadsPersonAccess, now)
            const choice = body.commits ?? (await commitChoice(tx))
            const was = body.commits ? await putCommitChoice(tx, userId, choice, now) : choice
            const isAnother = was.identity !== choice.identity || was.required !== choice.required
            const by = body.repositories?.by ?? (await chosenRule(tx))
            const rule = { by, was: body.repositories ? await putRepositoriesBy(tx, userId, by, now) : by }
            const settings = await withApprovals(tx, await orgGitSettings(tx))
            // what is not needed any more goes in the same moment: the accounts with our bot, the access with names only
            const kept = (identity: CommitChoice['identity'], rule: RepositoriesBy) => (identity === 'person' || (rule === 'person' && repositoryRightsOn(tx.orgId)) ? 'access' : identity === 'bot' ? 'nothing' : 'name')
            const keeps = kept(choice.identity, by)
            const taken = keeps === 'access' || keeps === kept(was.identity, rule.was) ? []
              : keeps === 'nothing' ? await people.take(tx, null, {}, 'setting', { type: 'user', id: userId }, metaOf(ctx)) : await people.forgetAccess(tx)
            if (choice.identity === 'bot' && was.identity !== 'bot') await forgetCommits(tx, deps.commitSigning)
            if (choice.identity !== 'person' && was.identity === 'person') await deps.commitSigning.forgetPeople(tx)
            if (reads?.changed || isAnother || isOwnChanged || rule.by !== rule.was) {
              await deps.auditSink.record(
                {
                  action: 'git.settings_changed',
                  orgId: tx.orgId,
                  actor: { type: 'user', id: userId },
                  target: { type: 'organization', id: tx.orgId },
                  outcome: 'success',
                  details: { agent_reads_person_access: settings.agentReadsPersonAccess, ...(isAnother ? { commit_identity: choice.identity, commit_identity_required: choice.required } : {}), ...(isOwnChanged ? { approve_own: body.approveOwn! } : {}), ...(rule.by !== rule.was ? { repositories_by: rule.by } : {}) },
                  ...metaOf(ctx),
                },
                tx,
              )
            }
            return { settings, changed: reads?.changed === true, was, choice, taken, rule }
          },
          { userId, name: 'git.settings.update' },
        )
        people.giveAllBack(taken)
        if (was.identity !== choice.identity || was.required !== choice.required) {
          ctx.log.info('Whose name stands on commits changed', { event: 'git.commit_identity_changed', org_id: params.orgId, commit_identity: choice.identity, required: choice.required, accounts_ended: taken.length })
        }
        const isNewRule = rule.by !== rule.was
        if ((choice.identity === 'person' && was.identity !== 'person') || (isNewRule && rule.by === 'person')) {
          // also those who linked GitHub for what agents read: that they allowed is less
          const asked = await askTheOthers(deps, people, { orgId: params.orgId, userId }, { name: choice.identity, rights: rule.by === 'person' && repositoryRightsOn(params.orgId) }).catch((err: unknown) => {
            ctx.log.warn('People were not asked to link an account', { event: 'git.person_accounts_not_asked', org_id: params.orgId, detail: err instanceof Error ? err.name : 'error' })
            return 0
          })
          ctx.log.info('People were asked to link an account', { event: 'git.person_accounts_asked', org_id: params.orgId, people: asked })
        }
        if (isNewRule) {
          ctx.log.info('Which repositories a person sees changed', { event: 'repository_rights.rule_changed', org_id: params.orgId, by: rule.by })
          deps.rights.ruleChanged(params.orgId)
          // whoever linked no account is out before this answers
          if (rule.by === 'person') {
            await deps.rights.closeWithoutAccount(params.orgId)
              .catch((err: unknown) => ctx.log.error('The places of people without an account were not closed at once', { event: 'repository_rights.close_failed', org_id: params.orgId, detail: err instanceof Error ? err.name : 'error' }))
          }
          // the hosts are asked for everybody else who has a place in a workspace, and until they answered it stays open; back to the list, every place is there again at once
          const looked = sweepOrganisation(deps.db, deps.rights, params.orgId, () => new Date(deps.now()))
            .catch((err: unknown) => ctx.log.error('The repository rights of an organisation were not looked at', { event: 'repository_rights.sweep_failed', org_id: params.orgId, detail: err instanceof Error ? err.name : 'error' }))
          if (rule.by === 'list') await looked
          else deps.rights.after(looked)
        }
        const isLimitedNoMore = !settings.agentReadsPersonAccess && !(rule.by === 'person' && repositoryRightsOn(params.orgId))
        if (changed || (isNewRule && isLimitedNoMore)) {
          ctx.log.info('Organisation Git settings changed', { event: 'git.settings_changed', org_id: params.orgId, agent_reads_person_access: settings.agentReadsPersonAccess })
          // after the commit: every person's next turn runs on the project's own agent workspace again
          if (isLimitedNoMore) {
            try {
              const n = await deps.runners.retireAccessWorkspaces(params.orgId, { userId, requestId: ctx.requestId })
              if (n > 0) ctx.log.info('Limited agent workspaces deleted', { event: 'git.person_access_workspaces_deleted', org_id: params.orgId, workspaces: n })
            } catch (err) {
              // the setting is off either way: a workspace left over is idle and goes with the 90-day retention
              ctx.log.warn('Limited agent workspaces were not deleted', { event: 'git.person_access_workspaces_failed', org_id: params.orgId, detail: err instanceof Error ? err.name : 'error' })
            }
          }
        }
        const shown = await withCommits(params.orgId, userId, settings, choice, true)
        return deps.db.withOrg(params.orgId, (tx) => withRights(tx, shown, true), { userId, name: 'repository_rights.shown' })
      },
    },

    'git.settings.remind': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: REMINDS,
      audit: { none: 'nothing is changed: people get a message, as when the setting was chosen' },
      async handle(ctx, { params }) {
        const who = { orgId: params.orgId, userId: signedIn(ctx) }
        const needs = await deps.db.withOrg(who.orgId, async (tx) => ({ name: (await people.choiceOf(tx, who.userId)).identity, rights: await isByPerson(tx) }), { userId: who.userId, name: 'git.settings.choice' })
        if (needs.name === 'bot' && !needs.rights) throw new ApiError('conflict', 'Commits here are our bot’s: nobody has to link an account.')
        const asked = await askTheOthers(deps, people, who, needs)
        ctx.log.info('People were reminded to link an account', { event: 'git.person_accounts_asked', org_id: who.orgId, people: asked })
        return { people: asked }
      },
    },
  }
}
