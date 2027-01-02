/**
 * Organisations, members, invitations and the session's current organisation (PLT-04 step 5).
 *
 * POST   /api/v1/orgs                                       orgs.create               session, CSRF
 * GET    /api/v1/orgs                                       orgs.list                 session
 * GET    /api/v1/orgs/:orgId                                orgs.get                  org.read
 * PATCH  /api/v1/orgs/:orgId                                orgs.update               org.update
 * GET    /api/v1/orgs/:orgId/settings/egress                orgs.egress.get           org.read
 * PUT    /api/v1/orgs/:orgId/settings/egress                orgs.egress.set           org.update
 * GET    /api/v1/orgs/:orgId/settings/specs-web-search      orgs.specsWebSearch.get   org.read (AGT-8)
 * PUT    /api/v1/orgs/:orgId/settings/specs-web-search      orgs.specsWebSearch.set   org.update (AGT-8)
 * GET    /api/v1/orgs/:orgId/settings/agent-helpers         orgs.agentHelpers.get     org.read (LIV-3)
 * PUT    /api/v1/orgs/:orgId/settings/agent-helpers         orgs.agentHelpers.set     org.update (LIV-3)
 * GET    /api/v1/orgs/:orgId/settings/cowork-specs          orgs.coworkSpecs.get      org.read (CWK-1)
 * PUT    /api/v1/orgs/:orgId/settings/cowork-specs          orgs.coworkSpecs.set      org.update (CWK-1)
 * GET    /api/v1/orgs/:orgId/settings/describe-pictures     orgs.describePictures.get org.read (DRD-8)
 * PUT    /api/v1/orgs/:orgId/settings/describe-pictures     orgs.describePictures.set org.update (DRD-8)
 * GET    /api/v1/orgs/:orgId/settings/time-zone             orgs.timeZone.get         org.read (TRC-4)
 * PUT    /api/v1/orgs/:orgId/settings/time-zone             orgs.timeZone.set         org.update (TRC-4)
 * GET    /api/v1/orgs/:orgId/settings/language              orgs.language.get         org.read (EVR-5)
 * PUT    /api/v1/orgs/:orgId/settings/language              orgs.language.set         org.update (EVR-5)
 * GET    /api/v1/orgs/:orgId/settings/file-limit            orgs.fileLimit.get        org.read (SHW-8)
 * PUT    /api/v1/orgs/:orgId/settings/file-limit            orgs.fileLimit.set        org.update (SHW-8)
 * GET    /api/v1/orgs/:orgId/settings/refuse-secret-files   orgs.refuseSecretFiles.get  org.read (DRD-9)
 * PUT    /api/v1/orgs/:orgId/settings/refuse-secret-files   orgs.refuseSecretFiles.set  org.update (DRD-9)
 * GET    /api/v1/orgs/:orgId/settings/accept-one-by-one     orgs.acceptOneByOne.get     org.read (BIG-3)
 * PUT    /api/v1/orgs/:orgId/settings/accept-one-by-one     orgs.acceptOneByOne.set     org.update (BIG-3)
 * GET    /api/v1/orgs/:orgId/settings/real-test-data        orgs.realTestData.get      org.read (OLD-8)
 * PUT    /api/v1/orgs/:orgId/settings/real-test-data        orgs.realTestData.set      test_data.real (OLD-8)
 * GET    /api/v1/orgs/:orgId/settings/keep-recordings       orgs.keepRecordings.get     org.read (DRD-14)
 * PUT    /api/v1/orgs/:orgId/settings/keep-recordings       orgs.keepRecordings.set     org.update (DRD-14)
 * GET    /api/v1/orgs/:orgId/settings/personal-data         orgs.personalData.get     org.read (DSI-6)
 * PUT    /api/v1/orgs/:orgId/settings/personal-data         orgs.personalData.set     org.update (DSI-6)
 * DELETE /api/v1/orgs/:orgId                                orgs.delete               org.delete, recent sign-in
 * POST   /api/v1/orgs/:orgId/transfer                       orgs.transfer             org.transfer, recent sign-in
 * GET    /api/v1/orgs/:orgId/members                        orgs.members.list         member.list
 * PATCH  /api/v1/orgs/:orgId/members/:userId                orgs.members.update       member.role.update
 * DELETE /api/v1/orgs/:orgId/members/:userId                orgs.members.remove       member.remove (member.leave for yourself)
 * POST   /api/v1/orgs/:orgId/invitations                    orgs.invitations.create   member.invite
 * GET    /api/v1/orgs/:orgId/invitations                    orgs.invitations.list     member.invite
 * GET    /api/v1/orgs/:orgId/invitations/starts             orgs.invitations.starts   member.invite
 * DELETE /api/v1/orgs/:orgId/invitations/:invitationId      orgs.invitations.revoke   member.invite
 * POST   /api/v1/orgs/:orgId/invitations/:invitationId/resend  orgs.invitations.resend  member.invite
 * POST   /api/v1/invitations/lookup                         invitations.lookup        session
 * POST   /api/v1/invitations/sender                         invitations.sender        the token alone (QAL-1)
 * POST   /api/v1/invitations/accept                         invitations.accept        session, CSRF
 * PUT    /api/v1/me/current-org                             me.currentOrg.set         session, CSRF
 * POST   /api/v1/me/personal-space                          me.personalSpace.create   session, CSRF
 *
 * Organisation routes declare their action and the binder authorizes them (http/bind-routes.ts); each handler runs
 * on the binder's transaction (`orgScope(ctx).tx`) and writes its audit rows there, so a change and its audit row
 * commit together (the binder's audit setting says so).
 */
