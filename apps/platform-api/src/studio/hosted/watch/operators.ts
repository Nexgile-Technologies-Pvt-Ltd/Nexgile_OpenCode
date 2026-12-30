/**
 * What the people of Nexgile do with the hosted Runtimes of all organisations (RDY-8, `HOSTED_OPERATOR_ROUTES`). The settings name them by their addresses, which the account has to have proved:
 *
 * - The operators (`STUDIO_HOSTED_OPERATORS`) see which ones there are, with state, version and numbers. They write what a break was and what was done, and announce work.
 * - The support (`STUDIO_HOSTED_SUPPORT`) sees the doors that customers opened for them, and looks through one (`help.ts`).
 *
 * For everybody else there is nothing at these addresses. Nobody here sees what is in a Runtime without a door of its customer: docs/agents/hosted-runtime.md#what-we-see has the list of what we see.
 */
import { createJobQueue, type OrgTx, type Tx } from '@nexgile/db'
import {
  type AllHostedForOperators, type HOSTED_OPERATOR_ROUTES, type HostedForOperators, type OneHostedForOperators, STUDIO_HOSTED_WATCH as W, type StudioHostedProblem, type StudioHostedSize, type StudioHostedState,
} from '@nexgile/platform-client'
import type { Handlers, RateLimitRule } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { reachOf } from '../real/index.ts'
import { HOSTED_STEP_JOB } from '../real/service.ts'
import { type HostedConfig, regionOf } from '../real/settings.ts'
import { whoHears } from '../real/who.ts'
import { TRIALS_FLAG } from '../service.ts'
import { type DoorsEnv, doorsFor, lookInside } from './help.ts'
import { HOUR, monthOf, startOfMonth, uptimeOf, type WindowKind } from './rule.ts'
import { cursorOf, lastOf, listBreaks, nowOf, plannedOf, readCursor } from './service.ts'
import { hurryMessages } from './jobs.ts'
import { holdWatched, readWindows } from './store.ts'
import { putMessage, runtimeOf } from './tell.ts'
import { AHEAD_MS } from './windows.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Whoever looks inside waits for an answer of the Runtime, and each one is written down twice. */
const INSIDE: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny')
const nothing = () => new ApiError('not_found')

/** Whether the settings name them. The address of their account has to be proved. */
export async function isHostedPerson(db: AppDeps['db'], { watch }: Pick<HostedConfig, 'watch'>, as: 'operators' | 'support', userId: string): Promise<boolean> {
  if (watch[as].length === 0) return false
  const [me] = await db.withUser(userId, (tx) => tx.named('studio.hosted.person')<{ email: string }>`select lower(primary_email::text) as email from users where id = ${userId} and email_verified`, { name: 'studio.hosted.person' })
  return me !== undefined && watch[as].includes(me.email)
}

interface Row {
  id: string
  orgId: string
  organization: string
  region: string
  state: StudioHostedState
  since: Date
  createdAt: Date
  size: StudioHostedSize
  version: string | null
  problem: StudioHostedProblem | null
  readyAt: Date | null
  looks: Array<{ hour: string; results: string }>
  kind: WindowKind | null
  isBroken: boolean
  up: number
  down: number
  toWrite: number
}

const rowsWith = (tx: Tx, now: number) => tx.fragment`
  h.id, h.org_id as "orgId", g.name::text as organization, h.region, h.state, h.state_at as since, h.created_at as "createdAt", h.size, h.runtime_version as version, h.problem, h.ready_at as "readyAt",
  coalesce((select jsonb_agg(jsonb_build_object('hour', l.hour, 'results', l.results)) from studio_hosted_looks l where l.org_id = h.org_id and l.hosted_id = h.id and l.hour > ${new Date(now - 3 * HOUR)}), '[]') as looks,
  (select w.kind from studio_hosted_windows w where w.org_id = h.org_id and w.hosted_id = h.id and w.from_at <= ${new Date(now)} and (w.until_at is null or w.until_at > ${new Date(now)})
    order by array_position(array['stopped', 'planned', 'asked'], w.kind) limit 1) as kind,
  exists (select 1 from studio_hosted_breaks b where b.org_id = h.org_id and b.hosted_id = h.id and b.ended_at is null) as "isBroken",
  (select coalesce(sum(d.up), 0)::int from studio_hosted_days d where d.org_id = h.org_id and d.hosted_id = h.id and d.day >= ${new Date(startOfMonth(monthOf(now)))}::timestamptz::date) as up,
  (select coalesce(sum(d.down), 0)::int from studio_hosted_days d where d.org_id = h.org_id and d.hosted_id = h.id and d.day >= ${new Date(startOfMonth(monthOf(now)))}::timestamptz::date) as down,
  (select count(*)::int from studio_hosted_breaks b where b.org_id = h.org_id and b.hosted_id = h.id and b.written_at is null and b.minutes > 0) as "toWrite"
  from studio_hosted h join organizations g on g.id = h.org_id`

