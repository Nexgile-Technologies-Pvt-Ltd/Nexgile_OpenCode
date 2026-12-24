/**
 * WEB-16 step 3: `oauth:completeHosted`, the hosted callback's code handed to the runner that started the sign-in.
 *
 * Only platform-api's `source-oauth` service calls it (`callers: 'platform'` in RUN-10's table; the guard refuses
 * every other caller), acting for the person whose session reached the callback (`actingFor`, the token's `act`).
 * The handler checks, in order:
 *
 * 1. the flow of that state is live (`expired` when not: expired, ended, or the runner restarted since);
 * 2. it is the flow named (`flowId`) and of the runner's one engine workspace (`state_mismatch`);
 * 3. the person it acts for started it (`wrong_account`; the flow stays live for its starter);
 * 4. the provider answered an `error` (`denied`: the flow ends with that outcome);
 * 5. otherwise core's `completeOAuthFlow` exchanges the code without a `clientId` (the HTTP path, which the state
 *    already protects), stores the token for the workspace, answers every card waiting on the source and pushes
 *    `sources:changed`. A refused exchange is `token_exchange_failed`, with the provider's OAuth error code when it is
 *    a standard one (never its body).
 *
 * Every answer writes `source.signin` (step `complete`, the source, the flow id, the result and its reason).
 */
import type { IOAuthFlowStore } from '@nexgile/server-core/handlers'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { CompleteHostedArgs, oauthErrorCodeIn, type CompleteHostedResult, type SourceOAuthFailure } from '@nexgile/platform-client/internal'
import { CodedError } from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import type { SignInStarters } from './oauth-start-guard.ts'

/** The platform service that may call `oauth:completeHosted` (PLT-15's `PLATFORM_SERVICES`). */
export const SOURCE_OAUTH_SERVICE_SUB = 'platform:source-oauth'

export interface CompleteHostedOptions {
  flowStore: Pick<IOAuthFlowStore, 'getByState' | 'remove'>
  starters: SignInStarters
  /** The runner's one engine workspace id, or null before it exists. */
  engineWorkspaceId: () => string | null
  /** Core's `completeOAuthFlow` with the runner's credential manager, sessions and push. */
  complete: (request: { code: string; state: string; workspaceId: string }) => Promise<{ success: boolean; error?: string }>
}

/** `web.sourceOAuth.done.denied` (packages/shared/src/i18n/locales/en.json), the words of `/oauth/done`. */
const DECLINED = "The sign-in was declined on the provider's page. Sign in again and approve to connect the source."

/**
 * What the screen that waits says. Declining is the person's own answer, so it has the words of `/oauth/done`: the tab
 * hears of it from that page or from here, whichever is first. Another refusal keeps the provider's code.
 */
export function deniedMessage(providerError: string | undefined): string {
  return !providerError || providerError === 'access_denied' ? DECLINED : `The sign-in was refused (${providerError}).`
}

export function completeHostedHandler(options: CompleteHostedOptions): HandlerFn {
  return async (ctx: RequestContext, rawArgs: unknown): Promise<CompleteHostedResult> => {
    const principal = ctx.principal
    if (principal?.kind !== 'platform' || principal.sub !== SOURCE_OAUTH_SERVICE_SUB || !principal.actingFor?.sub) {
      throw new CodedError('NOT_OFFERED_IN_CLOUD', 'oauth:completeHosted is only for the source-oauth service acting for a person')
    }
    const parsed = CompleteHostedArgs.safeParse(rawArgs)
    if (!parsed.success || (parsed.data.code === undefined) === (parsed.data.error === undefined)) {
      throw new CodedError('HANDLER_ERROR', 'oauth:completeHosted takes { flowId, state } and either a code or an error')
    }
    const { flowId, state, code, error } = parsed.data
    const actingFor = principal.actingFor.sub

    const answer = (result: CompleteHostedResult, reason?: string): CompleteHostedResult => {
      logEvent('source.signin', {
        step: 'complete',
        sourceSlug: result.sourceSlug ?? null,
        flowId,
        result: result.ok ? 'ok' : result.reason,
        ...(result.ok ? {} : { providerError: result.providerError ?? null }),
        ...(reason ? { reason } : {}),
        actingFor,
      }, result.ok ? 'info' : 'warn')
      return result
    }
    const failed = (reason: SourceOAuthFailure, extra: { sourceSlug?: string; providerError?: string } = {}, why?: string): CompleteHostedResult =>
      answer({ ok: false, reason, ...(extra.sourceSlug ? { sourceSlug: extra.sourceSlug } : {}), ...(extra.providerError ? { providerError: extra.providerError } : {}) }, why)

    const flow = options.flowStore.getByState(state)
    if (!flow) {
      options.starters.forget(flowId)
      return failed('expired')
    }
    if (flow.flowId !== flowId) return failed('state_mismatch', {}, 'flow')
    const workspaceId = options.engineWorkspaceId()
    if (!workspaceId || flow.workspaceId !== workspaceId) return failed('state_mismatch', {}, 'workspace')
    const starter = options.starters.starterOf(flowId)
    if (!starter || starter !== actingFor) return failed('wrong_account', { sourceSlug: flow.sourceSlug }, starter ? 'another_person' : 'starter_unknown')

    if (error !== undefined) {
      const providerError = oauthErrorCodeIn(error)
      options.flowStore.remove(state, { success: false, error: deniedMessage(providerError) })
      options.starters.forget(flowId)
      return failed('denied', { sourceSlug: flow.sourceSlug, ...(providerError ? { providerError } : {}) })
    }

    let result: { success: boolean; error?: string }
    try {
      result = await options.complete({ code: code!, state, workspaceId })
    } catch (err) {
      options.starters.forget(flowId)
      const message = err instanceof Error ? err.message : String(err)
      // The flow ended between the checks and the exchange (another completion, a cancel, its expiry)
      if (message === 'Unknown or expired OAuth flow') return failed('expired')
      const providerError = oauthErrorCodeIn(message)
      return failed('token_exchange_failed', { sourceSlug: flow.sourceSlug, ...(providerError ? { providerError } : {}) }, 'exchange_threw')
    }
    options.starters.forget(flowId)
    if (!result.success) {
      const providerError = oauthErrorCodeIn(result.error)
      return failed('token_exchange_failed', { sourceSlug: flow.sourceSlug, ...(providerError ? { providerError } : {}) })
    }
    return answer({ ok: true, sourceSlug: flow.sourceSlug })
  }
}
