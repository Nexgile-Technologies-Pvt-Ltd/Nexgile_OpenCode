/**
 * The runner routes of the internal listener (PLT-15 step 2; control.ts does the work).
 *
 * POST /internal/v1/runner/register    runner.register    bootstrap token   5 per 10 minutes per instance
 * GET  /internal/v1/runner/workspace   runner.workspace   session token     60 per hour per instance
 * POST /internal/v1/runner/refresh     runner.refresh     session token     10 per hour per instance
 * POST /internal/v1/runner/heartbeat   runner.heartbeat   session token     12 per minute per instance
 * POST /internal/v1/runner/git-credentials  runner.gitCredentials  session token  60 per hour per instance
 * GET  /internal/v1/runner/people           runner.people          session token  120 per minute per instance
 * POST /internal/v1/runner/people           runner.peopleOf        session token  120 per minute per instance
 * GET  /internal/v1/runner/protector-key    runner.protectorKey    session token  30 per hour per instance
 * GET  /internal/v1/runner/secrets          runner.secrets         session token  30 per hour per instance
 * POST /internal/v1/runner/events           runner.events          session token  120 per minute per instance
 * GET  /internal/v1/runner/ai-settings      runner.aiSettings      session token  120 per hour per instance (WEB-17, ai-settings/handlers.ts)
 * GET  /internal/v1/runner/library-skills    runner.librarySkills.list    session token  30 per hour per instance (SAG-03, skills-library/runner-routes.ts)
 * GET  /internal/v1/runner/library-skills/:name/versions/:version/bundle  runner.librarySkills.bundle  session token  200 per hour per instance (SAG-03)
 * POST /internal/v1/runner/specs-access     runner.specsAccess     session token  600 per hour per instance (CWK-1, cowork/routes.ts)
 * POST /internal/v1/runner/person-git[/push|/pull]  runner.personGit*  session token  600 (pull: 120) per hour per instance (PRQ-6, git/person/runner-routes.ts)
 * POST /internal/v1/runner/spend            runner.spend           session token  600 per minute per instance (CTL-1, usage/budget-handlers.ts)
 * POST /internal/v1/runner/tasks            runner.tasks           session token  1,200 per hour per instance (AUT-1, cowork/task-starts/runner.ts)
 * POST /internal/v1/runner/repository-wiki  runner.repositoryWiki  session token  1200 per hour per instance (WIS-3, wiki/runner-routes.ts)
 * POST /internal/v1/runner/data              runner.data            session token  1200 per hour per instance (WIS-4, data-connections/runner-routes.ts)
 * POST /internal/v1/runner/data/ask          runner.dataAsk         session token   600 per hour per instance (the same)
 * POST /internal/v1/runner/data/note         runner.dataNote        session token   120 per hour per instance (WIS-5, the same)
 * POST /internal/v1/runner/data/map          runner.dataMap         session token  1200 per hour per instance (ACR-3, company-map/across/runner-routes.ts)
 * POST /internal/v1/runner/data/map-words    runner.dataMapWords    session token  1200 per hour per instance (USE-1, company-map/across/runner-routes.ts)
 * POST /internal/v1/runner/data/ask-across   runner.dataAskAcross   session token   600 per hour per instance (ACR-3, the same)
 * POST /internal/v1/runner/tunnels           runner.tunnels         session token   60 per minute per instance (CLI-4, tunnels/handlers.ts)
 *
 * The binder authenticates with `deps.runnerControl.authenticator` (bind-routes.ts) and counts the limits per runner
 * instance (`key: 'runner'`). A route another issue adds under `/internal/v1/runner/` (WEB-14, WEB-16, WEB-17, SAG-03) uses
 * `runnerRoute` below, so it gets the same credential and workspace rule. Answers that carry a token, a key or a
 * secret are `no-store`; the delivery routes audit themselves (deliveries.ts), so the binder writes no row of its own.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { AuthzDecision, HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext, RunnerPrincipal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { REGISTER_ROUTE_ID, type RunnerRequestMeta } from './control.ts'

type Routes = typeof ROUTES

/** Only a runner, with the credential kind of the route (the bootstrap token on `register` only). */
export async function runnerRoute(ctx: RequestContext): Promise<AuthzDecision> {
  const p = ctx.principal
  if (p.kind !== 'runner') return 'deny'
  return p.credential === (ctx.route.id === REGISTER_ROUTE_ID ? 'bootstrap' : 'session') ? 'allow' : 'deny'
}