const json = (config: HostedConfig, { orgId: _, createdAt: __, looks, kind, isBroken, up, down, since, readyAt, organization, region, ...row }: Row, now: number): HostedForOperators => ({
  ...row, organization: organization.slice(0, 200), region: regionOf(config, region)?.name ?? region, since: since.toISOString(), readyAt: readyAt?.toISOString() ?? null, down, uptime: uptimeOf({ up, down }),
  now: nowOf(config, { readyAt, state: row.state }, kind, isBroken, lastOf(looks.map(({ hour, results }) => ({ hour: Date.parse(hour), results }))), now),
})

export function hostedOperatorHandlers(deps: AppDeps): Handlers<typeof HOSTED_OPERATOR_ROUTES> {
  const { db, auditSink: audit, notifier, now } = deps
  const queue = createJobQueue(db)
  const meta = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null })
  /** The settings, when they name the person of the request. */
  const requirePerson = async ({ principal }: RequestContext, as: 'operators' | 'support'): Promise<{ config: HostedConfig; userId: string }> => {
    const { hosted: config } = deps.config
    if (!config || principal.kind !== 'user' || !(await isHostedPerson(db, config, as, principal.userId))) throw nothing()
    return { config, userId: principal.userId }
  }
  const whoseIs = async (hostedId: string): Promise<string> => {
    const [row] = await db.system('studio.hosted', (tx) => tx.named('studio.hosted.operator_whose')<{ orgId: string }>`select org_id as "orgId" from studio_hosted where id = ${hostedId}`, { name: 'studio.hosted.operator_whose' })
    if (!row) throw nothing()
    return row.orgId
  }
  const one = async (config: HostedConfig, hostedId: string, after?: string): Promise<OneHostedForOperators> =>
    db.system(
      'studio.hosted',
      async (tx) => {
        const at = now()
        const [row] = await tx.named('studio.hosted.operator_one')<Row>`select ${rowsWith(tx, at)} where h.id = ${hostedId}`
        if (!row) throw nothing()
        const { breaks, next } = await listBreaks(tx, config, row.orgId, hostedId, { find: '', after })
        return { runtime: json(config, row, at), breaks, next, windows: plannedOf(await readWindows(tx, row.orgId, hostedId, at), at) }
      },
      { name: 'studio.hosted.operator_one' },
    )
  const doorsEnv = (config: HostedConfig): DoorsEnv => ({
    db, config, notifier, audit, now, reach: reachOf(config, now), encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
    hurryMachine: (tx, hostedId) => queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: hostedId } }, tx),
  })

  return {
    'me.hosted.list': {
      authz: signedIn, rateLimit: LOOKS, audit: null,
      async handle(ctx, { query }): Promise<AllHostedForOperators> {
        const { config } = await requirePerson(ctx, 'operators')
        const { at, id } = readCursor(query.after)
        const find = `%${query.find.replace(/[\\%_]/g, '\\$&')}%`
        const clock = now()
        return db.system(
          'studio.hosted',
          async (tx) => {
            // those that are over come last, by when they were ordered: `cursorOf` holds the time, and an ended one has a time before all others
            const rows = await tx.named('studio.hosted.operator_list')<Row & { sortedAt: Date }>`
              select * from (select ${rowsWith(tx, clock)} where g.name ilike ${find}) as r, lateral (select case when r.state = 'ended' then r."createdAt" - interval '100 years' else r."createdAt" end as "sortedAt") as s
              where ${id}::uuid is null or (s."sortedAt", r.id) < (${at}::timestamptz, ${id}::uuid) order by s."sortedAt" desc, r.id desc limit ${W.list + 1}`
            const page = rows.slice(0, W.list)
            const last = new Map(
              (await tx.named('studio.hosted.operator_places')<{ place: string; hours: Array<{ hour: string; results: string }> }>`
                select place, jsonb_agg(jsonb_build_object('hour', hour, 'results', results)) as hours from studio_hosted_looks where hour > ${new Date(clock - 3 * HOUR)} group by place`)
                .map(({ place, hours }) => [place, lastOf(hours.map(({ hour, results }) => ({ hour: Date.parse(hour), results })))]),
            )
            return {
              runtimes: page.map(({ sortedAt: _, ...row }) => json(config, row, clock)), next: rows.length > W.list ? cursorOf(page.at(-1)!.sortedAt, page.at(-1)!.id) : null, promise: config.watch.promise,
              regions: config.regions.map(({ code, name }) => ({ code, name })),
              places: config.watch.places.map(({ code, name }) => ({ name, lastAt: last.get(code) ? new Date(last.get(code)!.at).toISOString() : null })),
            }
          },
          { name: 'studio.hosted.operator_list' },
        )
      },
    },
    'me.hosted.get': {
      authz: signedIn, rateLimit: LOOKS, audit: null,
      async handle(ctx, { params, query }) {
        return one((await requirePerson(ctx, 'operators')).config, params.hostedId, query.after)
      },
    },
    'me.hosted.explain': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_hosted_explained in the transaction of the change' },
      async handle(ctx, { params: { hostedId, breakId }, body: { was, why, done } }) {
        const { config, userId } = await requirePerson(ctx, 'operators')
        await db.withOrg(await whoseIs(hostedId), async (tx) => {
          const [row] = await tx.named('studio.hosted.operator_break')<{ writtenAt: Date | null }>`select written_at as "writtenAt" from studio_hosted_breaks where org_id = ${tx.orgId} and hosted_id = ${hostedId} and id = ${breakId} for no key update`
          if (!row) throw nothing()
          if ((row.writtenAt?.getTime() ?? null) !== (was === null ? null : Date.parse(was))) throw new ApiError('conflict', 'Somebody else wrote something about it meanwhile. Look at it again.', { details: { reason: 'changed' } })
          await tx.named('studio.hosted.operator_explain')`update studio_hosted_breaks set cause_text = ${why}, done_text = ${done}, written_at = ${new Date(now())} where org_id = ${tx.orgId} and id = ${breakId}`
          await audit.record({ orgId: tx.orgId, actor: { type: 'user', id: userId }, action: 'admin.studio_hosted_explained', target: { type: 'studio_hosted', id: hostedId }, outcome: 'success', ...meta(ctx), details: { breakId } }, tx)
        }, { name: 'studio.hosted.operator_explain' })
        return one(config, hostedId)
      },
    },
    'me.hosted.announce': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_hosted_announced in the transaction of each Runtime' },
      async handle(ctx, { body: { region, hostedId, from, until, note } }) {
        const { config, userId } = await requirePerson(ctx, 'operators')
        const [begins, ends] = [new Date(from), new Date(until)]
        if (begins.getTime() < now() + AHEAD_MS) throw new ApiError('validation_failed', undefined, { details: [{ path: 'from', message: `is at least ${W.ahead} hours from now, so that people can plan` }] })
        if (region !== null && !regionOf(config, region)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'region', message: 'is none of ours' }] })
        const all = await db.system(
          'studio.hosted',
          (tx) => tx.named('studio.hosted.operator_whom')<{ id: string; orgId: string }>`
            select id, org_id as "orgId" from studio_hosted where state not in ('leaving', 'ending', 'ended') and (region = ${region} or id = ${hostedId}) order by id`,
          { name: 'studio.hosted.operator_whom' },
        )
        if (hostedId !== null && all.length === 0) throw nothing()
        let announced = 0
        for (const { id, orgId } of all) {
          // the same announcement twice, also after a program that was stopped in the middle, tells nobody twice
          if (await db.withOrg(orgId, (tx) => announce(tx, id, { config, userId, ctx, begins, ends, note }), { name: 'studio.hosted.operator_announce' })) announced++
        }
        return { announced }
      },
    },
    'me.hosted.withdraw': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_hosted_withdrawn in the transaction of the change' },
      async handle(ctx, { params: { hostedId, windowId } }) {
        const { config, userId } = await requirePerson(ctx, 'operators')
        await db.withOrg(await whoseIs(hostedId), async (tx) => {
          const [row] = await tx.named('studio.hosted.operator_window')<{ from: Date; until: Date }>`
            select from_at as "from", until_at as until from studio_hosted_windows where org_id = ${tx.orgId} and hosted_id = ${hostedId} and id = ${windowId} and kind = 'planned' for update`
          if (!row) throw nothing()
          // the minutes since then are counted with it already
          if (row.from.getTime() <= now()) throw new ApiError('conflict', 'It has begun already.', { details: { reason: 'has_begun' } })
          await tx.named('studio.hosted.operator_withdraw')`delete from studio_hosted_windows where org_id = ${tx.orgId} and id = ${windowId}`
          await audit.record({
            orgId: tx.orgId, actor: { type: 'user', id: userId }, action: 'admin.studio_hosted_withdrawn', target: { type: 'studio_hosted', id: hostedId }, outcome: 'success', ...meta(ctx), details: { from: row.from.toISOString(), until: row.until.toISOString() },
          }, tx)
        }, { name: 'studio.hosted.operator_withdraw' })
        return one(config, hostedId)
      },
    },
    'me.hosted.doors': {
      authz: signedIn, rateLimit: LOOKS, audit: null,
      async handle(ctx) {
        const { config, userId } = await requirePerson(ctx, 'support')
        return doorsFor({ db, config }, userId)
      },
    },
    'me.hosted.look': {
      authz: signedIn, rateLimit: INSIDE, audit: { none: 'writes studio.hosted.help_looked in the audit log of the customer' },
      async handle(ctx, { params: { doorId }, query }) {
        const { config, userId } = await requirePerson(ctx, 'support')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const isText = query.what !== 'numbers' && query.what !== 'log'
        if (isText && !query.area) throw new ApiError('validation_failed', undefined, { details: [{ path: 'area', message: 'is needed: texts are read in one area at a time' }] })
        if ((query.what === 'run' || query.what === 'conversation') && !query.id) throw new ApiError('validation_failed', undefined, { details: [{ path: 'id', message: 'is needed' }] })
        return lookInside(doorsEnv(config), { userId, meta: meta(ctx) }, doorId, query, (orgId) => deps.flags.isEnabled(TRIALS_FLAG, { orgId }))
      },
    },
  }

  /** False: it was announced already. */
  async function announce(tx: OrgTx, hostedId: string, { config, userId, ctx, begins, ends, note }: { config: HostedConfig; userId: string; ctx: RequestContext; begins: Date; ends: Date; note: string }): Promise<boolean> {
    const watched = await holdWatched(tx, hostedId)
    if (!watched) return false
    const id = Bun.randomUUIDv7()
    const made = await tx.named('studio.hosted.operator_plan')<{ id: string }>`
      insert into studio_hosted_windows (org_id, id, hosted_id, kind, from_at, until_at, note, made_at, made_by) select ${tx.orgId}, ${id}, ${hostedId}, 'planned', ${begins}, ${ends}, ${note}, ${new Date(now())}, ${userId}
      where not exists (select 1 from studio_hosted_windows where org_id = ${tx.orgId} and hosted_id = ${hostedId} and kind = 'planned' and from_at = ${begins} and until_at = ${ends}) returning id`
    if (made.length === 0) return false
    const [from, until] = [begins.toISOString(), ends.toISOString()]
    await audit.record({ orgId: tx.orgId, actor: { type: 'user', id: userId }, action: 'admin.studio_hosted_announced', target: { type: 'studio_hosted', id: hostedId }, outcome: 'success', ...meta(ctx), details: { from, until } }, tx)
    const recipients = await whoHears(tx, watched.orderedBy)
    const key = `studio:hosted:planned:${id}`
    if (recipients.length > 0) await notifier.notify(tx, { type: 'studio.hosted.planned', orgId: tx.orgId, recipients, actorId: null, dedupeKey: key, payload: { hostedId, from, until } })
    const runtime = runtimeOf(config, watched)
    if (watched.tellEmail) await notifier.notify(tx, { type: 'studio.hosted.elsewhere', orgId: tx.orgId, recipients: { email: watched.tellEmail }, actorId: null, dedupeKey: `${key}:${watched.tellEmail}`, payload: { runtime, what: 'planned', from, until, minutes: 0 } })
    await putMessage(tx, { now, hurryMessages: hurryMessages(queue) }, watched, { type: 'runtime.work.planned', data: { runtime, from, until, note } })
    return true
  }
}
