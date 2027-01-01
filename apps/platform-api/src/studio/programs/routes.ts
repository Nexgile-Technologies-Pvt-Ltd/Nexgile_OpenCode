/**
 * What a build server does in one step each (OPN-1, `STUDIO_PIPELINE_ROUTES`; docs/agents/build-server.md). A person's rights hold for their
 * token, and what the token may never do is no route here: nobody approves, signs or unlocks anything with it.
 */
import type { STUDIO_PIPELINE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../projects/routes.ts'
import { releaseEnvOf } from '../releases/routes.ts'
import { reportOfRun } from '../releases/service.ts'
import { isRunOver, progressOf, testRunOf } from './follow.ts'
import { checkSent, sendPackage } from './send.ts'
import { usedIn } from './used-in.ts'
import { waitFor } from './wait.ts'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** A package is checked in a process of its own, and that is the dearest thing that a program can ask for. */
const SENDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each of them may wait, so a program needs few. */
const WAITS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

export function studioPipelineHandlers(deps: AppDeps): Handlers<typeof STUDIO_PIPELINE_ROUTES> {
  const env = releaseEnvOf(deps)
  return {
    'studio.pipeline.send': {
      authz: EDIT, rateLimit: SENDS, audit: { none: 'studio.version.saved and studio.runtime.ordered are written in the transaction of the change' },
      handle: (ctx, { params, body, file }) => sendPackage(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body, file!),
    },
    'studio.pipeline.check': {
      authz: EDIT, rateLimit: SENDS, audit: { none: 'nothing is kept' },
      handle: (ctx, { params, file }) => checkSent(orgScope(ctx).tx, params.projectId, file!),
    },
    'studio.pipeline.tests': {
      authz: VIEW, rateLimit: WAITS, audit: null,
      async handle(ctx, { params: { orgId, projectId, testRunId }, query }) {
        const wait = { ctx, action: VIEW.action, orgId, projectId }
        const run = await waitFor(deps, { ...wait, seconds: query.wait, look: (tx) => testRunOf(env, tx, projectId, testRunId), isOver: isRunOver })
        if (run.state !== 'done') return { run, isOver: isRunOver(run), report: null }
        // a report has up to 10 MB: it waits for a place among the requests that read so much
        const report = await deps.packagePlaces.hold({ orgId, userId: actorOf(ctx).userId, signal: ctx.signal }, () => waitFor(deps, { ...wait, seconds: 0, look: (tx) => reportOfRun(env, tx, projectId, testRunId), isOver: () => true }))
        return { run, isOver: true, report }
      },
    },
    'studio.pipeline.release': {
      authz: VIEW, rateLimit: WAITS, audit: null,
      handle: (ctx, { params: { orgId, projectId, releaseId }, query: { wait, until } }) =>
        waitFor(deps, { ctx, action: VIEW.action, orgId, projectId, seconds: wait, look: (tx) => progressOf(env, tx, projectId, releaseId, until), isOver: ({ isOver }) => isOver }),
    },
    'studio.pipeline.places': {
      authz: { action: VIEW.action, orgFrom: VIEW.orgFrom }, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: async (ctx, { params }) => ({ places: await usedIn(env, orgScope(ctx).tx, params.projectId) }),
    },
  }
}
