/**
 * The routes of the versions of the company map, and of who uses an entry (CMP-7, `COMPANY_MAP_VERSION_ROUTES`; docs/cloud/company-map-versions.md). Every member reads them, each of them
 * about what they may see. To go back is an approval: for a person in front of the page who has the right to approve, and never for a token.
 */
import type { COMPANY_MAP_VERSION_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { deciderOf } from '../routes.ts'
import type { MapEnv } from '../service.ts'
import { viewerOf } from '../viewer.ts'
import { goBack } from './back.ts'
import { mapUses } from './uses.ts'
import { keyIn, mapChanges, mapEntryThen, mapVersions } from './versions.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one can change the whole map. */
const BACK: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const READ = { action: 'company_map.read', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'company_map.approve', orgFrom: 'params.orgId' } as const

export function companyMapVersionHandlers(deps: AppDeps): Handlers<typeof COMPANY_MAP_VERSION_ROUTES> {
  const env: MapEnv = { audit: deps.auditSink, now: deps.now }
  return {
    'companyMapVersions.list': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { query: { entry, ...query } }) => mapVersions(orgScope(ctx).tx, viewerOf(ctx), { ...query, entry: keyIn(entry) }) },
    'companyMapVersions.changes': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { query: { entry, ...query } }) => mapChanges(orgScope(ctx).tx, viewerOf(ctx), { ...query, entry: keyIn(entry) }) },
    'companyMapVersions.entry': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { query: { entry, at } }) => mapEntryThen(env, orgScope(ctx).tx, viewerOf(ctx), keyIn(entry)!, at) },
    'companyMapVersions.back': {
      authz: APPROVE, rateLimit: BACK, audit: { none: 'writes its own company_map.went_back row in the transaction of the decision (none when everything was as it was then)' },
      handle: (ctx, { body }) => goBack(env, orgScope(ctx).tx, deciderOf(ctx), body),
    },
    'companyMapVersions.uses': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { query }) => mapUses(deps.db, orgScope(ctx).tx, viewerOf(ctx), query.entries) },
  }
}
