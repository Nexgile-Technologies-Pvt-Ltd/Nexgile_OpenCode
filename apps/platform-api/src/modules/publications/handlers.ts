/** The routes of published creations (SHW-3; packages/platform-client/src/schemas/publications.ts says who may what, docs/cloud/published-creations.md how it works). */
import { PUBLICATIONS_PAGE, PUBLICATION_ROUTES, publicationAudiencesWithin, PUBLICATION_AUDIENCES, publicationEnd, PUBLISHED_PAGE_TYPE, type PublicationReach, type PublishedRowWrite } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { fromRequest } from '../address-lists/came-from.ts'
import { changedMeanwhile, detail, endByPerson, lookAt, ofCreation, publicationJson, publish, type Publisher, update } from './service.ts'
import { capExpiry, countFor, type KeptRules, listPublications, lockRules, readRules, writeRules } from './store.ts'
import { ask, open, page, rows, type Visitor, write } from './visits.ts'

type Routes = typeof PUBLICATION_ROUTES

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A look or a version makes the workspace draw the page. */
const MAKES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** An open page asks every few seconds whether it is still there, in each tab. */
const VISITS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const PAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const ASKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
/** The same from one network address, behind which a whole office may be. */
const LINK_VISITS: RateLimitRule = { key: 'ip', limit: 1200, windowSeconds: 60 }
const LINK_PAGES: RateLimitRule = { key: 'ip', limit: 240, windowSeconds: 60 }
const LINK_WRITES: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }

const OWN_AUDIT = 'the publications module writes its own audit rows (publication.*) in the transaction of the change'
const LOOKS = 'nothing changes: who opened a page is counted beside it, and not written down'

/** A member of the organisation; their place in the workspace, and with the page, is asked in the transaction of the work. */
const member = { action: 'workspace.list', orgFrom: 'params.orgId' } as const
const admin = { action: 'org.update', orgFrom: 'params.orgId' } as const
const anybody = { public: 'somebody who has the address of a page that is published for everybody with the link' } as const

