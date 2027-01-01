/**
 * CTL-4 (#2384): the routes of the allowed addresses (contract: platform-client schemas/address-list.ts; rules: store.ts), behind `cloud.ip_list`.
 *
 * GET  /api/v1/orgs/:orgId/address-list            addressList.get       org.addresses.manage
 * PUT  /api/v1/orgs/:orgId/address-list            addressList.set       org.addresses.manage, signed in less than 5 minutes ago
 * GET  /api/v1/orgs/:orgId/address-list/refusals   addressList.refusals  org.addresses.manage
 * POST /api/v1/me/ways-back                        me.waysBack.send      an Owner whom the list refuses now
 * POST /api/v1/me/ways-back/use                    me.waysBack.use       the same Owner, with the link
 *
 * The first three go through the list themselves, as every route of an organisation.
 */
import type { ADDRESS_LIST_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { languageToWrite, speaksFor } from '../../languages/index.ts'
import { errorText, sendForPage } from '../../notifications/email/provider.ts'
import { suppressionOf } from '../../notifications/email/suppressions.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { randomToken } from '../identity/tokens.ts'
import { whereFrom } from './came-from.ts'
import { type Actor, beginWayBack, dropWayBack, findWayBack, hashOfToken, readList, readRefusals, saveList, type SignedInActor, useWayBack } from './store.ts'
import { wayBackMessage } from './way-back-email.ts'

const MANAGES = { action: 'org.addresses.manage', orgFrom: 'params.orgId' } as const
const READS = { key: 'user', limit: 240, windowSeconds: 60 } as const
const WRITES = { key: 'user', limit: 30, windowSeconds: 60 } as const
const OWN_AUDIT = { none: 'modules/address-lists/store.ts writes address_list.* in the transaction of the change' }
const RECENT_AUTH_SECONDS = 5 * 60
/** The email provider gets so long to take the message. */
const SEND_TIMEOUT_MS = 10_000

const anybody = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? ('allow' as const) : ('deny' as const))

/** Who changes the list: the signed-in person, or the one of a token that keeps the settings in code. */
const changerOf = (ctx: RequestContext): Actor => ({ userId: actingPerson(ctx), requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null })

function actorOf(ctx: RequestContext): SignedInActor {
  const { principal } = ctx
  if (principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { ...changerOf(ctx), sessionId: principal.sessionId }
}

/** `olivia@acme.test` as `o•••@acme.test`: enough to know which mailbox. */
export const hintOf = (email: string): string => email.replace(/^(.)[^@]*(?=@)/u, '$1•••')

export function addressListHandlers(deps: AppDeps): Handlers<typeof ADDRESS_LIST_ROUTES> {
  const { addressLists, auditSink, config, db } = deps
  const here = (ctx: RequestContext) => whereFrom(ctx.principal)?.address ?? null
  const now = () => new Date(deps.now())
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  return {
    'addressList.get': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        noStore(ctx)
        return readList(orgScope(ctx).tx, here(ctx))
      },
    },
    'addressList.set': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        return saveList(orgScope(ctx).tx, auditSink, now(), changerOf(ctx), here(ctx), body)
      },
    },
    'addressList.refusals': {
      // what this copy of the platform still counts is written first, which needs a transaction of its own
      authz: { ...MANAGES, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        noStore(ctx)
        await addressLists.write()
        return db.withOrg(params.orgId, (tx) => readRefusals(tx, now(), query), { userId: actorOf(ctx).userId, name: 'address_lists.refusals' })
      },
    },
    'me.waysBack.send': {
      authz: anybody,
      rateLimit: [
        { key: 'user', limit: 10, windowSeconds: 900 },
        { key: 'user', limit: 30, windowSeconds: 86_400 },
      ],
      audit: OWN_AUDIT,
      async handle(ctx, { body: { orgId } }) {
        noStore(ctx)
        const actor = actorOf(ctx)
        const token = randomToken()
        const way = await db.withOrg(
          orgId,
          async (tx) => {
            const begun = await beginWayBack(tx, auditSink, now(), actor, hashOfToken(token))
            // after the question whether they are an Owner: nobody else learns whether there is a list
            if (!addressLists.outside(ctx.principal, orgId)) throw new ApiError('conflict', 'The organisation is open to you from here.', { details: { reason: 'not_refused' } })
            return begun
          },
          { userId: actor.userId, name: 'address_lists.way_back' },
        )
        const answer = { sentTo: hintOf(way.to), expiresAt: way.expiresAt.toISOString() }
        if (way.isSent) return answer
        const drop = () => db.withOrg(orgId, (tx) => dropWayBack(tx, way.id), { userId: actor.userId, name: 'address_lists.way_back_drop' })
        const blocked = await db.system('email.send', (tx) => suppressionOf(tx, way.to), { name: 'address_lists.suppression' })
        if (blocked === 'bounce' || blocked === 'complaint') {
          await drop()
          ctx.log.warn('A way back was not sent: the address is suppressed', { event: 'address_list_way_back', outcome: 'suppressed', reason: blocked })
          throw new ApiError('conflict', 'Emails to your address come back, so the link cannot go there. Ask another owner to add your address to the list.', { details: { reason: 'mail_comes_back' } })
        }
        try {
          await sendForPage(
            deps.emailProvider,
            wayBackMessage({ to: way.to, token, language: languageToWrite(speaksFor(deps.flags), { orgId, userId: actor.userId }, way.languages, way.standard), organisation: way.organisation, isPersonal: way.isPersonal, address: ctx.clientIp === 'unknown' ? null : ctx.clientIp, from: config.email.from, replyTo: config.email.replyTo, publicUrl: config.publicUrl, idempotencyKey: way.id }),
            AbortSignal.timeout(SEND_TIMEOUT_MS),
          )
        } catch (err) {
          await drop().catch((e) => ctx.log.error('A way back that was not sent could not be deleted', { event: 'address_list_way_back_drop_failed', err: e }))
          ctx.log.warn('A way back could not be sent', { event: 'address_list_way_back', outcome: 'send_failed', provider: deps.emailProvider.name, reason: errorText(err) })
          throw new ApiError('unavailable', 'The email could not be sent. Try again shortly.')
        }
        return answer
      },
    },
    'me.waysBack.use': {
      authz: anybody,
      rateLimit: { key: 'user', limit: 20, windowSeconds: 900 },
      audit: OWN_AUDIT,
      async handle(ctx, { body: { token } }) {
        noStore(ctx)
        const actor = actorOf(ctx)
        const found = await db.system('address_lists.way_back', (tx) => findWayBack(tx, hashOfToken(token), actor.userId), { name: 'address_lists.way_back' })
        if (!found) throw new ApiError('not_found', 'There is no such link for your account. Sign in as the person who got the email, or ask for a new link.')
        const { org, until } = await db.withOrg(found.orgId, (tx) => useWayBack(tx, auditSink, now(), actor, found.id), { userId: actor.userId, name: 'address_lists.way_back_use' })
        return { org, until: until.toISOString() }
      },
    },
  }
}
