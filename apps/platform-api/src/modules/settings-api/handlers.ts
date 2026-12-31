/**
 * The settings of an organisation through the API (CLI-10; schemas: `@nexgile/platform-client` schemas/settings-api.ts; docs/cloud/settings-api.md), behind
 * `cloud.settings_api`.
 *
 * GET    /api/v1/orgs/:orgId/config                        settingsApi.kinds     what there is, and what only a person can set
 * GET    /api/v1/orgs/:orgId/config/managed                settingsApi.managed   what is kept in code, for the pages
 * DELETE /api/v1/orgs/:orgId/config/managed/:kind/:id      settingsApi.unmark    it is not kept in code any more
 * POST   /api/v1/orgs/:orgId/config/check                  settingsApi.check     what a whole set would change; nothing stays of it
 * GET    /api/v1/orgs/:orgId/config/:kind                  settingsApi.list
 * POST   /api/v1/orgs/:orgId/config/:kind                  settingsApi.create
 * GET    /api/v1/orgs/:orgId/config/:kind/:id              settingsApi.get       with an ETag
 * PATCH  /api/v1/orgs/:orgId/config/:kind/:id              settingsApi.change    needs If-Match
 * DELETE /api/v1/orgs/:orgId/config/:kind/:id              settingsApi.delete    needs If-Match
 *
 * `org.read` opens these routes to a member only: the right that a setting needs is asked for by the route of its page, which does the work (run.ts, call.ts).
 */
import { SETTINGS_KIND_NAMES, SETTINGS_ONE, settingsScopes, SETTINGS_PROTECTED_SCOPE, type ROUTES, type SettingsKind } from '@nexgile/platform-client'
import { settingsKind, type SettingsKindInfo } from '@nexgile/platform-client/schemas/settings-kinds'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { PageRoutes } from './call.ts'
import { DRIVERS } from './kinds/index.ts'
import { KIND_WORDS, NOT } from './kinds/words.ts'
import { Settings } from './run.ts'

type Routes = typeof ROUTES
type Ids = Extract<keyof Routes, `settingsApi.${string}`>

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** The route of the page has its own limit besides, which counts for the page and for this together. */
const WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHECKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const MEMBER = { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const PAGE_AUDIT = { none: 'the route of the page writes its own row in the transaction of the change, with the name of the token; settings.marked says that it is kept in code' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** An id that cannot be one of the kind is answered as one that is not there. */
function idOf(kind: SettingsKind, id: string): string {
  const { one, named } = settingsKind(kind)
  if (one ? id !== SETTINGS_ONE : !named && !UUID.test(id)) throw new ApiError('not_found')
  return id
}

const ifMatchOf = (ctx: RequestContext): string | null => ctx.headers.get('if-match')?.trim() || null

export function settingsApiHandlers(deps: AppDeps, pages: Record<string, HandlerDef<any> | undefined>): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const settings = new Settings(deps, new PageRoutes(deps, pages), DRIVERS)
  const answered = <T extends { etag: string }>(ctx: RequestContext, item: T): T => {
    ctx.responseHeaders.set('ETag', item.etag)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return item
  }
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

  return {
    'settingsApi.kinds': {
      authz: MEMBER,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return {
          kinds: SETTINGS_KIND_NAMES.map((kind) => {
            const info: SettingsKindInfo = settingsKind(kind)
            const { title, why } = KIND_WORDS[kind]
            return {
              kind,
              area: info.area,
              page: info.page,
              title,
              one: info.one === true,
              named: info.named === true,
              may: [...info.may],
              why: why ?? null,
              key: info.key ?? null,
              fixed: [...(info.fixed ?? [])],
              writeOnly: [...(info.writeOnly ?? [])],
              refs: { ...info.refs },
              scopes: { ...settingsScopes(info.area), protected: info.isProtected ? SETTINGS_PROTECTED_SCOPE : null },
              isOn: settings.isOn(kind, ctx),
            }
          }),
          not: NOT.map(({ name, page, why, readAs = null }) => ({ name, page, why, readAs })),
        }
      },
    },
    'settingsApi.managed': {
      authz: MEMBER,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        return { items: await settings.managed(ctx, query) }
      },
    },
    'settingsApi.unmark': {
      authz: MEMBER,
      rateLimit: WRITES,
      audit: { none: 'settings.marked is written in the transaction that takes the mark away' },
      async handle(ctx, { params }) {
        await settings.unmark(params.kind, ctx, idOf(params.kind, params.id))
        return undefined
      },
    },
    'settingsApi.check': {
      authz: MEMBER,
      rateLimit: CHECKS,
      audit: { none: 'nothing stays of it: what was tried is taken back, with its rows of the audit log' },
      async handle(ctx, { body }) {
        noStore(ctx)
        for (const { kind, id } of body.settings) if (id !== undefined) idOf(kind, id)
        const answers = await settings.check(ctx, body.settings, body.whole)
        return { settings: answers, changes: answers.filter((a) => a.what !== 'nothing' && !a.problem).length, problems: answers.filter((a) => a.problem).length }
      },
    },
    'settingsApi.list': {
      authz: MEMBER,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params, query }) {
        noStore(ctx)
        return settings.list(params.kind, ctx, query)
      },
    },
    'settingsApi.create': {
      authz: MEMBER,
      rateLimit: WRITES,
      audit: PAGE_AUDIT,
      handle: async (ctx, { params, body }) => answered(ctx, await settings.create(params.kind, ctx, body)),
    },
    'settingsApi.get': {
      authz: MEMBER,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => answered(ctx, await settings.get(params.kind, ctx, idOf(params.kind, params.id))),
    },
    'settingsApi.change': {
      authz: MEMBER,
      rateLimit: WRITES,
      audit: PAGE_AUDIT,
      handle: async (ctx, { params, body }) => answered(ctx, await settings.change(params.kind, ctx, idOf(params.kind, params.id), body, ifMatchOf(ctx))),
    },
    'settingsApi.delete': {
      authz: MEMBER,
      rateLimit: WRITES,
      audit: PAGE_AUDIT,
      async handle(ctx, { params }) {
        await settings.delete(params.kind, ctx, idOf(params.kind, params.id), ifMatchOf(ctx))
        return undefined
      },
    },
  }
}