function publisherOf(ctx: RequestContext): Publisher {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    userId: principal.userId,
    isService: principal.kind === 'api_token' && principal.tokenKind === 'service',
    actor: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

/** `<time>_<id>` of the last one of the page before. */
const CURSOR = /^(\d{4}-\d{2}-\d{2}T[\d:.]{8,15}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
function beforeOf(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined) return null
  const [, at, id] = CURSOR.exec(cursor) ?? []
  if (!at || !id || Number.isNaN(Date.parse(at))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return { at: new Date(at), id }
}

export function publicationHandlers(deps: AppDeps): { [K in keyof Routes]: HandlerDef<Routes[K]> } {
  const visitorOf = (ctx: RequestContext): Visitor => ({
    principal: ctx.principal.kind === 'user' ? ctx.principal : null, from: fromRequest(ctx, ctx.clientIp, deps.config.trustProxyHops),
    requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  })
  const person = (ctx: RequestContext): Visitor => {
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    return visitorOf(ctx)
  }
  /** Without an account, whatever else came with the request. */
  const stranger = (ctx: RequestContext): Visitor => ({ ...visitorOf(ctx), principal: null })
  const unkept = <T>(ctx: RequestContext, answer: T): T => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return answer
  }
  const file = async (ctx: RequestContext, who: Visitor, body: { name: string; version: number }) => unkept(ctx, { contentType: PUBLISHED_PAGE_TYPE, body: await page(deps, who, body.name, body.version) })

  const rulesJson = async (ctx: RequestContext, { rules, revision }: KeptRules) => {
    const allowed = publicationAudiencesWithin(rules.reach)
    return { rules, revision, heldBack: await countFor(orgScope(ctx).tx, PUBLICATION_AUDIENCES.filter((one) => !allowed.includes(one)), new Date(deps.now())) }
  }

  return {
    'publications.look': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: MAKES,
      audit: { none: 'nothing changes: the workspace says what would go out' },
      handle: (ctx, { params, body }) => lookAt(deps, params, publisherOf(ctx), body.creationId, body.wake),
    },
    'publications.publish': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: MAKES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => publish(deps, params, publisherOf(ctx), body),
    },
    'publications.ofCreation': {
      authz: member,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => ofCreation(deps, orgScope(ctx).tx, params.workspaceId, query.creationId, publisherOf(ctx)),
    },
    'publications.list': {
      authz: member,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        const by = publisherOf(ctx)
        const mayAll = memberAllows(standing, 'org.update')
        if (query.whose === 'all' && !mayAll) throw new ApiError('forbidden', 'Only administrators look at the pages of everybody.', { details: { reason: 'not_admin' } })
        const { rows, total } = await listPublications(tx, {
          at: new Date(deps.now()), createdBy: query.whose === 'all' ? null : by.userId, search: query.search || null, before: beforeOf(query.cursor), limit: PUBLICATIONS_PAGE + 1,
        })
        const { rules } = await readRules(tx)
        const publications = []
        for (const row of rows.slice(0, PUBLICATIONS_PAGE)) publications.push({ ...(await publicationJson(deps, tx, rules, row)), workspaceName: row.workspaceName })
        const last = publications.at(-1)
        return { publications, total, nextCursor: rows.length > PUBLICATIONS_PAGE && last ? `${last.publishedAt}_${last.id}` : null, mayAll }
      },
    },
    'publications.get': {
      authz: member,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => detail(deps, orgScope(ctx).tx, params.publicationId, publisherOf(ctx)),
    },
    'publications.update': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => update(deps, params.orgId, params.publicationId, publisherOf(ctx), body),
    },
    'publications.end': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await endByPerson(deps, params.orgId, params.publicationId, publisherOf(ctx))
        return { ended: true as const }
      },
    },
    'publications.rules': {
      authz: admin,
      rateLimit: READS,
      audit: null,
      handle: async (ctx) => rulesJson(ctx, await readRules(orgScope(ctx).tx)),
    },
    'publications.saveRules': {
      authz: admin,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const by = publisherOf(ctx)
        const { tx } = orgScope(ctx)
        const { revision, ...rules } = body
        await lockRules(tx)
        const before = await readRules(tx)
        if (revision !== undefined && revision !== before.revision) throw changedMeanwhile()
        const at = new Date(deps.now())
        await writeRules(tx, rules, by.userId, at)
        if (rules.days < before.rules.days) await capExpiry(tx, publicationEnd(at, rules.days))
        const answer = await rulesJson(ctx, await readRules(tx))
        await deps.auditSink.record({
          orgId: tx.orgId, actor: by.actor, action: 'publication.rules_changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success',
          details: { reach: rules.reach satisfies PublicationReach, days: rules.days, asks_model: rules.asksModel, held_back: answer.heldBack }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
        }, tx)
        return answer
      },
    },

    // Whose page it is comes from its address; the person's right is asked in `visits.ts`, as for every route of the organisation
    'publications.open': { authz: async () => 'allow', rateLimit: VISITS, audit: { none: LOOKS }, handle: async (ctx, { body }) => unkept(ctx, await open(deps, person(ctx), body.name)) },
    'publications.page': { authz: async () => 'allow', rateLimit: PAGES, audit: { none: LOOKS }, handle: (ctx, { body }) => file(ctx, person(ctx), body) },
    'publications.rows': { authz: async () => 'allow', rateLimit: VISITS, audit: { none: LOOKS }, handle: async (ctx, { body }) => unkept(ctx, await rows(deps, person(ctx), body.name, body.rev)) },
    'publications.write': {
      authz: async () => 'allow', rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: async (ctx, { body }) => unkept(ctx, await write(deps, person(ctx), body.name, body.writes as PublishedRowWrite[])),
    },
    'publications.ask': {
      authz: async () => 'allow', rateLimit: ASKS, audit: { none: 'counted in the use of AI, in the name of who published the page' }, handle: async (ctx, { body }) => unkept(ctx, await ask(deps, person(ctx), body, ctx.log, ctx.signal)),
    },
    'publications.linkOpen': { authz: anybody, rateLimit: LINK_VISITS, audit: { none: LOOKS }, handle: async (ctx, { body }) => unkept(ctx, await open(deps, stranger(ctx), body.name)) },
    'publications.linkPage': { authz: anybody, rateLimit: LINK_PAGES, audit: { none: LOOKS }, handle: (ctx, { body }) => file(ctx, stranger(ctx), body) },
    'publications.linkRows': { authz: anybody, rateLimit: LINK_VISITS, audit: { none: LOOKS }, handle: async (ctx, { body }) => unkept(ctx, await rows(deps, stranger(ctx), body.name, body.rev)) },
    'publications.linkWrite': {
      authz: anybody, rateLimit: LINK_WRITES, audit: { none: OWN_AUDIT }, handle: async (ctx, { body }) => unkept(ctx, await write(deps, stranger(ctx), body.name, body.writes as PublishedRowWrite[])),
    },
  }
}
