/**
 * What the people at Nexgile do who read a project before other organisations get it (LIB-4, `GIVEN_CHECKER_ROUTES`; docs/agents/given-projects-operators.md): look at what was sent, say yes or no,
 * take down what should not be there, and answer reports. The settings name them by their addresses (`STUDIO_GIVEN_CHECKERS`), which the account has to have proved. For everybody else there is nothing at
 * these addresses.
 *
 * Nobody decides about their own work. Each step stands in the record of the organisation that it is about, and is made in a transaction of that organisation.
 */
import type { StoreSummary } from '@nexgile/agent-spec/app-store'
import type { Db, OrgTx, Tx } from '@nexgile/db'
import {
  STUDIO_GIVEN_LIMITS as L, type GIVEN_CHECKER_ROUTES, type GivenCheckList, type GivenForChecker, type GivenForCheckers, type GivenReportForChecker, type GivenToRead, type StudioGivenLicence, type StudioGivenNote,
  type StudioIndustry, type StudioStoreArea,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { packageFile } from '../projects/files.ts'
import { conflict, givenEnv, type GivenEnv } from './env.ts'
import { tellMaker, tellReporter } from './notices.ts'
import { compareFiles, end } from './service.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const PACKAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny')
const nothing = () => new ApiError('not_found')

/** Whether the settings name them, in a transaction for this person. The address of their account has to be proved. */
export async function checksGiven(tx: Tx, { givenCheckers }: Pick<AppDeps['config'], 'givenCheckers'>, userId: string): Promise<boolean> {
  if (givenCheckers.length === 0) return false
  const [me] = await tx.named('studio.given.checker')<{ email: string }>`select lower(primary_email::text) as email from users where id = ${userId} and email_verified`
  return me !== undefined && givenCheckers.includes(me.email)
}

interface Row {
  id: string
  orgId: string
  maker: string
  number: number
  state: GivenForChecker['state']
  title: string
  description: string
  area: StudioStoreArea
  industry: StudioIndustry | null
  licence: StudioGivenLicence
  note: string
  summary: StoreSummary
  fileCount: number
  sizeBytes: number
  notes: StudioGivenNote[]
  sentBy: string | null
  sentAt: Date
  decidedAt: Date | null
  reason: string
  endedAt: Date | null
  endedAs: 'maker' | 'nexgile' | null
  endReason: string
  before: number | null
  reports: number
  isOwnWork: boolean
}

const rowsWith = (tx: Tx, userId: string) => tx.fragment`
  p.id, p.org_id as "orgId", g.name::text as maker, v.number, v.state, v.title, v.description, v.area, v.industry, v.licence, v.note, v.summary, v.file_count as "fileCount", v.size_bytes as "sizeBytes", v.notes,
  v.sent_by as "sentBy", v.sent_at as "sentAt", v.decided_at as "decidedAt", v.reason, p.ended_at as "endedAt", p.ended_as as "endedAs", p.end_reason as "endReason",
  (select max(b.number) from studio_given_versions b where b.org_id = v.org_id and b.given_id = v.given_id and b.state = 'approved' and b.number <> v.number) as before,
  (select count(*)::int from studio_given_reports r where r.given_id = p.id and r.answered_at is null) as reports,
  coalesce(v.sent_by = ${userId} or ${userId}::uuid = any(v.written_by), false) as "isOwnWork"
  from studio_given_versions v join studio_given_projects p on p.org_id = v.org_id and p.id = v.given_id join organizations g on g.id = v.org_id and g.deleted_at is null`

const json = ({ orgId: _, sentBy: _by, sentAt, fileCount, decidedAt, reason, endedAt, endedAs, endReason, ...row }: Row): GivenForChecker => ({
  ...row, files: fileCount, sentAt: sentAt.toISOString(), decided: decidedAt && { at: decidedAt.toISOString(), reason }, ended: endedAt && row.state === 'ended' ? { by: endedAs!, at: endedAt.toISOString(), reason: endReason } : null,
})

