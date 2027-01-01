/**
 * The routes of a talk with the agent (EVR-4, `packages/platform-client/src/schemas/talk.ts`). Who may only read (`workspace.create` is refused) spends no money of
 * the organisation and starts nothing, so they have no talk. Nothing that is said is logged or audited; what somebody agreed to is, by the part that does it.
 */
import type { TALK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { AiSettingsService } from '../../modules/ai-settings/service.ts'
import { callerOf } from '../../modules/chat-moves/handlers.ts'
import { mayGoOn } from '../code-questions/may-go-on.ts'
import { doDeed } from './deeds.ts'
import { beginTalk, goOnTalking } from './minutes.ts'
import { getTalk, talkChoiceOf } from './place.ts'
import { speakSentence } from './speech.ts'
import { mayTalk, talkTurn } from './turn.ts'

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Four a minute from a talk that goes on, and those of a page that comes back again and again. */
const BEATS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const TURNS: RateLimitRule = { key: 'user', limit: 40, windowSeconds: 60 }
const SENTENCES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const talking = { action: 'workspace.create', orgFrom: 'params.orgId' } as const
const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
const streams = (ctx: RequestContext) => {
  noStore(ctx)
  ctx.responseHeaders.set('X-Accel-Buffering', 'no')
}

export interface TalkHandlerOptions {
  /** Asks the speech services (tests pass their own). */
  fetch?: typeof fetch
}

export function talkHandlers(deps: AppDeps, options: TalkHandlerOptions = {}): { [K in keyof typeof TALK_ROUTES]: HandlerDef<(typeof TALK_ROUTES)[K]> } {
  const settings = new AiSettingsService({ keys: deps.keys, audit: deps.auditSink, now: deps.now, env: deps.config.env })
  return {
    'talk.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null,
      handle(ctx) {
        noStore(ctx)
        const { tx, standing } = orgScope(ctx)
        return getTalk(tx, { userId: callerOf(ctx).userId, mayTalk: mayTalk(standing), mayChange: memberAllows(standing, 'org.update') }, deps.now())
      },
    },
    'talk.put': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: { none: 'the AI settings service writes ai_talk.updated in the transaction of the change' },
      handle(ctx, { body }) {
        noStore(ctx)
        return settings.putTalk(orgScope(ctx).tx, { userId: callerOf(ctx).userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }, body)
      },
    },
    'talk.begin': {
      authz: talking, rateLimit: WRITES, audit: { none: 'How long somebody talks is counted for the minutes of their day, and nothing else of it is written down.' },
      async handle(ctx, { body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        return beginTalk(tx, callerOf(ctx).userId, body.id, (await talkChoiceOf(tx)).minutesPerDay, deps.now())
      },
    },
    'talk.beat': {
      authz: talking, rateLimit: BEATS, audit: { none: 'How long somebody talks is counted for the minutes of their day, and nothing else of it is written down.' },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        return goOnTalking(tx, callerOf(ctx).userId, params.talkId, (await talkChoiceOf(tx)).minutesPerDay, deps.now(), body.isOver)
      },
    },
    'talk.turn': {
      authz: { ...talking, transaction: 'authz-only' }, rateLimit: TURNS, audit: { none: 'What somebody says is never audited. What it costs is counted in the use of AI.' },
      handle(ctx, { params, body }) {
        streams(ctx)
        const { userId } = callerOf(ctx)
        return talkTurn(deps, {
          ...params, userId, standing: ctx.org!.standing, signal: ctx.signal, mayGoOn: () => mayGoOn(deps, ctx.principal, params.orgId, 'workspace.create'),
        }, body)
      },
    },
    'talk.speech': {
      authz: { ...talking, transaction: 'authz-only' }, rateLimit: SENTENCES, audit: { none: 'What is read aloud is never audited. What it costs is counted in the use of AI.' },
      handle(ctx, { params, body }) {
        streams(ctx)
        return speakSentence(deps, { ...params, userId: callerOf(ctx).userId }, body, ctx.signal, options.fetch)
      },
    },
    'talk.do': {
      authz: { ...talking, transaction: 'authz-only' }, rateLimit: WRITES,
      audit: { none: 'the parts that do it write workspace.work_answered, workspace.work_told and cowork_thread.requested' },
      handle(ctx, { params, body }) {
        noStore(ctx)
        return doDeed(deps, params.orgId, callerOf(ctx), body)
      },
    },
  }
}
