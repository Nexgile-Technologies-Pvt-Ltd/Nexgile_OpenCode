/**
 * OLD-6: the `specs.wordChanges.*` routes (`packages/platform-client/src/schemas/specs-word-changes.ts`). Everyone who reads the project's
 * documents reads the changes and looks at what one would do; who edits the documents makes them, writes them and takes them back. While the
 * kill switch `specs.word_changes` is off, a change can be read, stopped and taken back (the route gates of the registry), and no agent starts.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_WORD_CHANGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from '../http.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import type { TermsEnv } from '../terms.ts'
import { WORD_CHANGES_FLAG } from './events.ts'
import { changeJson, changeOf, changesOfProject, createChange, decideText, goBack, lookAt, makeAll, putIn, stopChange, textsPage, type WordChangesViewer } from './service.ts'
import type { ChangeRow } from './store.ts'

type R = typeof SPECS_WORD_CHANGE_ROUTES
/** Each reads all rules of the project. */
const LOOKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function wordChangesHandlers(deps: AppDeps): Handlers<R> {
  const read = { authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: READS, audit: null } as const
  const edit = { authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const terms: TermsEnv = { flagEnabled: (key, who) => deps.flags.isEnabled(key, who) }
  const now = () => new Date(deps.now())

  async function viewer(ctx: RequestContext, projectId: string): Promise<WordChangesViewer> {
    const { tx } = orgScope(ctx)
    const { userId } = actorOf(ctx)
    const project = await findLiveProject(tx, projectId)
    if (!project) throw new ApiError('not_found')
    const { allowed } = await allowedSpecsActions(tx, { userId }, project)
    return { userId, enabled: deps.flags.isEnabled(WORD_CHANGES_FLAG, { orgId: tx.orgId, userId }), mayChange: allowed.includes('document.edit') }
  }
  type Change = (tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor) => Promise<ChangeRow>
  const change = async (ctx: RequestContext, projectId: string, make: Change) => {
    const { tx } = orgScope(ctx)
    return changeJson(tx, await make(tx, specsContext(deps, ctx), actorOf(ctx)), await viewer(ctx, projectId))
  }
  const ready = (tx: OrgTx, projectId: string) => () => refuseWhenNotReady(tx, projectId, hostedModelGate(deps))

  return {
    'specs.wordChanges.list': { ...read, handle: async (ctx, { params }) => changesOfProject(orgScope(ctx).tx, params.projectId, await viewer(ctx, params.projectId), now()) },
    'specs.wordChanges.look': { ...read, rateLimit: LOOKS, audit: { none: 'counts only, stores nothing' }, handle: async (ctx, { params, body }) => lookAt(orgScope(ctx).tx, terms, params.projectId, body, await viewer(ctx, params.projectId), now()) },
    'specs.wordChanges.get': { ...read, handle: async (ctx, { params }) => changeJson(orgScope(ctx).tx, await changeOf(orgScope(ctx).tx, params.projectId, params.changeId, now()), await viewer(ctx, params.projectId)) },
    'specs.wordChanges.texts': { ...read, handle: async (ctx, { params, query }) => textsPage(orgScope(ctx).tx, await changeOf(orgScope(ctx).tx, params.projectId, params.changeId, now()), query) },
    'specs.wordChanges.create': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => createChange(tx, sctx, terms, actor, ready(tx, params.projectId), params.projectId, body)) },
    'specs.wordChanges.make': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => makeAll(tx, sctx, actor, ready(tx, params.projectId), params.projectId, params.changeId, body.budgetUsd)) },
    'specs.wordChanges.put': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => putIn(tx, sctx, actor, params.projectId, params.changeId, 'rule')) },
    'specs.wordChanges.follow': { ...edit, handle: (ctx, { params, body }) => change(ctx, params.projectId, (tx, sctx, actor) => putIn(tx, sctx, actor, params.projectId, params.changeId, body.kind)) },
    'specs.wordChanges.decide': { ...edit, handle: (ctx, { params, body }) => decideText(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, params.changeId, body) },
    'specs.wordChanges.stop': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => stopChange(tx, sctx, actor, params.projectId, params.changeId)) },
    'specs.wordChanges.back': { ...edit, handle: (ctx, { params }) => change(ctx, params.projectId, (tx, sctx, actor) => goBack(tx, sctx, actor, params.projectId, params.changeId)) },
  }
}