export function runnerPrincipal(ctx: RequestContext): RunnerPrincipal {
  if (ctx.principal.kind !== 'runner') throw new ApiError('unauthenticated')
  return ctx.principal
}

export function runnerMeta(ctx: RequestContext): RunnerRequestMeta {
  return { requestId: ctx.requestId, clientIp: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), log: ctx.log }
}

const OWN_AUDIT = 'the handler writes its audit row (runner.registered, runner.register_refused, runner.token_refreshed) in its own transaction'

export function runnerControlHandlers(deps: AppDeps): {
  'runner.register': HandlerDef<Routes['runner.register']>
  'runner.workspace': HandlerDef<Routes['runner.workspace']>
  'runner.refresh': HandlerDef<Routes['runner.refresh']>
  'runner.heartbeat': HandlerDef<Routes['runner.heartbeat']>
  'runner.gitCredentials': HandlerDef<Routes['runner.gitCredentials']>
  'runner.people': HandlerDef<Routes['runner.people']>
  'runner.peopleOf': HandlerDef<Routes['runner.peopleOf']>
  'runner.protectorKey': HandlerDef<Routes['runner.protectorKey']>
  'runner.secrets': HandlerDef<Routes['runner.secrets']>
  'runner.events': HandlerDef<Routes['runner.events']>
} {
  const control = () => deps.runnerControl
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  return {
    'runner.register': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 5, windowSeconds: 600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, input) {
        noStore(ctx)
        return control().register(runnerPrincipal(ctx), input.body, runnerMeta(ctx))
      },
    },
    'runner.workspace': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 60, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return control().workspace(runnerPrincipal(ctx))
      },
    },
    'runner.refresh': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        noStore(ctx)
        return control().refresh(runnerPrincipal(ctx), runnerMeta(ctx))
      },
    },
    'runner.heartbeat': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 12, windowSeconds: 60 },
      audit: { none: 'a heartbeat reports state and changes no setting: runner_heartbeats keeps the latest one per instance' },
      async handle(ctx, input) {
        return control().heartbeat(runnerPrincipal(ctx), input.body, runnerMeta(ctx))
      },
    },
    'runner.gitCredentials': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 60, windowSeconds: 3600 },
      audit: { none: 'PLT-05\'s token service writes git.token.issued (purpose runner) for each token handed out' },
      async handle(ctx, input) {
        noStore(ctx)
        return control().gitCredentials(runnerPrincipal(ctx), input.body, runnerMeta(ctx))
      },
    },
    'runner.people': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return control().people(runnerPrincipal(ctx))
      },
    },
    'runner.peopleOf': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 60 },
      audit: { none: 'It only reads: who of the people that it names does not work in the workspace any more' },
      async handle(ctx, input) {
        noStore(ctx)
        return control().people(runnerPrincipal(ctx), input.body.doneFor)
      },
    },
    'runner.protectorKey': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 30, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return control().protectorKey(runnerPrincipal(ctx), runnerMeta(ctx))
      },
    },
    'runner.secrets': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 30, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return control().secrets(runnerPrincipal(ctx), runnerMeta(ctx))
      },
    },
    'runner.events': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 120, windowSeconds: 60 },
      audit: { none: 'events are stored in runner_events; the audit sink records the security ones (repository.trusted and others) itself' },
      async handle(ctx, input) {
        return control().events(runnerPrincipal(ctx), input.body.events, runnerMeta(ctx))
      },
    },
  }
}