/** The versions of each list, with the moment that puts them in order: what waits longest comes first, and of the others what happened last. */
const LISTS: Readonly<Record<GivenCheckList, { which(tx: Tx): ReturnType<Tx['fragment']>; at(tx: Tx): ReturnType<Tx['fragment']>; oldestFirst: boolean }>> = {
  waiting: { which: (tx) => tx.fragment`v.state = 'waiting'`, at: (tx) => tx.fragment`v.sent_at`, oldestFirst: true },
  reported: {
    which: (tx) => tx.fragment`v.state in ('approved', 'ended') and v.number = (select max(n.number) from studio_given_versions n where n.org_id = v.org_id and n.given_id = v.given_id and n.state in ('approved', 'ended'))
      and exists (select 1 from studio_given_reports r where r.given_id = p.id and r.answered_at is null)`,
    at: (tx) => tx.fragment`(select min(r.reported_at) from studio_given_reports r where r.given_id = p.id and r.answered_at is null)`, oldestFirst: true,
  },
  there: {
    which: (tx) => tx.fragment`v.state = 'approved' and v.number = (select max(n.number) from studio_given_versions n where n.org_id = v.org_id and n.given_id = v.given_id and n.state = 'approved')`,
    at: (tx) => tx.fragment`v.decided_at`, oldestFirst: false,
  },
  ended: {
    which: (tx) => tx.fragment`p.ended_at is not null and v.state = 'ended' and v.number = (select max(n.number) from studio_given_versions n where n.org_id = v.org_id and n.given_id = v.given_id and n.state = 'ended')`,
    at: (tx) => tx.fragment`p.ended_at`, oldestFirst: false,
  },
}
const CURSOR = /^(\S{20,30}) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

async function listFor(tx: Tx, userId: string, list: GivenCheckList, after: string | undefined): Promise<GivenForCheckers> {
  const [, since, last] = after ? (CURSOR.exec(Buffer.from(after, 'base64url').toString()) ?? []) : []
  if (after && !(last && isMoment(since))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'after', message: 'is not from this list' }] })
  const { which, at, oldestFirst } = LISTS[list]
  const beyond = !last ? tx.fragment`true` : oldestFirst ? tx.fragment`(date_trunc('milliseconds', ${at(tx)}), p.id) > (${since!}::timestamptz, ${last}::uuid)` : tx.fragment`(date_trunc('milliseconds', ${at(tx)}), p.id) < (${since!}::timestamptz, ${last}::uuid)`
  const order = oldestFirst ? tx.fragment`order by date_trunc('milliseconds', ${at(tx)}), p.id` : tx.fragment`order by date_trunc('milliseconds', ${at(tx)}) desc, p.id desc`
  const rows = await tx.named('studio.given.check_list')<Row & { at: Date }>`select ${at(tx)} as at, ${rowsWith(tx, userId)} where ${which(tx)} and ${beyond} ${order} limit ${L.checks + 1}`
  const [counts] = await tx.named('studio.given.check_counts')<GivenForCheckers['counts']>`
    select (select count(*)::int from studio_given_versions v join organizations g on g.id = v.org_id and g.deleted_at is null where v.state = 'waiting') as waiting,
      (select count(distinct p.id)::int from studio_given_projects p join organizations g on g.id = p.org_id and g.deleted_at is null join studio_given_reports r on r.given_id = p.id and r.answered_at is null) as reported,
      (select count(distinct v.given_id)::int from studio_given_versions v join organizations g on g.id = v.org_id and g.deleted_at is null where v.state = 'approved') as there,
      (select count(*)::int from studio_given_projects p join organizations g on g.id = p.org_id and g.deleted_at is null where p.ended_at is not null) as ended`
  const page = rows.slice(0, L.checks)
  const end = page.at(-1)
  return {
    projects: page.map(({ at: _, ...row }) => json(row)), counts: counts!,
    next: rows.length > L.checks && end ? Buffer.from(`${end.at.toISOString()} ${end.id}`).toString('base64url') : null,
  }
}

async function findOne(tx: Tx, userId: string, givenId: string, number: number | null): Promise<Row> {
  const which = number === null ? tx.fragment`v.state in ('approved', 'ended') order by v.number desc limit 1` : tx.fragment`v.number = ${number}`
  const [row] = await tx.named('studio.given.check_one')<Row>`select ${rowsWith(tx, userId)} where p.id = ${givenId} and ${which}`
  if (!row) throw nothing()
  return row
}
type Texts = Array<[path: string, content: string]>
async function filesFor(tx: Tx, givenId: string, number: number): Promise<Texts> {
  const [row] = await tx.named('studio.given.check_files')<{ files: Array<{ path: string; content: string }> | null }>`select files from studio_given_versions where given_id = ${givenId} and number = ${number}`
  if (!row) throw nothing()
  return (row.files ?? []).map(({ path, content }) => [path, content])
}

