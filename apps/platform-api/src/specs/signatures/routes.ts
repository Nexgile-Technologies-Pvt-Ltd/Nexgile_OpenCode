/**
 * The routes of signatures (SGN-11, docs/specs/signatures.md): signing an approval in three steps (`requests.ts`), and the
 * signatures of a document with their check (`store.ts`). A request belongs to the person who made it: 404 for anybody else.
 */
import type { SPECS_SIGNATURE_ROUTES, SigningRequest, SpecPhase, StartSigningBody } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { sessionOf, type SessionInfo } from '../../modules/identity/sessions.ts'
import { APPROVAL_CALLS, approvalsEnv, approvePhaseOf, rehearseApproval } from '../approvals.ts'
import { getGuestDocument } from '../guests/documents.ts'
import { actorOf, OWN_AUDIT, READS, sharedDocumentResource, specResource, WRITES } from '../http.ts'
import type { SealKeys } from './record.ts'
import { cancelRequest, claimedBy, inputOf, readRequest, requestJson, resultOf, storeRequest, type RequestRow } from './requests.ts'
import { checkSignature, documentSignatures } from './store.ts'

type R = typeof SPECS_SIGNATURE_ROUTES

const REQUEST_AUDIT = 'keeps what the person is about to sign, for them alone; the signature is recorded with its approval (specs.phase.approval_added)'

/** The keys that seal signatures: those of the installation that also seal confirmed rules (RUL-2). */
export const signatureKeys = (deps: AppDeps): SealKeys => [deps.config.notifications.unsubscribeKey, ...deps.config.notifications.previousUnsubscribeKeys]

/** The session of a person in a browser. Every route here is for one: an API token has been refused before this. */
function browserSession(ctx: RequestContext): SessionInfo & { identityProviderId: string | null } {
  const session = sessionOf(ctx.principal)
  if (!session || ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { ...session, identityProviderId: ctx.principal.identityProviderId ?? null }
}

export function signatureHandlers(deps: AppDeps): Handlers<R> {
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, fn: Parameters<typeof deps.db.withOrg<T>>[1]) => deps.db.withOrg(orgId, fn, { userId: actorOf(ctx).userId, name })

  const start = async (ctx: RequestContext, orgId: string, spec: { id: string; phase: SpecPhase }, body: StartSigningBody, asGuest: boolean): Promise<SigningRequest> => {
    const session = browserSession(ctx)
    const actor = actorOf(ctx)
    const forUserId = await rehearseApproval(approvalsEnv(deps), actor, orgId, spec.id, spec.phase, { ...inputOf(body), asGuest })
    return inOrg(ctx, orgId, 'specs.signing.start', async (tx) => {
      const id = await storeRequest(tx, actor, spec, body, { asGuest, forUserId }, new Date(deps.now()))
      return requestJson(tx, (await readRequest(tx, id, actor.userId, session.sessionId))!, session, deps.now())
    })
  }

  /** Their own request, or 404. */
  const requestOf = async (ctx: RequestContext, orgId: string, id: string): Promise<RequestRow> => {
    const row = await inOrg(ctx, orgId, 'specs.signing.read', (tx) => readRequest(tx, id, actorOf(ctx).userId, browserSession(ctx).sessionId))
    if (!row) throw new ApiError('not_found')
    return row
  }

  // whoever may open the organisation: the request itself says whose it is, and approving checks everything else again
  const own = { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only', guests: true } as const
  const reader = { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only', guests: true } as const

  return {
    'specs.signing.start': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: APPROVAL_CALLS,
      audit: { none: REQUEST_AUDIT },
      handle: (ctx, { params, body }) => start(ctx, params.orgId, { id: params.specId, phase: params.phase }, body, false),
    },

    'guest.documents.startSigning': {
      authz: reader,
      rateLimit: APPROVAL_CALLS,
      audit: { none: REQUEST_AUDIT },
      async handle(ctx, { params, body }) {
        if (!ctx.org?.guest) throw new ApiError('not_found')
        const document = await getGuestDocument(deps.db, params.orgId, actorOf(ctx), params.documentId, {})
        if (!document.signing || !document.specId) throw new ApiError('forbidden', 'You were not asked to approve this document.')
        return start(ctx, params.orgId, { id: document.specId, phase: document.signing.phase }, body, true)
      },
    },

    'specs.signing.get': {
      authz: own,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const row = await requestOf(ctx, params.orgId, params.signingId)
        return inOrg(ctx, params.orgId, 'specs.signing.get', (tx) => requestJson(tx, row, browserSession(ctx), deps.now()))
      },
    },

    'specs.signing.sign': {
      authz: own,
      rateLimit: APPROVAL_CALLS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const session = browserSession(ctx)
        const row = await requestOf(ctx, params.orgId, params.signingId)
        // said before the checks of the approval, whose answers would hide it: signed already, too late, or not signed in again
        claimedBy(row, session, deps.now())
        const result = await approvePhaseOf(approvalsEnv(deps), actorOf(ctx), params.orgId, row.specId, row.phase, {
          ...row.input,
          asGuest: row.asGuest,
          signing: { id: row.id, session, keys: signatureKeys(deps) },
        })
        return resultOf(row.id, result)
      },
    },

    'specs.signing.cancel': {
      authz: own,
      rateLimit: WRITES,
      audit: { none: REQUEST_AUDIT },
      async handle(ctx, { params }) {
        await requestOf(ctx, params.orgId, params.signingId)
        await inOrg(ctx, params.orgId, 'specs.signing.cancel', (tx) => cancelRequest(tx, params.signingId, actorOf(ctx).userId, new Date(deps.now())))
        return undefined
      },
    },

    'specs.signatures.list': {
      authz: reader,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'specs.signatures.list', (tx) => documentSignatures(tx, params.documentId)),
    },

    'specs.signatures.check': {
      authz: reader,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'specs.signatures.check', (tx) => checkSignature(tx, params.documentId, params.signatureId, signatureKeys(deps), new Date(deps.now()))),
    },
  }
}
