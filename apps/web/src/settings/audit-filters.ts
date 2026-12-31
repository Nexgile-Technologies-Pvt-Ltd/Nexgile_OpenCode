/**
 * The audit log's filters (WEB-18 step 4), apart from React so they can be tested alone: a range of days in the
 * person's time zone (the last 30 by default, at most 400: PLT-10's `AUDIT_MAX_RANGE_DAYS`), an actor (a member, or a
 * kind of actor such as an API token), an action family (`member.*`, …), a target and an outcome. The same values
 * build `audit.list`'s query and `audit.export`'s body, so an export holds exactly the rows the table shows.
 *
 * Days are whole local days: `from` is the start of the first day (inclusive) and `to` the start of the day after the
 * last (exclusive), as PLT-10 reads them. Where a daylight-saving change makes 400 local days a little longer than
 * 400 × 24 hours, `from` moves up to the server's limit.
 */
import {
  AUDIT_ACTOR_TYPES,
  AUDIT_DEFAULT_RANGE_DAYS,
  AUDIT_MAX_RANGE_DAYS,
  AUDIT_OUTCOMES,
  type AuditActorTypeName,
  type AuditExportRequest,
  type AuditListFilters,
} from '@nexgile/platform-client'
import { shortText } from '../short-text'
import { spreadsheetSeparator } from '../specs/spreadsheet'

const DAY_MS = 86_400_000

/**
 * The action families the filter offers: every family of PLT-10's catalogue (`apps/platform-api/src/audit/catalogue.ts`)
 * an organisation's log can hold, so a new one is not missed (audit-filters.test.ts compares them). Left out, as
 * they are written to the platform's chain and never to an organisation's: `platform`, `waitlist`. Of `user` an
 * organisation's log has the accounts that people linked for commits in their name (PRQ-6).
 */
export const AUDIT_ACTION_FAMILIES = [
  'org',
  'member',
  'invitation',
  'join_request',
  'role_request',
  'guest',
  'workspace',
  'preview',
  'cowork_thread',
  'user',
  'git',
  'repository',
  'review',
  'secret',
  'security',
  'api_token',
  'auth',
  'authz',
  'billing',
  'plan',
  'quota',
  'budgets',
  'usage',
  'audit',
  'privacy',
  'specs',
  'wiki',
  'work_item',
  'runner',
  'sso',
  'directory',
  'keys',
  'admin',
  'notification',
  'email',
  'object',
  'storage',
  'source',
  'llm_connection',
  'browser_secret',
  'browser_project_file',
  'ai_connection',
  'ai_model_words',
  'ai_use',
  'ai_policy',
  'ai_hosted_model',
  'agent_limits',
  'code_index',
  'machine',
  'environment',
  'thread_machine',
  'network',
  'mcp',
  'feedback',
  'automations',
  'gateway',
  'skills',
  'studio',
  'setup',
] as const
export type AuditActionFamily = (typeof AUDIT_ACTION_FAMILIES)[number]

export type AuditOutcomeFilter = '' | (typeof AUDIT_OUTCOMES)[number]

export interface AuditFilterValues {
  /** First day, `YYYY-MM-DD` in the person's time zone. */
  from: string
  /** Last day (included). */
  to: string
  /** `''` (anyone), `user:<id>` (a member), or an actor type (`api_token`, `runner`, …). */
  actor: string
  /** `''` or one of `AUDIT_ACTION_FAMILIES`. */
  family: string
  targetType: string
  targetId: string
  outcome: AuditOutcomeFilter
}

/** A local day as `YYYY-MM-DD`. */
export function localDay(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/** The start of a local day, or null for a string that is not one. */
export function dayStart(day: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return localDay(at) === day ? at : null
}

function addDays(at: Date, days: number): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + days)
}

/** The last 30 days up to today, everything else empty. */
export function defaultAuditFilters(now: Date): AuditFilterValues {
  return { from: localDay(addDays(now, -(AUDIT_DEFAULT_RANGE_DAYS - 1))), to: localDay(now), actor: '', family: '', targetType: '', targetId: '', outcome: '' }
}

