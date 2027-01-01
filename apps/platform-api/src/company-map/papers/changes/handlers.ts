/**
 * The routes of the documents that changed (`COMPANY_MAP_PAPER_CHANGE_ROUTES`, docs/cloud/company-map-drafts.md#when-a-document-changes). Everybody sees the changes that hit an entry which they may
 * see; who may approve says what they mean, signed in and never with a token.
 */
import type { COMPANY_MAP_PAPER_CHANGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { deciderOf } from '../../routes.ts'
import { viewerOf } from '../../viewer.ts'
import { type WatchEnv, watchEnv } from '../../watch/env.ts'
import { answerPaperChanges } from './answer.ts'
import { seenPapers } from './view.ts'

export function mapPaperChangeHandlers(deps: AppDeps, env: WatchEnv = watchEnv(deps)): Handlers<typeof COMPANY_MAP_PAPER_CHANGE_ROUTES> {
  return {
    'companyMap.paperChanges': {
      authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      async handle(ctx) {
        const { papers, total } = await seenPapers(orgScope(ctx).tx, viewerOf(ctx))
        return { items: papers.map(({ view }) => view), total }
      },
    },
    'companyMap.answerPaperChanges': {
      authz: { action: 'company_map.approve', orgFrom: 'params.orgId' }, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: { none: 'writes its own company_map.* rows in the transaction of the change' },
      handle: (ctx, { params, body }) => answerPaperChanges(env, orgScope(ctx).tx, deciderOf(ctx), params.paper, body),
    },
  }
}
