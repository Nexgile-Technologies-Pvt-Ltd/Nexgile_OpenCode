/**
 * The routes of the tests that the Runtimes propose for a project (QUA-3, `STUDIO_CASE_TEST_ROUTES`; docs/agents/case-tests.md), behind the
 * switch `studio.gaps.qua`. Whoever sees the project reads them, and whoever may change it takes them over or declines them.
 */
import type { STUDIO_CASE_TEST_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { declineProposal, proposalOf, proposalsOf, takeProposal } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each of them reads the whole package. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioCaseTestHandlers(deps: AppDeps): Handlers<typeof STUDIO_CASE_TEST_ROUTES> {
  const env = studioEnv(deps)
  return {
    'studio.caseTests.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => proposalsOf(orgScope(ctx).tx, params.projectId) },
    'studio.caseTests.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => proposalOf(orgScope(ctx).tx, params.projectId, params.proposalId) },
    'studio.caseTests.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => takeProposal(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.proposalId) },
    'studio.caseTests.decline': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => declineProposal(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.proposalId) },
  }
}
