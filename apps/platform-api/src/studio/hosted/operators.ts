/**
 * What the operators of Nexgile do with the trials of all organisations (HST-1, `TRIAL_OPERATOR_ROUTES`): see them and what they cost, end one, and let one go on longer. The settings name them
 * by their addresses (`STUDIO_TRIALS_OPERATORS`), which the account has to have proved. For everybody else there is nothing at these addresses.
 *
 * They see the name of an organisation and numbers, never what is in a trial. Each change has its reason in the organisation's own record.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { createJobQueue, type Tx } from '@nexgile/db'
import { STUDIO_TRIAL_LIMITS as L, type StudioTrialProblem, type StudioTrialState, type TRIAL_OPERATOR_ROUTES, type TrialForOperators, type TrialsForOperators } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { TRIAL_STEP_JOB, TRIALS_FLAG } from './service.ts'
import type { TrialsConfig } from './settings.ts'
import { DAY } from './steps.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

interface Row {
  id: string
  orgId: string
  organization: string
  state: StudioTrialState
  since: Date
  createdAt: Date
  endsAt: Date
  endedAt: Date | null
  costUsd: string
  limitUsd: string
  problem: StudioTrialProblem | null
}

const rowsWith = (tx: Tx, hourUsd: number, at: Date) => tx.fragment`
  t.id, t.org_id as "orgId", g.name::text as organization, t.state, t.state_at as since, t.created_at as "createdAt", t.ends_at as "endsAt", t.ended_at as "endedAt", t.problem, trim_scale(t.limit_usd)::text as "limitUsd",
  trim_scale(round(t.spent_usd + coalesce((select sum(c.usd) from studio_trial_calls c where c.org_id = t.org_id and c.trial_id = t.id), 0)
    + ${hourUsd}::numeric * (t.awake_seconds + greatest(0, coalesce(extract(epoch from ${at}::timestamptz - t.awake_since), 0))) / 3600, 6))::text as "costUsd"
  from studio_trials t join organizations g on g.id = t.org_id`

const json = ({ orgId: _, since, createdAt, endsAt, endedAt, ...row }: Row): TrialForOperators => ({ ...row, since: since.toISOString(), createdAt: createdAt.toISOString(), endsAt: endsAt.toISOString(), endedAt: endedAt?.toISOString() ?? null })

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny')
const nothing = () => new ApiError('not_found')
const CURSOR = /^([01]) (\S{20,30}) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
const cursorOf = ({ endedAt, createdAt, id }: Row): string => Buffer.from(`${endedAt ? 1 : 0} ${createdAt.toISOString()} ${id}`).toString('base64url')

/** Whether the settings name them, in a transaction for this person. The address of their account has to be proved. */
export async function isTrialOperator(tx: Tx, { operators }: Pick<TrialsConfig, 'operators'>, userId: string): Promise<boolean> {
  if (operators.length === 0) return false
  const [me] = await tx.named('studio.trials.operator')<{ email: string }>`select lower(primary_email::text) as email from users where id = ${userId} and email_verified`
  return me !== undefined && operators.includes(me.email)
}

