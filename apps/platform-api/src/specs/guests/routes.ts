/**
 * The routes of guests (SGN-2, `GUEST_ROUTES` of `@nexgile/platform-client`, which says who calls which). The rights:
 * the Owners and Admins of a project give and take access to its documents (`specs.members.manage`); the organisation's
 * owners and admins see every guest and set the rules (`guest.manage`); a guest reaches their own page and documents
 * (`authz.guests`), where a member is answered 404 because the page is not theirs.
 *
 * With `specs.guests` off nobody is invited or let in; the lists, taking access back and the settings go on working.
 */
import type { GUEST_ROUTES, GuestDocumentDetail, InviteGuestResult } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import type { FlagKey } from '../../flags/registry.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { LINK_USE_LIMITS } from '../../modules/identity/one-address.ts'
import { invitationTokenHash } from '../../modules/orgs/invitation-token.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { registerQuotaCounter } from '../../modules/usage/quotas.ts'
import { APPROVAL_CALLS, approvalsEnv, approvePhaseOf, sendBackPhaseOf, withdrawApprovalOf } from '../approvals.ts'
import { commentsEnv } from '../comments.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, sharedDocumentResource, specsContext, WRITES } from '../http.ts'
import { IMPACT_FLAG } from '../impact/job.ts'
import { mapWordsOfDocument } from '../map-words/for-guest.ts'
import { ODDITIES_FLAG } from '../open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { areasOn } from '../areas/reach.ts'
import { getGuestDocument, guestPhase, listGuestDocuments, readGuestOrgs } from './documents.ts'
import { evidenceOfGuest } from '../connections/evidence/made.ts'
import { invitationEmailGoesOut } from '../../notifications/email/invitation-limit.ts'
import { countInvitation } from './invitation-quota.ts'
import { guestAcceptUrl, sendInvitation } from './notices.ts'
import { acceptInvitation, confirmGrants, endGrant, endGuests, findOpenInvitation, inviteGuest, lookupInvitation, resendInvitation, revokeInvitation, updateGrant, updateGuestSettings, type GuestsEnv, type Invited } from './service.ts'
import { grantJson, guestBlockOf, guestDomains, guestEntriesJson, guestEntry, guestsUsed, listGuestEntries, readGrant, readGuestSettings } from './store.ts'
import { askBeforeSending, askEnv } from '../restricted/ways-out.ts'

// PLT-11 counts `guests.max` apart from the members: a guest is not a seat.
registerQuotaCounter('guests.max', (tx, { now }) => guestsUsed(tx, now))

/** A list of reviewers is one call each; how many go out is counted for the organisation (`invitation-quota.ts`). */
const INVITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A project's list is one answer: at most this many guests and invitations. */
const PROJECT_LIST = 500

