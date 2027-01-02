/**
 * The routes of the company map (CMP-1, `COMPANY_MAP_ROUTES`; docs/cloud/company-map.md, docs/cloud/roles.md).
 *
 * Every member reads what counts, each of them about the sources that they may ask. Whoever may write adds and changes entries, and whoever may approve decides. These two are separate
 * rights, so the routes that do both let every reader in, and the service asks for the right of each decision. A token, whoever it belongs to, reads what counts, tries a text and puts in
 * drafts; it never writes, decides or approves. A map of another organisation is not there.
 */
import type { COMPANY_MAP_ROUTES } from '@nexgile/platform-client'
import { memberIdOf, orgScope } from '../authz/authorize.ts'
import { auditActor } from '../audit/route-hook.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { tryContent, tryEntry } from './checks.ts'
import { seesDraft } from './drafting/view.ts'
import { compareWith, putDrafts } from './drafts.ts'
import { CompanyMapStreams } from './events.ts'
import { SignedIn } from './people.ts'
import { createEntry, decide, decideMany, mapEntry, mapHistory, mapList, setMap, type Decider, type Doer, type MapEnv } from './service.ts'
import { viewerOf } from './viewer.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Somebody who only confirms what they know decides about one entry in a second. */
const DECISIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** A file of drafts can have thousands of entries, and somebody who takes over one after the other sends it each time. */
const DRAFTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** A page tries a text while somebody writes it. */
const TRIES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const STREAMS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const READ = { action: 'company_map.read', orgFrom: 'params.orgId' } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'company_map.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own company_map.* rows in the transaction of the decision (none when nothing changed)' } as const

const NO_ROW = { none: 'changes nothing: it says what would be wrong with a text, or what drafts would change' } as const

const NO_DRAFT = '00000000-0000-0000-0000-000000000000'
const LAST_EVENT = /^[0-9]{1,19}$/

export function doerOf(ctx: RequestContext): Doer {
  const { actorType, actorId } = auditActor(ctx.principal)
  return { audit: { type: actorType, id: actorId }, meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null } }
}

/** The person in front of the page, who decides, with the rights that they have at this moment. Also for the routes of the versions and of the graph, so that this file alone makes one. */
export function deciderOf(ctx: RequestContext): Decider {
  const person = SignedIn.of(ctx)
  return { ...doerOf(ctx), person, viewer: { ...viewerOf(ctx), userId: person.userId } }
}

export function companyMapHandlers(deps: AppDeps): Handlers<typeof COMPANY_MAP_ROUTES> {
  const env: MapEnv = { audit: deps.auditSink, now: deps.now }
  const streams = new CompanyMapStreams({ db: deps.db, logger: deps.logger, isOn: (orgId, userId) => deps.flags.isEnabled('cloud.company_map', { orgId, userId }) })
  deps.lifecycle.onShutdown('company_map.events', () => streams.close())
  const keyOf = ({ kind, entryId }: { kind: Parameters<typeof mapEntry>[3]['kind']; entryId: string }) => ({ kind, id: entryId })

  return {
    'companyMap.list': { authz: READ, rateLimit: READS, audit: null, handle: async (ctx, { query }) => {
      const [{ tx }, viewer] = [orgScope(ctx), viewerOf(ctx)]
      // one that is not for this person has no entries, as one that is not there
      return mapList(env, tx, viewer, query.draft !== undefined && !(await seesDraft(tx, viewer, query.draft)) ? { ...query, draft: NO_DRAFT } : query)
    } },
    'companyMap.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { params }) => mapEntry(env, orgScope(ctx).tx, viewerOf(ctx), keyOf(params)) },
    'companyMap.history': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => mapHistory(orgScope(ctx).tx, viewerOf(ctx), keyOf(params), query.before) },
    'companyMap.events': {
      authz: { ...READ, transaction: 'authz-only' },
      rateLimit: STREAMS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { userId } = SignedIn.of(ctx)
        const isBack = LAST_EVENT.test(ctx.headers.get('last-event-id')?.trim() ?? '') || query.lastEventId !== undefined
        return { body: await deps.db.withOrg(params.orgId, (tx) => streams.open(tx, { userId, isBack, window: query.window ?? null, page: query.page ?? null, sessionId: ctx.principal.kind === 'user' ? ctx.principal.sessionId : null }), { userId, name: 'company_map.events.open' }) }
      },
    },
    'companyMap.settings': { authz: APPROVE, rateLimit: DECISIONS, audit: OWN_ROWS, handle: (ctx, { body }) => setMap(env, orgScope(ctx).tx, deciderOf(ctx), body) },
    'companyMap.create': { authz: WRITE, rateLimit: DECISIONS, audit: OWN_ROWS, handle: (ctx, { body }) => createEntry(env, orgScope(ctx).tx, deciderOf(ctx), body) },
    'companyMap.change': { authz: WRITE, rateLimit: DECISIONS, audit: OWN_ROWS, handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, deciderOf(ctx), keyOf(params), { decision: 'change', ...body }) },
    'companyMap.decide': { authz: READ, rateLimit: DECISIONS, audit: OWN_ROWS, handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, deciderOf(ctx), keyOf(params), body) },
    'companyMap.decideMany': { authz: READ, rateLimit: DECISIONS, audit: OWN_ROWS, handle: (ctx, { body }) => decideMany(env, orgScope(ctx).tx, deciderOf(ctx), body) },
    'companyMap.tryEntry': { authz: WRITE, rateLimit: TRIES, audit: OWN_ROWS, handle: (ctx, { params, body }) => tryEntry(env, orgScope(ctx).tx, deciderOf(ctx), keyOf(params), body.revision) },
    'companyMap.try': { authz: WRITE, rateLimit: TRIES, audit: NO_ROW, handle: (ctx, { body }) => tryContent(env, orgScope(ctx).tx, viewerOf(ctx), body) },
    'companyMap.drafts': {
      authz: WRITE,
      rateLimit: DRAFTS,
      audit: OWN_ROWS,
      handle(ctx, { body: { from, entries, owner, valid, only } }) {
        const viewer = viewerOf(ctx)
        // whoever sends words could have written them, whatever sent them: a person does not approve what came in with their own token, and not with one that they made for a service
        return putDrafts(env, orgScope(ctx).tx, doerOf(ctx), viewer, { from, finds: entries, standing: { ...(owner !== undefined && { owner }), ...(valid !== undefined && { valid }) }, ...(only && { only }), writer: memberIdOf(ctx.principal) })
      },
    },
    'companyMap.compare': { authz: WRITE, rateLimit: DRAFTS, audit: NO_ROW, handle: (ctx, { body }) => compareWith(env, orgScope(ctx).tx, viewerOf(ctx), { from: body.from, finds: body.entries }) },
  }
}
