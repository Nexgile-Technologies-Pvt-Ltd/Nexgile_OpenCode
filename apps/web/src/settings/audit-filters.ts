/**
 * The audit log's filters (WEB-18 step 4), apart from React so they can be tested alone: a range of days in the
 * person's time zone (the last 30 by default, at most 400: PLT-10's `AUDIT_MAX_RANGE_DAYS`), an actor (a member, or a
 * kind of actor such as an API token), an action family (`member.*`, …), a kind of action, a target and an outcome. The same
 * values build `audit.list`'s query, `audit.export`'s body and the question of the overview (SEE-6), so an export holds
 * exactly the rows the table shows, and the numbers above it are the numbers of these rows. They stand in the address too,
 * so that Back takes one back.
 *
 * Days are whole local days: `from` is the start of the first day (inclusive) and `to` the start of the day after the
 * last (exclusive), as PLT-10 reads them. Where a daylight-saving change makes 400 local days a little longer than
 * 400 × 24 hours, `from` moves up to the server's limit.
 */
import {
  AUDIT_ACTOR_TYPES,
  AUDIT_DEFAULT_RANGE_DAYS,
  AUDIT_KINDS,
  AUDIT_MAX_RANGE_DAYS,
  AUDIT_OUTCOMES,
  type AuditActorTypeName,
  type AuditExportRequest,
  type AuditKind,
  type AuditListFilters,
  type AuditOverviewRequest,
} from '@nexgile/platform-client'
import { browserTimeZone } from '../format'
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
  'address_list',
  'org',
  'member',
  'invitation',
  'join_request',
  'role_request',
  'guest',
  'incident',
  'installation',
  'workspace',
  'preview',
  'publication',
  'computer',
  'shared_chat',
  'cowork_chat',
  'cowork_thread',
  'chat_move',
  'user',
  'git',
  'repository',
  'review',
  'secret',
  'security',
  'settings',
  'api_token',
  'attack_test',
  'auth',
  'authz',
  'billing',
  'plan',
  'quota',
  'budgets',
  'benefit',
  'usage',
  'audit',
  'privacy',
  'specs',
  'wiki',
  'company_source',
  'data',
  'company_map',
  'work_item',
  'role',
  'cloud_sign_in',
  'customer_key',
  'personal_secret',
  'rule_set',
  'message_rule',
  'message_rules',
  'org_plugin',
  'org_plugin_marketplace',
  'org_plugins',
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
  'person_source',
  'llm_connection',
  'browser_secret',
  'browser_sign_in',
  'browser_project_file',
  'ai_connection',
  'ai_dictation',
  'ai_talk',
  'ai_model_words',
  'ai_use',
  'ai_policy',
  'ai_hosted_model',
  'agent_limits',
  'code_index',
  'code_search',
  'comment_command',
  'public_code',
  'machine',
  'machine_pool',
  'environment',
  'thread_machine',
  'network',
  'mcp',
  'feedback',
  'automations',
  'gateway',
  'callback_host',
  'thread_door',
  'skills',
  'studio',
  'setup',
  'web_editor',
] as const
export type AuditActionFamily = (typeof AUDIT_ACTION_FAMILIES)[number]

export type AuditOutcomeFilter = '' | (typeof AUDIT_OUTCOMES)[number]

