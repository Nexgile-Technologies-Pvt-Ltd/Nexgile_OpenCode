/**
 * WEB-16 step 3: the runner's `oauth:start`, in place of core's (RUN-10's overrides).
 *
 * - A `callbackUrl` other than the hosted callback (`NEXGILE_SOURCE_OAUTH_CALLBACK_URL`, exactly), or a
 *   `callbackPort` (the desktop's loopback server, which on a runner would be the runner's own), is refused with
 *   "Unsupported callback URL" (`HANDLER_ERROR`) before core prepares anything, so a client can never have a
 *   provider send a code elsewhere.
 * - Then core's starter runs. A joined answer (the live sign-in of that source) records nothing new.
 * - A new flow is recorded with platform-api (`POST /internal/v1/runner/source-sign-ins`: the SHA-256 of its state,
 *   never the state, the flow, the source, the person's `sub` and when it expires) before the tab gets the answer;
 *   when that fails the flow is ended and the tab gets "Could not start the sign-in. Try again.".
 * - The runner keeps `flowId → sub` (`SignInStarters`) so `oauth:completeHosted` completes a flow only for the
 *   person who started it.
 *
 * Every step writes `source.signin` (step `start`, the source, the flow id and the result; never the state or a URL).
 */
import { createHash } from 'node:crypto'
import type { IOAuthFlowStore } from '@nexgile/server-core/handlers'
import type { RequestContext } from '@nexgile/server-core/transport'
import { SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS, SourceSignInRecordRequest } from '@nexgile/platform-client/internal'
import { CodedError } from '@nexgile/shared/protocol'
import type { ChannelOverride } from '../channel-guard.ts'
import { logEvent } from '../log.ts'

export const UNSUPPORTED_CALLBACK = 'Unsupported callback URL'
export const COULD_NOT_START = 'Could not start the sign-in. Try again.'

/** Sign-ins the runner remembers at once; the oldest is forgotten past it (a flow lives 5 minutes). */
export const MAX_REMEMBERED_SIGN_INS = 1000

/** base64url (no padding) of the SHA-256 of a state: what platform-api keeps and compares. */
export function stateHash(state: string): string {
  return createHash('sha256').update(state).digest('base64url')
}

/** Who started each live sign-in (`flowId → sub`), until it expires or ends. */
export class SignInStarters {
  private readonly starters = new Map<string, { sub: string; expiresAt: number }>()
  constructor(private readonly now: () => number = Date.now, private readonly max = MAX_REMEMBERED_SIGN_INS) {}

  remember(flowId: string, sub: string, expiresAt: number): void {
    this.prune()
    this.starters.delete(flowId)
    this.starters.set(flowId, { sub, expiresAt })
    while (this.starters.size > this.max) this.starters.delete(this.starters.keys().next().value!)
  }

  /** The `sub` that started the flow, or undefined when the runner does not know it (or it expired). */
  starterOf(flowId: string): string | undefined {
    const entry = this.starters.get(flowId)
    if (!entry) return undefined
    if (entry.expiresAt <= this.now()) {
      this.starters.delete(flowId)
      return undefined
    }
    return entry.sub
  }

  forget(flowId: string): void {
    this.starters.delete(flowId)
  }

  get size(): number {
    return this.starters.size
  }

  private prune(): void {
    const now = this.now()
    for (const [flowId, entry] of this.starters) if (entry.expiresAt <= now) this.starters.delete(flowId)
  }
}

export interface OAuthStartGuardOptions {
  /** The hosted callback (`hostedCallbackUrl()`), or null when the runner has none: every start is refused then. */
  callbackUrl: () => string | null
  /** Records the sign-in with platform-api; null without a platform (every start is refused then). */
  record: ((body: SourceSignInRecordRequest) => Promise<void>) | null
  flowStore: Pick<IOAuthFlowStore, 'remove'>
  starters: SignInStarters
  now?: () => number
}

type StartAnswer = { joined: true; flowId: string; expiresInMs: number } | { authUrl: string; state: string; flowId: string; expiresInMs: number }

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {})
const slugForLog = (value: unknown) => (typeof value === 'string' ? value.slice(0, 100) : null)

function refuseCallback(ctx: RequestContext, sourceSlug: unknown, reason: string): never {
  logEvent('source.signin', { step: 'start', sourceSlug: slugForLog(sourceSlug), result: 'refused', reason, sub: ctx.principal?.sub ?? null }, 'warn')
  throw new CodedError('HANDLER_ERROR', UNSUPPORTED_CALLBACK)
}

export function oauthStartOverride(options: OAuthStartGuardOptions): ChannelOverride {
  const now = options.now ?? Date.now
  return core => async (ctx, rawArgs: unknown, ...rest: unknown[]) => {
    const args = record(rawArgs)
    const hosted = options.callbackUrl()
    if (args.callbackPort !== undefined && args.callbackPort !== null) refuseCallback(ctx, args.sourceSlug, 'callback_port')
    if (!hosted || !options.record) refuseCallback(ctx, args.sourceSlug, 'no_hosted_callback')
    if (args.callbackUrl !== hosted) refuseCallback(ctx, args.sourceSlug, 'callback_url')

    const answer = await core(ctx, rawArgs, ...rest) as StartAnswer
    if ('joined' in answer && answer.joined) {
      logEvent('source.signin', { step: 'start', sourceSlug: slugForLog(args.sourceSlug), flowId: answer.flowId, result: 'joined', sub: ctx.principal?.sub ?? null })
      return answer
    }
    const started = answer as Extract<StartAnswer, { state: string }>
    const at = now()
    const expiresAt = at + Math.min(Math.max(0, started.expiresInMs), SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS * 1000)
    const body = SourceSignInRecordRequest.safeParse({
      stateHash: stateHash(started.state),
      flowId: started.flowId,
      sourceSlug: args.sourceSlug,
      userId: ctx.principal?.sub,
      expiresAt: new Date(expiresAt).toISOString(),
    })
    let failure: string | null = body.success ? null : 'invalid_record'
    if (body.success) {
      try {
        await options.record(body.data)
      } catch (error) {
        failure = 'record_failed'
        const status = (error as { status?: unknown }).status
        logEvent('source.signin', { step: 'start', sourceSlug: slugForLog(args.sourceSlug), flowId: started.flowId, result: 'record_failed', status: typeof status === 'number' ? status : null, sub: ctx.principal?.sub ?? null }, 'warn')
      }
    }
    if (failure) {
      // The flow ends here: no provider page was opened, and a card that joined it meanwhile learns it failed
      options.flowStore.remove(started.state, { success: false, error: COULD_NOT_START })
      if (failure === 'invalid_record') logEvent('source.signin', { step: 'start', sourceSlug: slugForLog(args.sourceSlug), flowId: started.flowId, result: 'record_failed', reason: 'invalid_record', sub: ctx.principal?.sub ?? null }, 'warn')
      throw new CodedError('HANDLER_ERROR', COULD_NOT_START)
    }
    options.starters.remember(started.flowId, ctx.principal!.sub, expiresAt)
    logEvent('source.signin', { step: 'start', sourceSlug: slugForLog(args.sourceSlug), flowId: started.flowId, result: 'recorded', sub: ctx.principal?.sub ?? null })
    return answer
  }
}