import type { OrgTx } from '@nexgile/db'
import { mayGiveRole, memberAllows, type OrgRole, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { standingIn } from '../../authz/own-roles.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { personalDataOn } from '../../knowledge/personal-data/policy.ts'
import { LINK_SENDER_LIMIT, LINK_USE_LIMITS } from '../identity/one-address.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { sessionOf } from '../identity/sessions.ts'
import { rolesOfPeople } from '../own-roles/store.ts'
import { HandoverStore } from '../setup-handovers/store.ts'
import { actorOf, invitationJson, memberJson, signedInUser } from './answers.ts'
import { acceptUrl, invitationTokenHash } from './invitation-token.ts'
import { invitationQuota, sendInvitation } from './send-invitation.ts'
import { checkInvitationStart, invitationStarts, letIntoStart } from './invitation-start.ts'
import { findOpenInvitation as findGuestInvitation } from '../../specs/guests/service.ts'
import { actorOf as specsActorOf, specsContext } from '../../specs/http.ts'
import { invitationEmailGoesOut } from '../../notifications/email/invitation-limit.ts'
import { notArrived } from '../../notifications/email/not-arrived.ts'
import { requireMayStart } from '../company/store.ts'
import { notifyMemberJoined, notifyOrgDeletionScheduled } from '../../notifications/producers.ts'
import { findFirstOwnerLink } from '../installation/first-owner.ts'
import { createOrgDeletionRequest } from '../../privacy/requests.ts'
import { membershipEnd } from './ending.ts'
import { realTestDataAllowed } from '../../testing/test-data/store.ts'
import { fileLimitOf } from '../file-transfers/limit.ts'
import { decodeCursor, foldedName, notTheirsToGive, OrgStore, type InvitationRow, type OrgRow } from './store.ts'

type Routes = typeof ROUTES

/** Organisation deletion and ownership transfer need a sign-in within this many seconds (PLT-03 `requireRecentAuth`). */
export const RECENT_AUTH_SECONDS = 300

const OWN_AUDIT = 'the organisations module writes its own audit rows in the same transaction as the change'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A list of addresses is one call each; how many go out is counted for the organisation (`invitationQuota`). */
const INVITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const iso = (d: Date) => d.toISOString()

function orgJson(o: OrgRow) {
  return { id: o.id, slug: o.slug, name: o.name, createdAt: iso(o.createdAt), ...(o.personal ? { personal: true as const } : {}) }
}

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'
/** `orgs.list`: a person, or an API token, which sees only its own organisation. */
const signedInOrToken = async (ctx: RequestContext) => (ctx.principal.kind === 'user' || ctx.principal.kind === 'api_token' ? 'allow' : 'deny') as 'allow' | 'deny'

export function orgHandlers(
  deps: AppDeps,
  storeOverride?: OrgStore,
): {
  'orgs.create': HandlerDef<Routes['orgs.create']>
  'orgs.list': HandlerDef<Routes['orgs.list']>
  'orgs.get': HandlerDef<Routes['orgs.get']>
  'orgs.update': HandlerDef<Routes['orgs.update']>
  'orgs.egress.get': HandlerDef<Routes['orgs.egress.get']>
  'orgs.egress.set': HandlerDef<Routes['orgs.egress.set']>
  'orgs.specsWebSearch.get': HandlerDef<Routes['orgs.specsWebSearch.get']>
  'orgs.specsWebSearch.set': HandlerDef<Routes['orgs.specsWebSearch.set']>
  'orgs.agentHelpers.get': HandlerDef<Routes['orgs.agentHelpers.get']>
  'orgs.agentHelpers.set': HandlerDef<Routes['orgs.agentHelpers.set']>
  'orgs.coworkSpecs.get': HandlerDef<Routes['orgs.coworkSpecs.get']>
  'orgs.coworkSpecs.set': HandlerDef<Routes['orgs.coworkSpecs.set']>
  'orgs.describePictures.get': HandlerDef<Routes['orgs.describePictures.get']>
  'orgs.describePictures.set': HandlerDef<Routes['orgs.describePictures.set']>
  'orgs.timeZone.get': HandlerDef<Routes['orgs.timeZone.get']>
  'orgs.timeZone.set': HandlerDef<Routes['orgs.timeZone.set']>
  'orgs.language.get': HandlerDef<Routes['orgs.language.get']>
  'orgs.language.set': HandlerDef<Routes['orgs.language.set']>
  'orgs.fileLimit.get': HandlerDef<Routes['orgs.fileLimit.get']>
  'orgs.fileLimit.set': HandlerDef<Routes['orgs.fileLimit.set']>
  'orgs.refuseSecretFiles.get': HandlerDef<Routes['orgs.refuseSecretFiles.get']>
  'orgs.refuseSecretFiles.set': HandlerDef<Routes['orgs.refuseSecretFiles.set']>
  'orgs.acceptOneByOne.get': HandlerDef<Routes['orgs.acceptOneByOne.get']>
  'orgs.acceptOneByOne.set': HandlerDef<Routes['orgs.acceptOneByOne.set']>
  'orgs.realTestData.get': HandlerDef<Routes['orgs.realTestData.get']>
  'orgs.realTestData.set': HandlerDef<Routes['orgs.realTestData.set']>
  'orgs.keepRecordings.get': HandlerDef<Routes['orgs.keepRecordings.get']>
  'orgs.keepRecordings.set': HandlerDef<Routes['orgs.keepRecordings.set']>
  'orgs.personalData.get': HandlerDef<Routes['orgs.personalData.get']>
  'orgs.personalData.set': HandlerDef<Routes['orgs.personalData.set']>
  'orgs.delete': HandlerDef<Routes['orgs.delete']>
  'orgs.transfer': HandlerDef<Routes['orgs.transfer']>
  'orgs.members.list': HandlerDef<Routes['orgs.members.list']>
  'orgs.members.update': HandlerDef<Routes['orgs.members.update']>
  'orgs.members.remove': HandlerDef<Routes['orgs.members.remove']>
  'orgs.members.createdAccess': HandlerDef<Routes['orgs.members.createdAccess']>
  'orgs.members.withdrawAccess': HandlerDef<Routes['orgs.members.withdrawAccess']>
  'orgs.invitations.create': HandlerDef<Routes['orgs.invitations.create']>
  'orgs.invitations.list': HandlerDef<Routes['orgs.invitations.list']>
  'orgs.invitations.starts': HandlerDef<Routes['orgs.invitations.starts']>
  'orgs.invitations.revoke': HandlerDef<Routes['orgs.invitations.revoke']>
  'orgs.invitations.resend': HandlerDef<Routes['orgs.invitations.resend']>
  'invitations.lookup': HandlerDef<Routes['invitations.lookup']>
  'invitations.sender': HandlerDef<Routes['invitations.sender']>
  'invitations.accept': HandlerDef<Routes['invitations.accept']>
  'me.currentOrg.set': HandlerDef<Routes['me.currentOrg.set']>
  'me.personalSpace.create': HandlerDef<Routes['me.personalSpace.create']>
} {
  const { config } = deps
  const store = storeOverride ?? new OrgStore(deps.db, deps.now, config.orgs, deps.auditSink)

  const withLink = async (r: { invitation: InvitationRow; token: string }) => ({
    invitation: invitationJson(r.invitation, deps.now()),
    acceptUrl: acceptUrl(config.publicUrl, r.token),
    emailed: await invitationEmailGoesOut(deps.db, r.invitation.email, deps.now()),
  })

  const tokenHash = (token: string) => {
    const hash = invitationTokenHash(token)
    if (!hash) throw new ApiError('not_found')
    return hash
  }

  /** CTL-10: only an installation for one customer has such a link. */
  const firstOwnerLink = async (hash: Uint8Array) => (config.singleOrg ? findFirstOwnerLink(deps.db, hash, deps.now()) : null)

  return {
    'orgs.create': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        // CTL-10: an installation for one customer has one organisation, which its first owner makes with their link. No second one is made.
        if (config.singleOrg) throw new ApiError('single_org')
        const actor = actorOf(ctx)
        await requireMayStart(deps.db, actor.userId, (await store.ownEmail(actor.userId)).email)
        const org = await store.createOrg(actor, body)
        // the page asks for the switches of the organisation as soon as it has the answer: this instance knows then what it begins with
        await deps.flags.reread()
        return { org: orgJson(org) }
      },
    },

    'orgs.list': {
      authz: signedInOrToken,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const p = ctx.principal
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        // A service token is the organisation's, with a role of its own: whoever made it may have another one, or be gone.
        if (p.kind === 'api_token' && p.serviceRole) {
          const org = await store.orgOfToken(p.orgId)
          return { items: org ? [{ ...orgJson(org), role: p.serviceRole }] : [] }
        }
        // A personal token is bound to one of its owner's organisations.
        const all = await store.listForUser(p.kind === 'api_token' ? p.userId : signedInUser(ctx).userId)
        const rows = p.kind === 'api_token' ? all.filter((r) => r.orgId === p.orgId) : all
        return { items: rows.map((r) => ({ id: r.orgId, slug: r.slug, name: r.name, createdAt: iso(r.createdAt), role: r.role, ...(r.personal ? { personal: true as const } : {}) })) }
      },
    },

    'orgs.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        const org = await store.getOrg(tx)
        return { org: orgJson(org), myRole: standing.role, memberCount: org.memberCount }
      },
    },

    'orgs.update': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const org = await store.updateOrg(orgScope(ctx).tx, actorOf(ctx), body)
        return { org: orgJson(org) }
      },
    },

    'orgs.egress.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { allowedHosts: await store.egressHosts(orgScope(ctx).tx) }
      },
    },

    'orgs.egress.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { allowedHosts: await store.setEgressHosts(orgScope(ctx).tx, actorOf(ctx), body.allowedHosts, body.expectedHosts) }
      },
    },

    // AGT-8: whether the Specs agent may search the web (every member reads it; owners and admins change it)
    'orgs.specsWebSearch.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.specsWebSearch(orgScope(ctx).tx) }
      },
    },

    'orgs.specsWebSearch.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setSpecsWebSearch(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // LIV-3: how many helpers of the Specs agent work at the same time (every member reads it; owners and admins change it)
    'orgs.agentHelpers.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { atOnce: await store.agentHelpers(orgScope(ctx).tx) }
      },
    },

    'orgs.agentHelpers.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { atOnce: await store.setAgentHelpers(orgScope(ctx).tx, actorOf(ctx), body.atOnce) }
      },
    },

    // CWK-1: whether Cowork workspaces know the spec projects of their repositories by themselves
    'orgs.coworkSpecs.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.coworkSpecs(orgScope(ctx).tx) }
      },
    },

    'orgs.coworkSpecs.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setCoworkSpecs(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // DRD-8: whether the agent may look at pictures in knowledge files
    'orgs.describePictures.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.describePictures(orgScope(ctx).tx) }
      },
    },

    'orgs.describePictures.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setDescribePictures(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // TRC-4: the calendar that says which day it is
    'orgs.timeZone.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { timeZone: await store.timeZone(orgScope(ctx).tx) }
      },
    },

    'orgs.timeZone.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { timeZone: await store.setTimeZone(orgScope(ctx).tx, actorOf(ctx), body.timeZone) }
      },
    },

    // EVR-5: the language of whoever chose none
    'orgs.language.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { language: await store.language(orgScope(ctx).tx) }
      },
    },

    'orgs.language.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { language: await store.setLanguage(orgScope(ctx).tx, actorOf(ctx), body.language, body.was) }
      },
    },

    // SHW-8: the largest file that a person may put into a workspace
    'orgs.fileLimit.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx) => fileLimitOf(orgScope(ctx).tx, deps.config.fileTransfers.uploadMaxMb),
    },

    'orgs.fileLimit.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { body }) => store.setFileLimit(orgScope(ctx).tx, actorOf(ctx), body, deps.config.fileTransfers.uploadMaxMb),
    },

    // DRD-9: whether a knowledge file with a secret is refused or read without that line
    'orgs.refuseSecretFiles.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.refuseSecretFiles(orgScope(ctx).tx) }
      },
    },

    'orgs.refuseSecretFiles.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setRefuseSecretFiles(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // BIG-3: whether the pages of a spec are accepted one by one
    'orgs.acceptOneByOne.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.acceptOneByOne(orgScope(ctx).tx) }
      },
    },

    'orgs.acceptOneByOne.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setAcceptOneByOne(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // DRD-14: whether a meeting's recording is kept beside its transcript
    'orgs.keepRecordings.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await store.keepRecordings(orgScope(ctx).tx) }
      },
    },

    'orgs.keepRecordings.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setKeepRecordings(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // OLD-8: whether the owners may bring the data of real people into tests
    'orgs.realTestData.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { enabled: await realTestDataAllowed(orgScope(ctx).tx) }
      },
    },

    'orgs.realTestData.set': {
      authz: { action: 'test_data.real', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { enabled: await store.setRealTestData(orgScope(ctx).tx, actorOf(ctx), body.enabled) }
      },
    },

    // DSI-6: what happens with each kind of personal data (every member reads it, and every guest, whose comments it holds for too: the
    // browser hints by it before a comment is sent)
    'orgs.personalData.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { policy: await store.personalData(orgScope(ctx).tx), checking: personalDataOn(params.orgId) }
      },
    },

    'orgs.personalData.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { policy: await store.setPersonalData(orgScope(ctx).tx, actorOf(ctx), body.policy, body.expected), checking: personalDataOn(params.orgId) }
      },
    },

    'orgs.delete': {
      authz: { action: 'org.delete', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        await store.confirmSlug(tx, body.confirmSlug)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const actor = actorOf(ctx)
        const deletedAt = await store.markDeleted(tx, actor)
        // OPS-07: the deletion request (hard delete 7 days later) and the owners' email, in the same transaction.
        const { request } = await createOrgDeletionRequest(tx, {
          requestedBy: actor.userId,
          source: 'api',
          at: deletedAt,
          audit: deps.auditSink,
          who: { actor: { type: 'user', id: actor.userId }, requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent },
        })
        await notifyOrgDeletionScheduled(deps.notifier, tx, { requestId: request.id, hardDeleteAfter: request.hardDeleteAfter })
        return { deletedAt: iso(deletedAt), requestId: request.id, hardDeleteAfter: iso(request.hardDeleteAfter) }
      },
    },

    'orgs.transfer': {
      authz: { action: 'org.transfer', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const actor = actorOf(ctx)
        await store.transfer(orgScope(ctx).tx, actor, body.toUserId)
        return { ownerUserId: body.toUserId, previousOwnerUserId: actor.userId }
      },
    },

    'orgs.members.list': {
      authz: { action: 'member.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const caller = orgScope(ctx).standing
        const byEmail = memberAllows(caller, 'member.role.update')
        const page = await store.listMembers(tx, { limit: query.limit, cursor: decodeCursor(query.cursor), text: foldedName(query.q ?? ''), byEmail, role: query.role ?? null, userId: query.userId ?? null })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const own = await rolesOfPeople(tx, page.items.map((m) => m.userId))
        return { items: page.items.map((m) => memberJson(m, caller, actorOf(ctx).userId, own.get(m.userId))), nextCursor: page.nextCursor }
      },
    },

    'orgs.members.update': {
      authz: { action: 'member.role.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const caller = orgScope(ctx).standing
        if (body.role !== undefined) await store.updateRole(tx, actorOf(ctx), caller, params.userId, body.role)
        if (body.endsOn != null && !deps.flags.isEnabled('specs.project_guests', { orgId: params.orgId, userId: actorOf(ctx).userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.project_guests' } })
        if (body.endsOn !== undefined) await store.setEnd(tx, actorOf(ctx), caller, params.userId, body.endsOn === null ? null : membershipEnd(body.endsOn, deps.now()))
        if (body.studioApprover !== undefined) await store.setStudioApprover(tx, actorOf(ctx), caller, params.userId, body.studioApprover)
        if (body.auditor !== undefined) await store.setAuditor(tx, actorOf(ctx), caller, params.userId, body.auditor)
        const member = await store.member(tx, params.userId)
        if (!member) throw new ApiError('not_found')
        // The caller's role may have changed (an owner demoting themselves): read it again for the email rule.
        const me = await standingIn(tx, actorOf(ctx).userId)
        const own = await rolesOfPeople(tx, [params.userId])
        return memberJson(member, me ?? 'viewer', actorOf(ctx).userId, own.get(params.userId))
      },
    },

    'orgs.members.remove': {
      authz: {
        // Removing yourself (leaving) needs no role; removing someone else is member.remove.
        action: (input, ctx) => (ctx.principal.kind === 'user' && ctx.principal.userId === input.params.userId ? 'member.leave' : 'member.remove'),
        // (with an API token it is always member.remove: leaving an organisation takes a session)
        orgFrom: 'params.orgId',
      },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await store.removeMember(orgScope(ctx).tx, actorOf(ctx), orgScope(ctx).standing, params.userId)
        return undefined
      },
    },

    'orgs.members.createdAccess': {
      authz: { action: 'member.remove', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { tx } = orgScope(ctx)
        const left = await store.listMemberCreatedAccess(tx, params.userId)
        // Somebody who has gone is known here by what they left. Of an id of another organisation, or one that nobody has, there is nothing to say (#2422)
        const isNothing = Object.values(left).every((kind) => kind.length === 0)
        if (isNothing && (await store.member(tx, params.userId)) === null) throw new ApiError('not_found')
        return left
      },
    },

    'orgs.members.withdrawAccess': {
      authz: { action: 'member.remove', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await store.withdrawMemberCreatedAccess(tx, actorOf(ctx), params.userId, body)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return store.listMemberCreatedAccess(tx, params.userId)
      },
    },

    'orgs.invitations.create': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: INVITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        if (body.start) {
          // it gives a role on a project, which the scopes of a token say nothing about
          if (ctx.principal.kind !== 'user') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.start', message: 'is chosen by a person in a browser, not with a token' }] })
          await checkInvitationStart(tx, deps, ctx.principal.userId, body.start)
        }
        if (!mayGiveRole(orgScope(ctx).standing, body.role)) throw notTheirsToGive('member.invite', body.role)
        await invitationQuota(deps, tx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const made = await store.createInvitation(tx, actorOf(ctx), { email: body.email, role: body.role, ...(body.start ? { start: body.start } : {}) })
        if (body.sendEmail === false) return { ...(await withLink(made)), emailed: false }
        return withLink(await sendInvitation(deps, tx, made))
      },
    },

    'orgs.invitations.starts': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return invitationStarts(tx, deps, { ...standing, userId: signedInUser(ctx).userId }, query)
      },
    },

    'orgs.invitations.list': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const page = await store.listInvitations(orgScope(ctx).tx, { limit: query.limit, cursor: decodeCursor(query.cursor) })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const now = deps.now()
        const lost = await notArrived(orgScope(ctx).tx, 'invitation.received', page.items)
        return { items: page.items.map((i) => invitationJson(i, now, lost)), nextCursor: page.nextCursor }
      },
    },

    'orgs.invitations.revoke': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await store.revokeInvitation(orgScope(ctx).tx, actorOf(ctx), params.invitationId)
        return undefined
      },
    },

    'orgs.invitations.resend': {
      authz: { action: 'member.invite', orgFrom: 'params.orgId' },
      rateLimit: INVITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await invitationQuota(deps, tx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return withLink(await sendInvitation(deps, tx, await store.resendInvitation(tx, actorOf(ctx), orgScope(ctx).standing, params.invitationId)))
      },
    },

    'invitations.lookup': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: 'read-only lookup by token' },
      async handle(ctx, { body }) {
        const { userId } = signedInUser(ctx)
        const hash = tokenHash(body.token)
        const invited = await store.findOpenInvitation(hash)
        const found = invited ?? (await firstOwnerLink(hash))
        if (!found) throw new ApiError('not_found')
        const me = await store.ownEmail(userId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          orgName: found.orgName,
          inviterName: invited?.inviterName ?? null,
          role: invited?.role ?? ('owner' as const),
          expiresAt: iso(found.expiresAt),
          emailMatches: me.verified && me.email !== null && me.email.toLowerCase() === found.email.toLowerCase(),
        }
      },
    },

    'invitations.sender': {
      authz: { public: 'whoever opens the link of an invitation has no session yet: the holder of its token learns who sent it, as its email says' },
      rateLimit: LINK_SENDER_LIMIT,
      audit: { none: 'read-only lookup by token' },
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const hash = tokenHash(body.token)
        const found = (await store.findOpenInvitation(hash)) ?? (await findGuestInvitation(deps, hash))
        if (found) return { orgName: found.orgName, inviterName: found.inviterName }
        const first = await firstOwnerLink(hash)
        if (first) return { orgName: first.orgName, inviterName: null, isFirstOwner: true as const }
        const step = await new HandoverStore(deps.db, deps.now, deps.auditSink).byToken(hash)
        if (!step) throw new ApiError('not_found')
        return { orgName: step.orgName, inviterName: step.askedBy }
      },
    },

    'invitations.accept': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { sessionId } = signedInUser(ctx)
        const hash = tokenHash(body.token)
        const found = await store.findOpenInvitation(hash)
        if (!found) {
          const first = await firstOwnerLink(hash)
          if (!first) throw new ApiError('not_found')
          const made = await store.acceptFirstOwner({ ...actorOf(ctx), sessionId }, first)
          // as after `orgs.create`: the page asks for the switches of the organisation at once
          await deps.flags.reread()
          return made
        }
        // PLT-12: the organisation's owners and admins hear of the new member, in the transaction that adds them.
        return store.acceptInvitation({ ...actorOf(ctx), sessionId }, { id: found.id, orgId: found.orgId }, async (tx, m) => {
          await letIntoStart(tx, specsContext(deps, ctx), specsActorOf(ctx), m)
          await notifyMemberJoined(deps.notifier, tx, { userId: m.userId, role: m.role, invitationId: found.id })
        })
      },
    },

    'me.currentOrg.set': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: "a preference of the person's own session" },
      async handle(ctx, { body }) {
        const { userId, sessionId } = signedInUser(ctx)
        await store.setCurrentOrg(userId, sessionId, body.orgId)
        return { currentOrgId: body.orgId }
      },
    },

    // ADR 0014: the person's own space. Asking again answers the same one, so it needs no Idempotency-Key.
    'me.personalSpace.create': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        // CTL-10: a one-customer installation makes no personal space; its one organisation is the only one.
        if (config.singleOrg) throw new ApiError('single_org')
        const actor = actorOf(ctx)
        // the one they have stays theirs, whatever their company decided since
        if (!(await store.hasPersonalSpace(actor.userId))) await requireMayStart(deps.db, actor.userId, (await store.ownEmail(actor.userId)).email)
        const { org, created } = await store.ensurePersonalSpace(actor)
        if (created) await deps.flags.reread()
        return { org: orgJson(org) }
      },
    },
  }
}

/** `/me`'s organisations part (PLT-04): memberships and the session's current organisation. */
export async function meOrganisations(store: OrgStore, ctx: RequestContext) {
  const session = sessionOf(ctx.principal)
  if (!session) throw new ApiError('unauthenticated')
  const { memberships, currentOrgId } = await store.meOrganisations(session.userId, session.sessionId)
  return {
    memberships: memberships.map((m) => ({
      orgId: m.orgId,
      slug: m.slug,
      name: m.name,
      role: m.role,
      ...(m.suspended ? { suspended: true as const } : {}),
      ...(m.personal ? { personal: true as const } : {}),
      ...(m.studioApprover ? { studioApprover: true as const } : {}),
      ...(m.auditor ? { auditor: true as const } : {}),
      ...(m.rights ? { rights: m.rights } : {}),
      ...(m.formerSlugs ? { formerSlugs: m.formerSlugs } : {}),
    })),
    currentOrgId,
    /** EVR-5: for `myLanguages`; no part of the answer. */
    standards: memberships,
  }
}