export interface AuditFilterValues {
  /** First day, `YYYY-MM-DD` in the person's time zone. */
  from: string
  /** Last day (included). */
  to: string
  /** `''` (anyone), `user:<id>` (a member), `api_token:<id>`, or an actor type (`api_token`, `runner`, …). */
  actor: string
  /** `''` or one of `AUDIT_ACTION_FAMILIES`. */
  family: string
  targetType: string
  targetId: string
  outcome: AuditOutcomeFilter
  /** What kind of action it is (SEE-6), or `''`. */
  kind: '' | AuditKind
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
  return { from: localDay(addDays(now, -(AUDIT_DEFAULT_RANGE_DAYS - 1))), to: localDay(now), actor: '', family: '', targetType: '', targetId: '', outcome: '', kind: '' }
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
  const [, type, id] = /^(user|api_token):(.+)$/.exec(actor) ?? []
  if (type && id) return { actorType: type as AuditActorTypeName, actorId: id.slice(0, 200) }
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
    ...(values.kind ? { kind: values.kind } : {}),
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

/** What the overview is asked: the same filters, and where a day begins. */
export function auditOverviewQuery(values: AuditFilterValues, timeZone: string): AuditOverviewRequest & { from: string; to: string } {
  return { ...auditRange(values), timeZone, ...(values.family ? { action: `${values.family}.*` } : {}), ...common(values) }
}

/** `audit.export`'s body: the same filters, in `jsonl`, or in `csv` for the spreadsheet of this person. */
export function auditExportBody(values: AuditFilterValues, format: 'jsonl' | 'csv'): AuditExportRequest {
  const filters = { ...(values.family ? { action: [`${values.family}.*`] } : {}), ...common(values) }
  return { format, ...(format === 'csv' && { separator: spreadsheetSeparator(), timeZone: browserTimeZone() ?? 'UTC' }), ...auditRange(values), ...(Object.keys(filters).length > 0 ? { filters } : {}) }
}

/** One string per set of filters, so the table reads its first page again when they change. */
export function auditFiltersKey(values: AuditFilterValues): string {
  return JSON.stringify([values.from, values.to, values.actor, values.family, values.targetType.trim(), values.targetId.trim(), values.outcome, values.kind])
}

const isIn = <T extends string>(all: readonly T[], value: string | null): value is T => (all as readonly (string | null)[]).includes(value)

/** The last so many days, today among them. */
export const lastDays = (days: number, now: Date): Pick<AuditFilterValues, 'from' | 'to'> => ({ from: localDay(addDays(now, 1 - days)), to: localDay(now) })

/** The filters as the address has them. What it says and nobody knows is left out, so an old bookmark still opens the page. */
export function auditFiltersOf(search: string, now: Date): AuditFilterValues {
  const query = new URLSearchParams(search)
  const usual = defaultAuditFilters(now)
  const text = (name: string, max: number) => (query.get(name) ?? '').slice(0, max)
  const days = Number(query.get('days'))
  const values: AuditFilterValues = {
    ...usual,
    ...(Number.isInteger(days) && days > 0 && days <= AUDIT_MAX_RANGE_DAYS && lastDays(days, now)),
    ...(query.has('from') && query.has('to') && { from: text('from', 10), to: text('to', 10) }),
    actor: text('who', 220), family: isIn(AUDIT_ACTION_FAMILIES, query.get('action')) ? query.get('action')! : '', targetType: text('type', 100), targetId: text('target', 200),
    outcome: isIn(AUDIT_OUTCOMES, query.get('outcome')) ? (query.get('outcome') as AuditOutcomeFilter) : '', kind: isIn(AUDIT_KINDS, query.get('kind')) ? (query.get('kind') as AuditKind) : '',
  }
  if (!actorFilter(values.actor).actorType) values.actor = ''
  return auditFilterProblem(values) ? { ...values, from: usual.from, to: usual.to } : values
}

/** The query of the address for these filters: `?days=7&kind=rights`. Empty for the usual ones. */
export function auditAddress(values: AuditFilterValues, now: Date): string {
  const query = new URLSearchParams()
  const days = values.to === localDay(now) ? rangeDays(values) : null
  if (days === null) {
    query.set('from', values.from)
    query.set('to', values.to)
  } else if (days !== AUDIT_DEFAULT_RANGE_DAYS) query.set('days', String(days))
  for (const [name, value] of [['kind', values.kind], ['who', values.actor], ['action', values.family], ['type', values.targetType.trim()], ['target', values.targetId.trim()], ['outcome', values.outcome]] as const) if (value) query.set(name, value)
  const text = query.toString()
  return text && `?${text}`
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
