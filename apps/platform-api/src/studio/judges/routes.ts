/**
 * The routes of the library of judges (QUA-1, `STUDIO_JUDGE_ROUTES`; docs/agents/judges.md), behind the switch `studio.gaps.qua`. Every member
 * reads them. Whoever may change packages writes judges, marks answers, measures, and takes judges into projects. Whoever writes the rules of the organisation says how bad a finding is.
 *
 * A judge that is a program (EVA-5) needs the switch `studio.gaps.sbx` too, because it runs in the sealed box. Whoever may change packages proposes one and tries it, and whoever may approve
 * rules reads its program and decides.
 */
import type { STUDIO_JUDGE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { studioEnv } from '../env.ts'
import type { RequestContext } from '../../http/context.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import type { TellEnv } from '../second-person.ts'
import { addAnswers, deleteAnswer, getAnswer, listAnswers, markAnswer, type JudgeEnv } from './answers.ts'
import { type Caller, createJudge, deleteJudge, getJudge, getVersion, listJudges, writeJudge } from './library.ts'
import { startMeasuring, stopMeasuring } from './measure.ts'
import { judgesPrograms } from './on.ts'
import { decideJudge, proposeJudge } from './programs.ts'
import { type JudgeActor, judgesOfProject, setSeverities, takeJudges, useJudge } from './project.ts'
import { writeSeverity } from './severity.ts'
import { runsToTry, startTry, stopTry, viewOf } from './tries.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Somebody who marks answers with the keyboard does one after the other. */
const MARKS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each one asks a model up to some thousand times. */
const MEASURES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** Whoever writes the rules of the organisation. */
const RULES = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
/** Whoever may approve rules. */
const APPROVE = { action: 'studio.entry.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioJudgeHandlers(deps: AppDeps): Handlers<typeof STUDIO_JUDGE_ROUTES> {
  const env: JudgeEnv & TellEnv = {
    ...studioEnv(deps),
    notifier: deps.notifier,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  const caller = (ctx: RequestContext): Caller => ({ ...actorOf(ctx), approves: memberAllows(ctx.org!.standing, 'studio.entry.approve'), writes: memberAllows(ctx.org!.standing, 'studio.package.edit') })
  const who = (ctx: RequestContext): JudgeActor => ({ ...caller(ctx), ...standingIn(ctx) })
  /** The organisation transaction, when a judge can be a program here. */
  const programs = (ctx: RequestContext) => {
    const { tx, orgId } = orgScope(ctx)
    if (!judgesPrograms(deps.flags, { orgId, userId: actorOf(ctx).userId })) throw new ApiError('feature_disabled', 'A judge that is a program needs the sealed box, and that is not open yet.', { details: { flag: 'studio.gaps.sbx' } })
    return tx
  }
  return {
    'studio.judges.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listJudges(orgScope(ctx).tx) },
    'studio.judges.create': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => createJudge(env, orgScope(ctx).tx, caller(ctx), body) },
    'studio.judges.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getJudge(orgScope(ctx).tx, caller(ctx), params.judgeId) },
    'studio.judges.write': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => writeJudge(env, orgScope(ctx).tx, caller(ctx), params.judgeId, body) },
    'studio.judges.version': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getVersion(orgScope(ctx).tx, params.judgeId, params.version) },
    'studio.judges.delete': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteJudge(env, orgScope(ctx).tx, caller(ctx), params.judgeId)
        return undefined
      },
    },
    'studio.judges.answers': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => listAnswers(env, orgScope(ctx).tx, params.judgeId) },
    'studio.judges.addAnswers': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => addAnswers(env, orgScope(ctx).tx, actorOf(ctx), params.judgeId, body) },
    'studio.judges.answer': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => getAnswer(env, orgScope(ctx).tx, params.judgeId, params.answerId) },
    'studio.judges.mark': { authz: EDIT, rateLimit: MARKS, audit: OWN_ROWS, handle: (ctx, { params, body }) => markAnswer(env, orgScope(ctx).tx, actorOf(ctx), params.judgeId, params.answerId, body) },
    'studio.judges.deleteAnswer': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteAnswer(env, orgScope(ctx).tx, actorOf(ctx), params.judgeId, params.answerId)
        return undefined
      },
    },
    'studio.judges.ofProject': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => judgesOfProject(orgScope(ctx).tx, who(ctx), params.projectId) },
    'studio.judges.use': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => useJudge(env, orgScope(ctx).tx, who(ctx), params.projectId, body) },
    'studio.judges.takeAll': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeJudges(env, orgScope(ctx).tx, who(ctx), params.projectId, body) },
    'studio.judges.setSeverity': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => setSeverities(env, orgScope(ctx).tx, who(ctx), params.projectId, body) },
    'studio.judges.severity': { authz: RULES, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => writeSeverity(env, orgScope(ctx).tx, caller(ctx), params.judgeId, body) },
    'studio.judges.measure': { authz: EDIT, rateLimit: MEASURES, audit: OWN_ROWS, handle: (ctx, { params, body }) => startMeasuring(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.judgeId, body) },
    'studio.judges.stop': { authz: EDIT, rateLimit: MEASURES, audit: OWN_ROWS, handle: (ctx, { params }) => stopMeasuring(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.judgeId, params.id) },
    'studio.judges.propose': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => proposeJudge(env, programs(ctx), who(ctx), params.projectId, body) },
    'studio.judges.decide': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => decideJudge(env, programs(ctx), caller(ctx), params.judgeId, params.version, body) },
    'studio.judges.runs': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => runsToTry(programs(ctx), params.projectId) },
    'studio.judges.try': { authz: EDIT, rateLimit: MEASURES, audit: OWN_ROWS, handle: (ctx, { params, body }) => startTry(env, programs(ctx), actorOf(ctx), params.projectId, body) },
    'studio.judges.tried': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewOf(env, programs(ctx), params.projectId, params.id) },
    'studio.judges.stopTry': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => stopTry(env, programs(ctx), actorOf(ctx), params.projectId, params.id) },
  }
}
