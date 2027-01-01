/**
 * The routes of the designs for emails (STP-3, `STUDIO_MAIL_DESIGN_ROUTES`; docs/agents/mail-designs.md), behind the switch `studio.gaps.flw`. Every member reads
 * them. Owners and Admins change them, and take a version into use after they signed in again. No answer waits for a mail server but that of the test.
 */
import { STUDIO_MAIL_DESIGN_LIMITS as L, type STUDIO_MAIL_DESIGN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { isClosed } from '../../modules/installation/gate.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { errorText, sendForPage } from '../../notifications/email/provider.ts'
import { actorOf } from '../projects/routes.ts'
import { releaseEnvOf } from '../releases/routes.ts'
import { allowFront, create, type DesignActor, discard, fileOf, goBack, listOf, pageOf, remove, removeFront, save, sign, statementOf, testMail, use, versionOf, withdraw } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const TESTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3_600 }
const SEND_MS = 20_000

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.mail_design.* or studio.mail_front.* audit row in the transaction of the change (none when nothing changed)' } as const

const who = (ctx: RequestContext): DesignActor => ({ ...actorOf(ctx), mayWrite: memberAllows(ctx.org!.standing, 'studio.runtime.manage') })

export function studioMailDesignHandlers(deps: AppDeps): Handlers<typeof STUDIO_MAIL_DESIGN_ROUTES> {
  const env = releaseEnvOf(deps)
  /** What people outside see of the company: the person at the keyboard has to be the one who signed in. */
  const lately = (ctx: RequestContext): void => requireRecentAuth(ctx, L.recentMinutes * 60)
  return {
    'studio.mailDesigns.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listOf(orgScope(ctx).tx, who(ctx)) },
    'studio.mailDesigns.create': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => create(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.mailDesigns.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => pageOf(orgScope(ctx).tx, who(ctx), params.designId) },
    'studio.mailDesigns.delete': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await remove(env, orgScope(ctx).tx, who(ctx), params.designId)
        return undefined
      },
    },
    'studio.mailDesigns.version': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => versionOf(orgScope(ctx).tx, params.designId, params.number) },
    'studio.mailDesigns.file': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: READS, audit: null,
      async handle(ctx, { params }) {
        const { name, bytes } = await deps.db.withOrg(params.orgId, (tx) => fileOf(tx, params.designId, params.number), { name: 'studio.mail_designs.file' })
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: new Response(bytes as Uint8Array<ArrayBuffer>).body!, contentType: 'application/json' }
      },
    },
    'studio.mailDesigns.save': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => save(env, orgScope(ctx).tx, who(ctx), params.designId, body) },
    'studio.mailDesigns.discard': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => discard(env, orgScope(ctx).tx, who(ctx), params.designId, body.revision) },
    'studio.mailDesigns.goBack': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => goBack(env, orgScope(ctx).tx, who(ctx), params.designId, body) },
    'studio.mailDesigns.test': {
      // the mail server is asked after the transaction
      authz: { ...MANAGE, transaction: 'authz-only' }, rateLimit: TESTS, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        const actor = who(ctx)
        if (isClosed('mail')) throw new ApiError('conflict', 'This installation sends no email.', { details: { reason: 'no_mail' } })
        const { publicUrl, email } = deps.config
        const mail = await deps.db.withOrg(params.orgId, (tx) => testMail(env, tx, actor, params.designId, { ...body, from: email.from, replyTo: email.replyTo ?? null, publicUrl }), { userId: actor.userId, name: 'studio.mail_designs.test' })
        try {
          await sendForPage(deps.emailProvider, mail, AbortSignal.any([ctx.signal, AbortSignal.timeout(SEND_MS)]))
        } catch (error) {
          ctx.log.warn('A test of a design for emails could not be sent', { event: 'studio_mail_design_test', outcome: 'send_failed', reason: errorText(error) })
          throw new ApiError('unavailable', 'The test could not be sent. Try again in a moment.')
        }
        return { to: mail.to }
      },
    },
    'studio.mailDesigns.use': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return use(env, orgScope(ctx).tx, who(ctx), params.designId, body.revision)
      },
    },
    'studio.mailDesigns.statement': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params }) => statementOf(orgScope(ctx).tx, params.designId) },
    'studio.mailDesigns.sign': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return sign(env, orgScope(ctx).tx, who(ctx), params.designId, body)
      },
    },
    'studio.mailDesigns.withdraw': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => withdraw(env, orgScope(ctx).tx, who(ctx), params.designId, body.revision) },
    'studio.mailDesigns.allowFront': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { body }) {
        lately(ctx)
        return allowFront(env, orgScope(ctx).tx, who(ctx), body)
      },
    },
    'studio.mailDesigns.removeFront': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => removeFront(env, orgScope(ctx).tx, who(ctx), body.address) },
  }
}
