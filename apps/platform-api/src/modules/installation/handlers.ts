/**
 * CTL-10 (#2390): the routes of an installation for one organisation (contract: platform-client schemas/installation.ts). Where several organisations share the
 * product they answer 404, whoever asks.
 *
 * GET  /api/v1/orgs/:orgId/installation            installation.get     org.installation.manage
 * PUT  /api/v1/orgs/:orgId/installation/outgoing   installation.switch  org.installation.manage, signed in less than 5 minutes ago
 * POST /api/v1/orgs/:orgId/installation/look       installation.look    org.installation.manage
 * GET  /api/v1/orgs/:orgId/installation/update     installation.update  org.installation.manage
 */
import type { INSTALLATION_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import type { Changer } from './installation.ts'

const MANAGES = { action: 'org.installation.manage', orgFrom: 'params.orgId' } as const
const READS = { key: 'user', limit: 240, windowSeconds: 60 } as const
const WRITES = { key: 'user', limit: 30, windowSeconds: 60 } as const
/** Each of them is a question to somebody outside. */
const LOOKS = { key: 'user', limit: 6, windowSeconds: 60 } as const
const RECENT_AUTH_SECONDS = 5 * 60

const changerOf = (ctx: RequestContext): Changer => ({ userId: actingPerson(ctx), requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null })

export function installationHandlers({ installation, db }: AppDeps): Handlers<typeof INSTALLATION_ROUTES> {
  /** After the right was looked at, so nobody learns more than the members of the organisation. */
  const own = (ctx: RequestContext) => {
    if (!installation.isOwn) throw new ApiError('not_found')
    ctx.responseHeaders.set('Cache-Control', 'no-store')
  }
  return {
    'installation.get': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        own(ctx)
        return installation.view(orgScope(ctx).tx)
      },
    },
    'installation.switch': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: { none: 'modules/installation/installation.ts writes installation.outgoing_switched in the transaction of the change' },
      handle(ctx, { body: { kind, isOn } }) {
        own(ctx)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        return installation.switch(orgScope(ctx).tx, changerOf(ctx), kind, isOn)
      },
    },
    'installation.look': {
      // the question to the update service can take its time, and holds no transaction
      authz: { ...MANAGES, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: 'it asks which versions there are, as the daily job does, and changes nothing that anybody set' },
      async handle(ctx, { params: { orgId } }) {
        own(ctx)
        const userId = actingPerson(ctx)
        await installation.look(orgId)
        return db.withOrg(orgId, (tx) => installation.view(tx), { userId, name: 'installation.view' })
      },
    },
    'installation.update': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle(ctx, { query: { version } }) {
        own(ctx)
        return installation.update(orgScope(ctx).tx, version)
      },
    },
  }
}