export function guestHandlers(deps: AppDeps): Handlers<typeof GUEST_ROUTES> {
  const notices = { notifier: deps.notifier, publicUrl: deps.config.publicUrl }
  const env = (ctx: RequestContext): GuestsEnv => ({ db: deps.db, now: deps.now, specs: specsContext(deps, ctx), audit: deps.auditSink, quotas: deps.usage.quotas, notices })

  /** The answer of an invitation, and its email in the same transaction. */
  const answer = async (ctx: RequestContext, projectId: string, made: Invited): Promise<InviteGuestResult> => {
    const { tx } = orgScope(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    if (made.result === 'invited') await sendInvitation(notices, tx, made)
    const guest = await guestEntry(tx, made.id, projectId, deps.now())
    const kept = made.keptThreads === undefined ? {} : { keptThreads: made.keptThreads }
    if (made.result === 'added') return { result: 'added', guest, ...kept }
    return { result: 'invited', guest, ...kept, acceptUrl: guestAcceptUrl(notices.publicUrl, made.token), emailed: guest.email !== null && (await invitationEmailGoesOut(deps.db, guest.email, deps.now())) }
  }

  const opened = async (token: string) => {
    const hash = invitationTokenHash(token)
    const found = hash ? await findOpenInvitation({ db: deps.db, now: deps.now }, hash) : null
    if (!found) throw new ApiError('not_found')
    // the organisation's own switch: with guests off for it, its links open nothing
    if (!deps.flags.isEnabled('specs.guests', { orgId: found.orgId })) throw new ApiError('not_found')
    return found
  }

  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

  /** These pages are a guest's; a member has the document's own page. */
  const requireGuest = (ctx: RequestContext) => {
    if (!ctx.org?.guest) throw new ApiError('not_found')
  }
  const detailOf = async (ctx: RequestContext, orgId: string, documentId: string): Promise<GuestDocumentDetail> => {
    const actor = actorOf(ctx)
    const isOn = (flag: FlagKey) => deps.flags.isEnabled(flag, { orgId, userId: actor.userId })
    const detail = await getGuestDocument(deps.db, orgId, actor, documentId, { openPoints: isOn(OPEN_POINTS_FLAG), impact: isOn(IMPACT_FLAG), oddities: isOn(ODDITIES_FLAG) }, [new URL(deps.config.publicUrl).origin])
    // USE-5: what the words of the company map in it mean, when the project says so
    const mapWords = isOn(COMPANY_MAP_FLAG) ? await mapWordsOfDocument(deps.db, { flagEnabled: (key, who) => deps.flags.isEnabled(key, who), now: deps.now }, orgId, { projectId: detail.projectId, documentId }) : null
    return mapWords ? { ...detail, mapWords } : detail
  }
  /** The phase and the spec of a document a guest approves; 404 when an approval of it is not asked of them. */
  const phaseOf = async (ctx: RequestContext, orgId: string, documentId: string) => {
    requireGuest(ctx)
    const asked = await guestPhase(deps.db, orgId, actorOf(ctx), documentId)
    if (!asked) throw new ApiError('forbidden', 'You were not asked to approve this document.')
    return asked
  }

  const project = {
    authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: projectResource },
    rateLimit: WRITES,
    audit: { none: OWN_AUDIT },
  } as const
  const invites = { ...project, rateLimit: INVITES } as const
  const manage = { action: 'guest.manage', orgFrom: 'params.orgId' } as const
  const own = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only', guests: true } as const

  return {
    'specs.guests.list': {
      authz: project.authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const settings = await readGuestSettings(tx)
        const rows = await listGuestEntries(tx, { state: 'current', projectId: params.projectId, specId: query.specId, documentId: query.documentId, limit: PROJECT_LIST })
        return { items: await guestEntriesJson(tx, rows.slice(0, PROJECT_LIST), deps.now(), params.projectId), blocked: await guestBlockOf(tx, settings), allowedDomains: settings.allowedDomains }
      },
    },

    'specs.guests.invite': {
      ...invites,
      async handle(ctx, { params, body }) {
        await countInvitation(deps, orgScope(ctx).tx)
        if (body.withArea && !areasOn(params.orgId, actorOf(ctx).userId)) throw new ApiError('feature_disabled')
        if (body.wholeProject && !deps.flags.isEnabled('specs.project_guests', { orgId: params.orgId, userId: actorOf(ctx).userId })) throw new ApiError('feature_disabled')
        const { tx } = orgScope(ctx)
        const { acceptRestricted, ...wanted } = body
        const { specId, documentIds, wholeProject } = wanted
        const leaving = wholeProject ? { specIds: null, projectDocuments: true } : specId ? { specIds: [specId], projectDocuments: false } : { documentIds: documentIds ?? [] }
        await askBeforeSending(tx, askEnv(deps), actorOf(ctx), 'guest', params.projectId, leaving, acceptRestricted)
        return answer(ctx, params.projectId, await inviteGuest(env(ctx), tx, actorOf(ctx), params.projectId, wanted))
      },
    },

    'specs.guests.resend': {
      ...invites,
      async handle(ctx, { params }) {
        await countInvitation(deps, orgScope(ctx).tx)
        return answer(ctx, params.projectId, await resendInvitation(env(ctx), orgScope(ctx).tx, actorOf(ctx), params.projectId, params.invitationId))
      },
    },

    'specs.guests.revoke': {
      ...project,
      async handle(ctx, { params }) {
        await revokeInvitation(env(ctx), orgScope(ctx).tx, actorOf(ctx), params.projectId, params.invitationId)
        return undefined
      },
    },

    'specs.guests.updateGrant': {
      ...project,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await updateGrant(env(ctx), tx, actorOf(ctx), params.projectId, params.grantId, body)
        const grant = await readGrant(tx, params.grantId, params.projectId)
        if (!grant) throw new ApiError('not_found')
        return grantJson(grant, deps.now())
      },
    },

    'specs.guests.endGrant': {
      ...project,
      async handle(ctx, { params }) {
        await endGrant(env(ctx), orgScope(ctx).tx, actorOf(ctx), params.projectId, params.grantId)
        return undefined
      },
    },

    'specs.guests.confirm': {
      ...project,
      async handle(ctx, { params, body }) {
        return confirmGrants(env(ctx), orgScope(ctx).tx, actorOf(ctx), params.projectId, body.grantIds)
      },
    },

    'guests.list': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const rows = await listGuestEntries(tx, { state: query.state, domain: query.domain?.toLowerCase(), after: decodeCursor(query.cursor), limit: query.limit })
        const items = rows.slice(0, query.limit)
        const last = items.at(-1)
        const { limits } = await deps.usage.quotas.planOf(tx)
        return {
          items: await guestEntriesJson(tx, items, deps.now()),
          nextCursor: rows.length > query.limit && last ? encodeCursor(last.sinceUs, last.id) : null,
          used: await guestsUsed(tx, new Date(deps.now())),
          limit: limits['guests.max'],
          domains: await guestDomains(tx),
        }
      },
    },

    'guests.end': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return endGuests(env(ctx), orgScope(ctx).tx, actorOf(ctx), body)
      },
    },

    'guests.settings': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return readGuestSettings(orgScope(ctx).tx)
      },
    },

    'guests.updateSettings': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return updateGuestSettings(env(ctx), orgScope(ctx).tx, actorOf(ctx), body)
      },
    },

    'guest.invitations.lookup': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: 'read-only lookup by token' },
      async handle(ctx, { body }) {
        const found = await opened(body.token)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return lookupInvitation({ db: deps.db, now: deps.now }, found, actorOf(ctx).userId)
      },
    },

    'guest.invitations.accept': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return acceptInvitation(env(ctx), actorOf(ctx), await opened(body.token))
      },
    },

    'guest.orgs': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { userId } = actorOf(ctx)
        const orgs = await readGuestOrgs(deps.db, userId)
        const isOn = (flag: FlagKey, orgId: string) => deps.flags.isEnabled(flag, { orgId, userId })
        return { items: orgs.items.filter((o) => isOn('specs.guests', o.orgId)).map(({ projects, ...o }) => (projects && isOn('specs.project_guests', o.orgId) && !deps.addressLists.outside(ctx.principal, o.orgId) ? { ...o, projects } : o)) }
      },
    },

    'guest.documents.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only', guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        requireGuest(ctx)
        return listGuestDocuments(deps.db, params.orgId, actorOf(ctx))
      },
    },

    'guest.documents.get': {
      authz: own,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        requireGuest(ctx)
        return detailOf(ctx, params.orgId, params.documentId)
      },
    },

    'guest.evidence.check': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only', guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        requireGuest(ctx)
        return { made: await evidenceOfGuest(deps.db, params.orgId, actorOf(ctx).userId, query.sha256) }
      },
    },

    'guest.documents.approve': {
      authz: own,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { specId, phase } = await phaseOf(ctx, params.orgId, params.documentId)
        await approvePhaseOf(approvalsEnv(deps), actorOf(ctx), params.orgId, specId, phase, { ...body, asGuest: true })
        return detailOf(ctx, params.orgId, params.documentId)
      },
    },

    'guest.documents.withdrawApproval': {
      authz: own,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { specId, phase } = await phaseOf(ctx, params.orgId, params.documentId)
        await withdrawApprovalOf(approvalsEnv(deps), actorOf(ctx), params.orgId, specId, phase, { asGuest: true })
        return detailOf(ctx, params.orgId, params.documentId)
      },
    },

    'guest.documents.sendBack': {
      authz: own,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { specId, phase } = await phaseOf(ctx, params.orgId, params.documentId)
        await sendBackPhaseOf(approvalsEnv(deps), commentsEnv(deps), actorOf(ctx), params.orgId, specId, phase, body.reason, { asGuest: true })
        return detailOf(ctx, params.orgId, params.documentId)
      },
    },
  }
}
