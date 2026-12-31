/**
 * The routes of what stands above the list of the audit log (SEE-6; docs/agents/audit-overview.md): the numbers, what is worth a look, and the state of the seal.
 * All need `audit.read`, as the list does, and are refused while the switch `studio.gaps.org` is off. Reading them leaves no event, as reading the list leaves none;
 * a saved file, a finding that somebody has seen, and a check that somebody asked for do.
 */
import type { AUDIT_OVERVIEW_ROUTES } from '@nexgile/platform-client'
import { createJobQueue } from '@nexgile/db'
import { memberIdOf, orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { pdfOf } from '../../specs/doc-files/one-pdf.ts'
import { translator } from '../../specs/doc-files/words.ts'
import type { AuditAction } from '../catalogue.ts'
import { auditActor } from '../route-hook.ts'
import { auditFilters, displayNames, filtersRecord } from '../search.ts'
import { oneLook, readLooks } from './look.ts'
import { type Asked, readOverview } from './numbers.ts'
import { overviewPdf } from './pdf.ts'
import { AUDIT_PROVE_JOB, askForProof, readSeal } from './seal.ts'

const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A check reads the whole log. */
const PROOFS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 3600 }
const READ = { action: 'audit.read', orgFrom: 'params.orgId' } as const

export function auditOverviewHandlers(deps: AppDeps): Handlers<typeof AUDIT_OVERVIEW_ROUTES> {
  const now = () => new Date(deps.now())
  const asked = ({ timeZone, ...query }: { from: string; to: string; timeZone: string } & Omit<Parameters<typeof auditFilters>[0], 'from' | 'to'>): Asked => {
    const filters = auditFilters(query, now(), 'query')
    return { filters: { ...filters, to: filters.to! }, timeZone, now: now(), keptDays: deps.config.audit.retentionDays }
  }
  const time = (query: { from: string; to: string }) => {
    const { from, to } = auditFilters(query, now(), 'query')
    return { from: new Date(from), to: new Date(to!) }
  }
  const record = async (ctx: RequestContext, action: AuditAction, details: Record<string, unknown>, tx = orgScope(ctx).tx) => {
    const { actorType: type, actorId: id } = auditActor(ctx.principal)
    await deps.auditSink.record({
      orgId: tx.orgId, actor: { type, id }, action, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details,
      ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), requestId: ctx.requestId,
    }, tx)
  }
  const private_ = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  /** What a finding is, for the record: its kind and whom it is about, never the note. */
  const about = (id: string) => ({ kind: id.slice(0, id.indexOf(':')), subject: id.slice(id.indexOf(':') + 1, id.lastIndexOf(':')).slice(0, 200) })
  const found = async (ctx: RequestContext, id: string) => {
    const one = await oneLook(orgScope(ctx).tx, id, now())
    if (!one) throw new ApiError('not_found')
    return one
  }

  return {
    'audit.overview': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        private_(ctx)
        return readOverview(orgScope(ctx).tx, asked(query))
      },
    },
    'audit.look': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        private_(ctx)
        return readLooks(orgScope(ctx).tx, time(query), now())
      },
    },
    'audit.look.see': {
      authz: READ, rateLimit: CHANGES, audit: { none: 'audit.look_seen is recorded when it was not seen before' },
      async handle(ctx, { body: { id, note } }) {
        const { tx } = orgScope(ctx)
        const { look, at, count } = await found(ctx, id)
        const by = memberIdOf(ctx.principal)
        // who comes second writes nothing over: also when both press at the same moment
        const [saved] = await tx.named('audit.look_see')<{ isNew: boolean }>`
          insert into audit_looks_seen (org_id, look, note, seen_by, seen_at, at, count) values (${tx.orgId}, ${id}, ${note}, ${by}, ${now()}, ${at}, ${count})
          on conflict (org_id, look) do update set note = excluded.note, seen_by = excluded.seen_by, seen_at = excluded.seen_at, count = excluded.count
          where audit_looks_seen.count * 2 < excluded.count returning true as "isNew"`
        const after = (await oneLook(tx, id, now()))?.look ?? look
        if (saved) {
          await record(ctx, 'audit.look_seen', about(id))
          return after
        }
        // the same person with the same words, a second time: a request that came twice
        if (after.seen?.by?.id === by && after.seen.note === note) return after
        throw new ApiError('conflict', 'Somebody has seen it already.', { details: { reason: 'seen_already', by: after.seen?.by?.name ?? null, at: after.seen?.at ?? null } })
      },
    },
    'audit.look.unsee': {
      authz: READ, rateLimit: CHANGES, audit: { none: 'audit.look_unseen is recorded when it was seen' },
      async handle(ctx, { body: { id } }) {
        const { tx, standing } = orgScope(ctx)
        const { look } = await found(ctx, id)
        const by = memberIdOf(ctx.principal)
        // an auditor reads the log; what somebody else wrote stays for whoever looks after the organisation
        const mayAll = memberAllows(standing, 'org.update')
        const gone = await tx.named('audit.look_unsee')`delete from audit_looks_seen where org_id = ${tx.orgId} and look = ${id} and (seen_by = ${by} or ${mayAll}) returning look`
        if (gone.length > 0) await record(ctx, 'audit.look_unseen', about(id))
        else if (look.seen !== null) throw new ApiError('forbidden', 'Only the person who wrote it, an Owner or an Admin takes it back.')
        return (await found(ctx, id)).look
      },
    },
    'audit.seal': {
      authz: READ, rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: null,
      async handle(ctx) {
        private_(ctx)
        return readSeal(orgScope(ctx).tx, now())
      },
    },
    'audit.seal.prove': {
      authz: READ, rateLimit: PROOFS, audit: { none: 'audit.proof_asked is recorded when there was none waiting' },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const id = await askForProof(tx, Bun.randomUUIDv7(), memberIdOf(ctx.principal), now())
        if (id) {
          await createJobQueue(deps.db).enqueue({ kind: AUDIT_PROVE_JOB, orgId: tx.orgId, payload: { org_id: tx.orgId }, dedupeKey: `${AUDIT_PROVE_JOB}:${id}` }, tx)
          await record(ctx, 'audit.proof_asked', {})
        }
        return readSeal(tx, now())
      },
    },
    'audit.overview.file': {
      authz: { ...READ, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'audit.overview_saved is recorded with the time and the filters' },
      async handle(ctx, { params, query }) {
        const ask = asked(query)
        const { actorType, actorId } = auditActor(ctx.principal)
        const userId = actorType === 'user' ? (actorId ?? undefined) : undefined
        const report = await deps.db.withOrg(params.orgId, async (tx) => {
          const [org] = await tx.named('audit.overview_file_org')<{ name: string; slug: string }>`select name, slug from organizations where id = ${tx.orgId}`
          const span = { from: new Date(ask.filters.from), to: new Date(ask.filters.to) }
          const read = { overview: await readOverview(tx, ask), looks: await readLooks(tx, span, ask.now), seal: await readSeal(tx, ask.now) }
          const { actorId: only, actorType: kind } = ask.filters
          const names = await displayNames(tx, [...(userId ? [{ actor_type: 'user', actor_id: userId }] : []), ...(only ? [{ actor_type: kind ?? 'user', actor_id: only }] : [])])
          const by = userId === undefined ? null : (names.get(userId) ?? null)
          await record(ctx, 'audit.overview_saved', { from: ask.filters.from, to: ask.filters.to, filters: filtersRecord(ask.filters), events: read.overview.sums.events }, tx)
          return { ...read, org: org!, by, filterName: only === null ? null : (names.get(only.toLowerCase()) ?? null) }
        }, { userId, name: 'audit.overview_file' })
        const bytes = await pdfOf(overviewPdf({ ...report, filters: ask.filters, at: ask.now }, translator()))
        private_(ctx)
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="audit-overview-${report.org.slug}-${ask.filters.from.slice(0, 10)}-${ask.filters.to.slice(0, 10)}.pdf"`)
        return { body: new Response(bytes as Uint8Array<ArrayBuffer>).body!, contentType: 'application/pdf' }
      },
    },
  }
}
