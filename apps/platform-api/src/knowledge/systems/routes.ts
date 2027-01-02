/**
 * The other systems of a project (`SPECS_SYSTEMS_ROUTES`, docs/specs/other-systems.md): which of the organisation's systems with an
 * MCP server the project's agent may ask. Who sees the project sees those that are on; switching one on or off needs
 * `knowledge.connect` (Owners and Admins of the organisation), as everybody who asks the agent there gets what the
 * connection's account sees.
 *
 * A person's own sign-in at such a system (people.ts): for a project whose agent may ask it, or for who connects systems. The way
 * back (`specs.systems.callback`) is a navigation from another site: it answers 303 to `/oauth/done`, whatever came of it, and the
 * code and the state reach no log line, metric, audit row or answer.
 */
import { OAUTH_DONE_PATH, type SPECS_SYSTEMS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject, isReadOnly, mayChooseFromConnections, refuseReadOnly, specsCheckOf } from '../../specs/authz.ts'
import { actorOf, projectResource, READS, traceProject, WRITES } from '../../specs/http.ts'
import { endOwnSignIn, finishSignIn, startSignIn } from './people.ts'
import { CONNECTED_SYSTEMS_FLAG, connectedSystems, setConnectedSystem, systemsOn } from './service.ts'
import { systemsOf } from './store.ts'

const SIGN_INS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Ways back without a session, too: enough for a shared office, not for guessing. */
const BACK_PER_ADDRESS: RateLimitRule = { key: 'ip', limit: 60, windowSeconds: 60 }
const OWN_ROWS = 'knowledge/systems/people.ts writes specs.systems.signed_in and signed_out in the transaction of the change'

export function specsSystemsHandlers(deps: AppDeps): Handlers<typeof SPECS_SYSTEMS_ROUTES> {
  const check = specsCheckOf(deps)
  const isOn = (orgId: string) => systemsOn((key, scope) => deps.flags.isEnabled(key, scope), orgId)
  // RPL-9: in a project that can only be read nobody chooses any more
  const view = async (ctx: RequestContext, tx: OrgTx, orgId: string, projectId: string) => connectedSystems(tx, projectId, { userId: actorOf(ctx).userId, mayChoose: mayChooseFromConnections(orgScope(ctx).standing) && !(await isReadOnly(tx, projectId)) }, isOn(orgId), deps.now())

  return {
    'specs.systems.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return view(ctx, orgScope(ctx).tx, params.orgId, params.projectId)
      },
    },

    'specs.systems.set': {
      authz: { action: 'knowledge.connect', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'knowledge/systems/service.ts writes its own audit row (specs.systems.changed) in the transaction of the change' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        const { userId, meta } = actorOf(ctx)
        // 404 for a project that is archived, or that the person does not see
        await check(tx, actorOf(ctx), 'project.view', { projectId: params.projectId })
        if (body.on) await refuseReadOnly(tx, params.projectId)
        if (body.on && !isOn(params.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: CONNECTED_SYSTEMS_FLAG } })
        await setConnectedSystem(tx, deps.auditSink, { orgId: params.orgId, userId, meta }, params.projectId, params.connectionId, body.on)
        return view(ctx, tx, params.orgId, params.projectId)
      },
    },

    'specs.systems.signIn': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: SIGN_INS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const { tx, standing } = orgScope(ctx)
        const actor = actorOf(ctx)
        const mayHere = async (projectId: string) => {
          await check(tx, actor, 'project.view', { projectId })
          const project = await findLiveProject(tx, projectId)
          const { areas, guest } = await allowedSpecsActions(tx, actor, project!)
          // the agent asks no system for a guest, nor for somebody with a part of the project
          return !areas && !guest && (await systemsOf(tx, projectId)).has(params.connectionId)
        }
        if (!(body.projectId === null ? mayChooseFromConnections(standing) : await mayHere(body.projectId))) throw new ApiError('not_found')
        return { url: await startSignIn(tx, deps.knowledgeConnections, { orgId: params.orgId, ...actor }, params.connectionId) }
      },
    },

    'specs.systems.signOut': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: SIGN_INS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await endOwnSignIn(deps.knowledgeConnections, { orgId: params.orgId, ...actorOf(ctx) }, params.connectionId)
        return undefined
      },
    },

    'specs.systems.callback': {
      // who began, and that they are still in the organisation, is people.ts's to check
      authz: async () => 'allow',
      signedOut: { handler: 'a system sends the person back here; without a session they still get /oauth/done?result=signed_out, not a 401' },
      rateLimit: [SIGN_INS, BACK_PER_ADDRESS],
      audit: { none: OWN_ROWS },
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        const { result, system, log } = await finishSignIn(deps.knowledgeConnections, ctx.principal.kind === 'user' ? actorOf(ctx) : null, query)
        ctx.log[result === 'wrong_account' ? 'warn' : 'info']('Sign-in at a connected system', { event: 'specs.system_sign_in', result, ...log })
        return { location: `${OAUTH_DONE_PATH}?${new URLSearchParams({ kind: 'system', result, ...(system ? { system } : {}) })}` }
      },
    },
  }
}