export function trialOperatorHandlers(deps: AppDeps): Handlers<typeof TRIAL_OPERATOR_ROUTES> {
  const audit: AuditSink = deps.auditSink
  /** The settings, when the person of the request is an operator. */
  const requireOperator = async (ctx: RequestContext): Promise<{ config: TrialsConfig; userId: string }> => {
    const { trials: config } = deps.config
    const { principal } = ctx
    if (!config || principal.kind !== 'user' || !(await deps.db.withUser(principal.userId, (tx) => isTrialOperator(tx, config, principal.userId), { name: 'studio.trials.operator' }))) throw nothing()
    return { config, userId: principal.userId }
  }

  const change = async (ctx: RequestContext, trialId: string, fn: (tx: Tx, row: Row, userId: string, at: Date) => Promise<void>): Promise<TrialForOperators> => {
    const { config, userId } = await requireOperator(ctx)
    const at = new Date(deps.now())
    return deps.db.system(
      'studio.trials',
      async (tx) => {
        await tx.named('studio.trials.operator_lock')`select 1 from studio_trials where id = ${trialId} for no key update`
        const read = () => tx.named('studio.trials.operator_one')<Row>`select ${rowsWith(tx, config.hourUsd, at)} where t.id = ${trialId}`
        const [row] = await read()
        if (!row) throw nothing()
        await fn(tx, row, userId, at)
        return json((await read())[0]!)
      },
      { name: 'studio.trials.operator_change' },
    )
  }
  const meta = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null })

  return {
    'me.trials.list': {
      authz: signedIn, rateLimit: LOOKS, audit: null,
      async handle(ctx, { query }): Promise<TrialsForOperators> {
        const { config } = await requireOperator(ctx)
        const at = new Date(deps.now())
        const [, isOver, since, last] = query.after ? (CURSOR.exec(Buffer.from(query.after, 'base64url').toString()) ?? []) : []
        if (query.after && !(last && isMoment(since))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'after', message: 'is not from this list' }] })
        const find = lookedForIn(query.find)
        return deps.db.system(
          'studio.trials',
          async (tx) => {
            const rows = await tx.named('studio.trials.operator_list')<Row>`
              select ${rowsWith(tx, config.hourUsd, at)} where g.name ~ ${find}
                and (${last ?? null}::uuid is null or (case when t.ended_at is null then 1 else 0 end, t.created_at, t.id) < (${isOver === '0' ? 1 : 0}, ${since ?? null}::timestamptz, ${last ?? null}::uuid))
              order by case when t.ended_at is null then 1 else 0 end desc, t.created_at desc, t.id desc limit ${L.list + 1}`
            const [open] = await tx.named('studio.trials.operator_count')<{ n: number }>`select count(*)::int as n from studio_trials where state <> 'ended'`
            const page = rows.slice(0, L.list)
            return { trials: page.map(json), next: rows.length > L.list ? cursorOf(page.at(-1)!) : null, open: open!.n, most: config.most, forEverybody: deps.flags.isEnabled(TRIALS_FLAG, {}) }
          },
          { name: 'studio.trials.operator_list' },
        )
      },
    },
    'me.trials.longer': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_trial_longer in the transaction of the change' },
      handle: (ctx, { params, body }) =>
        change(ctx, params.trialId, async (tx, row, userId, at) => {
          if (row.state === 'ending' || row.state === 'ended') throw new ApiError('conflict', 'This trial is over. The organisation can ask for a new one.')
          if (row.endsAt.toISOString() !== new Date(body.endsAt).toISOString()) throw new ApiError('conflict', 'Somebody has changed the last day in the meantime. Look at it again.')
          const endsAt = new Date(row.endsAt.getTime() + body.days * DAY)
          // the mail before the end comes again, for the new one
          await tx.named('studio.trials.longer')`update studio_trials set ends_at = ${endsAt}, told_at = null, next_at = ${at} where id = ${row.id}`
          await audit.record({ orgId: row.orgId, actor: { type: 'user', id: userId }, action: 'admin.studio_trial_longer', target: { type: 'studio_trial', id: row.id }, outcome: 'success', ...meta(ctx), details: { days: body.days, reason: body.reason } }, tx)
        }),
    },
    'me.trials.stop': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_trial_stopped in the transaction of the change (none when it was over)' },
      handle: (ctx, { params, body }) =>
        change(ctx, params.trialId, async (tx, row, userId, at) => {
          if (row.state === 'ending' || row.state === 'ended') return
          await tx.named('studio.trials.stop')`
            update studio_trials set state = 'ending', state_at = ${at}, next_at = ${at}, tries = 0, problem = null, ended_why = 'operator', ended_by = null where id = ${row.id}`
          await audit.record({ orgId: row.orgId, actor: { type: 'user', id: userId }, action: 'admin.studio_trial_stopped', target: { type: 'studio_trial', id: row.id }, outcome: 'success', ...meta(ctx), details: { reason: body.reason } }, tx)
          await createJobQueue(deps.db).enqueue({ kind: TRIAL_STEP_JOB, orgId: row.orgId, payload: { trial_id: row.id } }, tx)
        }),
    },
  }
}