interface ReportRow {
  id: string
  orgId: string
  givenId: string
  organization: string
  number: number
  kind: GivenReportForChecker['kind']
  words: string
  at: Date
  answeredAt: Date | null
  answer: string
  reportedBy: string | null
}
const reportWith = (tx: Tx) => tx.fragment`
  r.id, r.org_id as "orgId", r.given_id as "givenId", g.name::text as organization, r.number, r.kind, r.words, r.reported_at as at, r.answered_at as "answeredAt", r.answer, r.reported_by as "reportedBy"
  from studio_given_reports r join organizations g on g.id = r.org_id`
const reportJson = ({ id, organization, number, kind, words, at, answeredAt, answer }: ReportRow): GivenReportForChecker => ({ id, organization, number, kind, words, at: at.toISOString(), answer: answeredAt && { at: answeredAt.toISOString(), words: answer } })

export function givenCheckerHandlers(deps: AppDeps): Handlers<typeof GIVEN_CHECKER_ROUTES> {
  const env: GivenEnv = givenEnv(deps)
  const requireChecker = async (ctx: RequestContext): Promise<string> => {
    if (ctx.principal.kind !== 'user') throw nothing()
    const { userId } = ctx.principal
    if (!(await deps.db.withUser(userId, (tx) => checksGiven(tx, deps.config, userId), { name: 'studio.given.checker' }))) throw nothing()
    return userId
  }
  const everywhere = <T>(name: string, work: (tx: Tx) => Promise<T>): Promise<T> => (deps.db as Db).system('studio.given', work, { name })
  const read = (userId: string, givenId: string, number: number | null): Promise<Row> => everywhere('studio.given.check_one', (tx) => findOne(tx, userId, givenId, number))
  const record = <A extends AuditAction>(ctx: RequestContext, tx: OrgTx, userId: string, action: A, givenId: string, details: AuditDetailsOf<A>): Promise<void> =>
    deps.auditSink.record({
      orgId: tx.orgId, actor: { type: 'user', id: userId }, action, target: { type: 'studio_given_project', id: givenId }, outcome: 'success', requestId: ctx.requestId, ip: ctx.clientIp,
      userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null, details,
    }, tx)

  return {
    'me.given.list': {
      authz: signedIn, rateLimit: LOOKS, audit: null,
      async handle(ctx, { query }) {
        const userId = await requireChecker(ctx)
        return everywhere('studio.given.check_list', (tx) => listFor(tx, userId, query.list, query.after))
      },
    },
    'me.given.get': {
      authz: signedIn, rateLimit: PACKAGES, audit: null,
      async handle(ctx, { params: { givenId, number } }): Promise<GivenToRead> {
        const userId = await requireChecker(ctx)
        return everywhere('studio.given.check_get', async (tx) => {
          const row = await findOne(tx, userId, givenId, number)
          const reports = await tx.named('studio.given.check_reports')<ReportRow>`select ${reportWith(tx)} where r.given_id = ${givenId} order by r.answered_at is not null, r.reported_at desc, r.id desc limit 200`
          return { project: json(row), files: (await filesFor(tx, givenId, number)).map(([path, content]) => packageFile(path, content)), reports: reports.map(reportJson) }
        })
      },
    },
    'me.given.compare': {
      authz: signedIn, rateLimit: PACKAGES, audit: null,
      async handle(ctx, { params: { givenId }, query }) {
        const userId = await requireChecker(ctx)
        const [before, after] = await everywhere('studio.given.check_compare', async (tx) => {
          await findOne(tx, userId, givenId, query.to)
          return [await filesFor(tx, givenId, query.from), await filesFor(tx, givenId, query.to)] as const
        })
        // it waits for its turn like every other look at whole packages, and holds no connection meanwhile
        return deps.packagePlaces.hold({ orgId: 'nexgile', userId, signal: ctx.signal }, () => compareFiles(before, after, query))
      },
    },
    'me.given.decide': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_given_decided in the transaction of the change (none when it was decided so before)' },
      async handle(ctx, { params: { givenId, number }, body: { decision, reason } }) {
        const userId = await requireChecker(ctx)
        const { orgId } = await read(userId, givenId, number)
        const state = decision === 'approve' ? 'approved' : 'refused'
        await deps.db.withOrg(orgId, async (tx) => {
          await tx.named('studio.given.check_hold')`select 1 from studio_given_projects where org_id = ${orgId} and id = ${givenId} for no key update`
          const [now] = await tx.named('studio.given.check_now')<{ state: string; title: string; sentBy: string | null; isOwnWork: boolean }>`
            select state, title, sent_by as "sentBy", coalesce(sent_by = ${userId} or ${userId}::uuid = any(written_by), false) as "isOwnWork" from studio_given_versions where org_id = ${orgId} and given_id = ${givenId} and number = ${number}`
          if (!now) throw conflict('taken_back', 'The organisation has taken this version back.')
          // a second click finds it done
          if (now.state === state) return
          if (now.state !== 'waiting') throw conflict('decided', 'Somebody else has decided about this version.', { state: now.state })
          if (now.isOwnWork) throw conflict('own_work', 'You have sent this version, or wrote something in it. Somebody else has to look at it.')
          const at = new Date(deps.now())
          await tx.named('studio.given.decide')`update studio_given_versions set state = ${state}, decided_by = ${userId}, decided_at = ${at}, reason = ${reason} where org_id = ${orgId} and given_id = ${givenId} and number = ${number}`
          if (state === 'approved') {
            await tx.named('studio.given.reopen')`update studio_given_projects set ended_at = null, ended_as = null, ended_by = null, end_reason = '' where org_id = ${orgId} and id = ${givenId}`
            await tx.named('studio.given.forget')`
              delete from studio_given_versions where org_id = ${orgId} and given_id = ${givenId} and number in (
                select number from studio_given_versions where org_id = ${orgId} and given_id = ${givenId} and state = 'approved' order by number desc offset ${L.versions})`
          }
          await record(ctx, tx, userId, 'admin.studio_given_decided', givenId, { number, decision })
          await tellMaker(env, tx, { id: givenId, title: now.title, number, sentBy: now.sentBy }, state)
        }, { name: 'studio.given.decide' })
        return json(await read(userId, givenId, number))
      },
    },
    'me.given.takeDown': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_given_taken_down in the transaction of the change (none when nobody saw it any more)' },
      async handle(ctx, { params: { givenId }, body: { reason } }) {
        const userId = await requireChecker(ctx)
        const { orgId } = await read(userId, givenId, null)
        await deps.db.withOrg(orgId, async (tx) => {
          await tx.named('studio.given.check_hold')`select 1 from studio_given_projects where org_id = ${orgId} and id = ${givenId} for no key update`
          const [now] = await tx.named('studio.given.check_newest')<{ number: number; title: string; sentBy: string | null }>`
            select number, title, sent_by as "sentBy" from studio_given_versions where org_id = ${orgId} and given_id = ${givenId} and state = 'approved' order by number desc limit 1`
          // a second click, or the maker was faster
          if (!now) return
          await end(env, tx, givenId, { as: 'nexgile', userId, reason })
          await record(ctx, tx, userId, 'admin.studio_given_taken_down', givenId, { number: now.number })
          await tellMaker(env, tx, { id: givenId, title: now.title, number: now.number, sentBy: now.sentBy }, 'taken_down')
        }, { name: 'studio.given.take_down' })
        return json(await read(userId, givenId, null))
      },
    },
    'me.given.answer': {
      authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.studio_given_report_answered in the transaction of the change' },
      async handle(ctx, { params: { reportId }, body: { words } }) {
        const userId = await requireChecker(ctx)
        const find = () => everywhere('studio.given.check_report', async (tx) => {
          const [row] = await tx.named('studio.given.check_report')<ReportRow & { title: string }>`
            select r.title, ${reportWith(tx)} where r.id = ${reportId}`
          if (!row) throw nothing()
          return row
        })
        const { orgId, givenId, reportedBy, title } = await find()
        await deps.db.withOrg(orgId, async (tx) => {
          const done = await tx.named('studio.given.answer')<{ id: string }>`
            update studio_given_reports set answered_at = ${new Date(deps.now())}, answered_by = ${userId}, answer = ${words} where org_id = ${orgId} and id = ${reportId} and answered_at is null returning id`
          if (done.length === 0) {
            const [was] = await tx.named('studio.given.answered')<{ answer: string }>`select answer from studio_given_reports where org_id = ${orgId} and id = ${reportId}`
            if (was?.answer === words) return
            throw conflict('answered', 'Somebody else has answered this report.')
          }
          await record(ctx, tx, userId, 'admin.studio_given_report_answered', givenId, {})
          await tellReporter(env, tx, { id: reportId, givenId, reportedBy, title })
        }, { name: 'studio.given.answer' })
        return reportJson(await find())
      },
    },
  }
}