/** How many days the range covers (both included), or null when a day is not a date. */
export function rangeDays(values: Pick<AuditFilterValues, 'from' | 'to'>): number | null {
  const from = dayStart(values.from)
  const to = dayStart(values.to)
  if (!from || !to) return null
  return Math.round((addDays(to, 1).getTime() - from.getTime()) / DAY_MS)
}

/** What the filter form says before anything is sent (en.json keys), or null when the filters can be used. */
export function auditFilterProblem(values: AuditFilterValues): string | null {
  const days = rangeDays(values)
  if (days === null) return 'web.settings.audit.filters.dateInvalid'
  if (days < 1) return 'web.settings.audit.filters.rangeOrder'
  if (days > AUDIT_MAX_RANGE_DAYS) return 'web.settings.audit.filters.rangeTooLong'
  if (values.family && !(AUDIT_ACTION_FAMILIES as readonly string[]).includes(values.family)) return 'web.settings.audit.filters.familyUnknown'
  if (values.targetType.length > 100 || values.targetId.length > 200) return 'web.settings.audit.filters.targetTooLong'
  return null
}

/** The range as PLT-10 reads it: ISO times, `to` exclusive, never more than 400 × 24 hours. */
export function auditRange(values: Pick<AuditFilterValues, 'from' | 'to'>): { from: string; to: string } {
  const from = dayStart(values.from)
  const to = dayStart(values.to)
  if (!from || !to) throw new RangeError('audit filters: a day is not a date')
  const end = addDays(to, 1).getTime()
  const start = Math.max(from.getTime(), end - AUDIT_MAX_RANGE_DAYS * DAY_MS)
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() }
}

/** The actor part: a member's id, or a kind of actor. */
export function actorFilter(actor: string): { actorType?: AuditActorTypeName; actorId?: string } {
  if (actor.startsWith('user:') && actor.length > 5) return { actorType: 'user', actorId: actor.slice(5, 205) }
  if ((AUDIT_ACTOR_TYPES as readonly string[]).includes(actor)) return { actorType: actor as AuditActorTypeName }
  return {}
}

function common(values: AuditFilterValues) {
  const targetType = values.targetType.trim()
  const targetId = values.targetId.trim()
  return {
    ...actorFilter(values.actor),
    ...(targetType ? { targetType } : {}),
    ...(targetId ? { targetId } : {}),
    ...(values.outcome ? { outcome: values.outcome } : {}),
  }
}

/** `audit.list`'s query for these filters (25 a page, PLT-10's default). */
export function auditListQuery(values: AuditFilterValues, cursor?: string, limit = 25): AuditListFilters {
  return {
    ...auditRange(values),
    ...(values.family ? { action: `${values.family}.*` } : {}),
    ...common(values),
    limit,
    ...(cursor ? { cursor } : {}),
  }
}

/** `audit.export`'s body: the same filters, in `jsonl`, or in `csv` for the spreadsheet of this person. */
export function auditExportBody(values: AuditFilterValues, format: 'jsonl' | 'csv'): AuditExportRequest {
  const filters = { ...(values.family ? { action: [`${values.family}.*`] } : {}), ...common(values) }
  return { format, ...(format === 'csv' && { separator: spreadsheetSeparator() }), ...auditRange(values), ...(Object.keys(filters).length > 0 ? { filters } : {}) }
}

/** One string per set of filters, so the table reads its first page again when they change. */
export function auditFiltersKey(values: AuditFilterValues): string {
  return JSON.stringify([values.from, values.to, values.actor, values.family, values.targetType.trim(), values.targetId.trim(), values.outcome])
}

/** The export's file name: `audit-<org>-<first day>-<last day>.<jsonl|csv>`. */
export function auditExportFileName(orgSlug: string, values: Pick<AuditFilterValues, 'from' | 'to'>, format: 'jsonl' | 'csv'): string {
  const safe = orgSlug.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'org'
  return `audit-${safe}-${values.from}-${values.to}.${format}`
}

/** A row's `details` on one line for the table (the dialog shows them whole): compact JSON, cut to 160 characters. */
export function detailsPreview(details: Record<string, unknown>, max = 160): string {
  let text: string
  try {
    text = JSON.stringify(details) ?? ''
  } catch {
    text = ''
  }
  if (text === '{}') return ''
  return shortText(text, max)
}
