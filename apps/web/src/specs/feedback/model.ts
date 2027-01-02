/**
 * The feedback pages' rules and words (SAG-05 step 6), with no React, so the tests read them directly:
 *
 * - who may triage (the project's Editors, Admins and Owners: the server's `feedback.triage`; the pages only mirror it);
 * - the inbox's filters in the address (`?status=new&theme=none&source=api&q=export`), read once when the page opens
 *   and written back without a history entry;
 * - the words of a status, a source, a theme status and of who sent an item;
 * - the sentence of a refused call (`feedbackProblem`), with the form field it belongs under;
 * - Suggest themes' proposals grouped by the theme they put items in, and the counts of its report;
 * - quotes (FB-1): an item's text cut into the parts that are quoted and the parts that are not, and where words a
 *   person selected or typed are in the text;
 * - the themes list's filters and sort in the address (FB-2: `?status=open&type=bug&priority=high&feature=<id>&
 *   assignee=me&label=checkout&sort=priority`), and the words of a theme's type.
 *
 * Feedback is written by people outside the organisation: every title, text, name and metadata value is shown as text
 * (React escapes it), never as HTML.
 */
import {
  FEEDBACK_KEY_PATTERN,
  FEEDBACK_LIMITS,
  FEEDBACK_SOURCES,
  FEEDBACK_STATUSES,
  THEME_KEY_PATTERN,
  THEME_SORTS,
  THEME_STATUSES,
  THEME_TYPES,
  WORK_ITEM_LIMITS,
  WORK_ITEM_PRIORITIES,
  trimQuote,
  type AgentJob,
  type FeedbackFieldProblem,
  type FeedbackQuote,
  type FeedbackSource,
  type FeedbackStatus,
  type FeedbackSubmitter,
  type SpecProjectDetail,
  type ThemeProposal,
  type ThemeSort,
  type ThemesQuery,
  type ThemeStatus,
  type ThemeType,
  type WorkItemPriority,
} from '@nexgile/platform-client'
import { codeOf, detailString, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { FEEDBACK_TRIAGERS } from '../permissions'
import { limitWords } from '../refusal-words'
import { specsProblem } from '../specs-errors'
import { ALARM_TOOL_NAMES } from './alarm-model'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const STATUS_KEYS: Readonly<Record<FeedbackStatus, string>> = {
  new: 'specs.feedback.status.new',
  triaged: 'specs.feedback.status.triaged',
  planned: 'specs.feedback.status.planned',
  done: 'specs.feedback.status.done',
  declined: 'specs.feedback.status.declined',
  duplicate: 'specs.feedback.status.duplicate',
}

export const SOURCE_KEYS: Readonly<Record<FeedbackSource, string>> = {
  web_form: 'specs.feedback.source.webForm',
  api: 'specs.feedback.source.api',
  mcp: 'specs.feedback.source.mcp',
  member: 'specs.feedback.source.member',
  application: 'specs.feedback.source.application',
  alarm: 'specs.feedback.source.alarm',
  email: 'specs.feedback.source.email',
}

export const THEME_STATUS_KEYS: Readonly<Record<ThemeStatus, string>> = {
  open: 'specs.feedback.themes.status.open',
  planned: 'specs.feedback.themes.status.planned',
  shipped: 'specs.feedback.themes.status.shipped',
  archived: 'specs.feedback.themes.status.archived',
}

export const THEME_SORT_KEYS: Readonly<Record<ThemeSort, string>> = {
  number: 'specs.feedback.themes.sort.number',
  quotes: 'specs.feedback.themes.sort.quotes',
  items: 'specs.feedback.themes.sort.items',
  priority: 'specs.feedback.themes.sort.priority',
  type: 'specs.feedback.themes.sort.type',
  feature: 'specs.feedback.themes.sort.feature',
  assignee: 'specs.feedback.themes.sort.assignee',
  labels: 'specs.feedback.themes.sort.labels',
}

/** FB-2: the words of a theme's type. */
export const THEME_TYPE_KEYS: Readonly<Record<ThemeType, string>> = {
  bug: 'specs.feedback.themes.type.bug',
  feature_request: 'specs.feedback.themes.type.featureRequest',
  enhancement: 'specs.feedback.themes.type.enhancement',
  other: 'specs.feedback.themes.type.other',
}

// ── the themes list's filters (FB-2) ───────────────────────────────────────

export interface ThemeFilters {
  status: ThemeStatus | null
  /** A type, `none` (not set), or null (any). */
  type: ThemeType | 'none' | null
  priority: WorkItemPriority | null
  /** A feature document's id, `none`, or null. */
  feature: string | null
  /** A person's id, `me`, `none` (unassigned), or null. */
  assignee: string | null
  /** A label's name (any case), or null. */
  label: string | null
  sort: ThemeSort
}

export const NO_THEME_FILTERS: ThemeFilters = { status: null, type: null, priority: null, feature: null, assignee: null, label: null, sort: 'number' }

const ONE_LINE = /^[^\p{Cc}]+$/u

/** The themes list's filters of an address's query string; anything it does not know is left out. */
export function themeFiltersOfSearch(search: string): ThemeFilters {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const one = <T extends string>(name: string, values: readonly T[]): T | null => {
    const v = params.get(name)
    return v !== null && (values as readonly string[]).includes(v) ? (v as T) : null
  }
  const feature = params.get('feature')
  const assignee = params.get('assignee')
  const label = (params.get('label') ?? '').trim()
  return {
    status: one('status', THEME_STATUSES),
    type: one('type', [...THEME_TYPES, 'none'] as const),
    priority: one('priority', WORK_ITEM_PRIORITIES),
    feature: feature && (feature === 'none' || UUID.test(feature)) ? feature : null,
    assignee: assignee && (assignee === 'none' || assignee === 'me' || UUID.test(assignee)) ? assignee : null,
    label: label && label.length <= WORK_ITEM_LIMITS.labelChars && ONE_LINE.test(label) ? label : null,
    sort: one('sort', THEME_SORTS) ?? 'number',
  }
}

/** The query string of the themes list's `filters` (`''` without any), in a fixed order. */
export function searchOfThemeFilters(filters: ThemeFilters): string {
  const params = new URLSearchParams()
  for (const key of ['status', 'type', 'priority', 'feature', 'assignee', 'label'] as const) {
    const value = filters[key]
    if (value) params.set(key, value)
  }
  if (filters.sort !== 'number') params.set('sort', filters.sort)
  const out = params.toString()
  return out ? `?${out}` : ''
}

export function hasThemeFilters(filters: ThemeFilters): boolean {
  return Boolean(filters.status || filters.type || filters.priority || filters.feature || filters.assignee || filters.label)
}

/** `specs.themes.list`'s query for `filters`. */
export function themesQueryOf(filters: ThemeFilters): ThemesQuery {
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.feature ? { feature: filters.feature } : {}),
    ...(filters.assignee ? { assignee: filters.assignee } : {}),
    ...(filters.label ? { label: filters.label } : {}),
    ...(filters.sort !== 'number' ? { sort: filters.sort } : {}),
  }
}

/** The statuses a person sets by hand: Duplicate comes with "Mark as duplicate of", which names the other item. */
export const SETTABLE_STATUSES: readonly FeedbackStatus[] = FEEDBACK_STATUSES.filter((s) => s !== 'duplicate')

/** Whether the person may triage (status, theme, duplicates, links, themes, the form, Suggest themes). */
export function mayTriage(project: Pick<SpecProjectDetail, 'myRole'>): boolean {
  return FEEDBACK_TRIAGERS.includes(project.myRole)
}

// ── the inbox's filters ────────────────────────────────────────────────────

export interface InboxFilters {
  status: FeedbackStatus | null
  /** A theme's id, `none` (items without a theme), or null (any). */
  theme: string | null
  source: FeedbackSource | null
  /** What came in during the last so many days; null: any time. */
  days: number | null
  /** Searches title and body; a key (`FB-12`) finds that item. */
  query: string
}

export const NO_FILTERS: InboxFilters = { status: null, theme: null, source: null, days: null, query: '' }

/** The times the inbox offers. The home's number of this week opens the first (SHL-2). */
export const FEEDBACK_DAYS = [7, 30, 90] as const

const QUERY_MAX = 200

/** The filters of an address's query string; anything it does not know is left out. */
export function filtersOfSearch(search: string): InboxFilters {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const status = params.get('status')
  const theme = params.get('theme')
  const source = params.get('source')
  const days = params.get('days') ?? ''
  return {
    status: status && (FEEDBACK_STATUSES as readonly string[]).includes(status) ? (status as FeedbackStatus) : null,
    theme: theme && (theme === 'none' || UUID.test(theme)) ? theme : null,
    source: source && (FEEDBACK_SOURCES as readonly string[]).includes(source) ? (source as FeedbackSource) : null,
    days: /^[1-9]\d{0,2}$/.test(days) && Number(days) <= FEEDBACK_LIMITS.queryDays ? Number(days) : null,
    query: (params.get('q') ?? '').slice(0, QUERY_MAX),
  }
}

/** The query string of `filters` (`''` without any), in a fixed order. */
export function searchOfFilters(filters: InboxFilters): string {
  const params = new URLSearchParams()
  if (filters.status) params.set('status', filters.status)
  if (filters.theme) params.set('theme', filters.theme)
  if (filters.source) params.set('source', filters.source)
  if (filters.days) params.set('days', String(filters.days))
  if (filters.query.trim()) params.set('q', filters.query.trim())
  const out = params.toString()
  return out ? `?${out}` : ''
}

export function hasFilters(filters: InboxFilters): boolean {
  return Boolean(filters.status || filters.theme || filters.source || filters.days || filters.query.trim())
}

/** FDB-2: the list of all feedback without a filter; the plain address asks what should happen. */
export const ALL_FEEDBACK = '?view=list'
/** An event of the project that a message or a theme changed, or a new one came. */
export const isFeedbackEvent = (event: { type: string }): boolean => event.type.startsWith('feedback')
/** Whether the address asks for the list: by name, or with a filter as links of before have it. */
export const asksForList = (search: string): boolean => new URLSearchParams(search).get('view') === 'list' || hasFilters(filtersOfSearch(search))

/** `specs.feedback.list`'s query for `filters` (one page of 50, or the page after `cursor`). */
export function listQueryOf(filters: InboxFilters, cursor?: string | null, limit = 50) {
  const query = filters.query.trim()
  return {
    limit,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.theme ? { theme: filters.theme } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.days ? { days: filters.days } : {}),
    ...(query ? { query } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

export function isFeedbackKey(value: string): boolean {
  return FEEDBACK_KEY_PATTERN.test(value)
}

export function isThemeKey(value: string): boolean {
  return THEME_KEY_PATTERN.test(value)
}

// ── who sent an item ───────────────────────────────────────────────────────

type T = (key: string, values?: Record<string, unknown>) => string

/**
 * Who sent an item, in words. An outsider's name and email are in the answer only for people who may triage; without
 * them the item reads "someone outside the organisation".
 */
export function submitterWords(submitter: FeedbackSubmitter, t: T): string {
  switch (submitter.kind) {
    case 'member':
      if (submitter.deleted) return t('specs.feedback.item.deletedUser')
      return submitter.displayName ?? t('specs.feedback.item.unnamedMember')
    case 'external': {
      const name = submitter.name?.trim()
      const email = submitter.email?.trim()
      if (name && email) return t('specs.feedback.item.externalNamed', { name, email })
      if (name || email) return (name || email) as string
      return t('specs.feedback.item.external')
    }
    case 'api_token':
      return t('specs.feedback.item.viaToken', { name: submitter.displayName ?? t('specs.feedback.item.deletedUser') })
    case 'mcp_client':
      return t('specs.feedback.item.viaMcp', { client: submitter.clientName, name: submitter.displayName ?? t('specs.feedback.item.deletedUser') })
    case 'monitoring':
      return ALARM_TOOL_NAMES[submitter.tool] ?? t('specs.feedback.item.monitoring')
  }
}

// ── a refused call ─────────────────────────────────────────────────────────

export type FeedbackField = 'title' | 'body' | 'name' | 'email' | 'metadata' | 'description' | 'intro' | 'text' | 'brief'

export interface FeedbackProblem {
  key: string
  values?: Record<string, string | number>
  /** The field the sentence belongs under. */
  field?: FeedbackField
  /** A 401 or the like: the session shows what happens next. */
  silent?: boolean
  /** A 403: the person may no longer do this. */
  notAllowed?: boolean
  /** A 404: the item, theme, proposal or form is gone (or was never visible). */
  gone?: boolean
  /** Trying again may work. */
  retryable?: boolean
  /** Nothing answered a reading (`SpecsProblem`). */
  unanswered?: boolean
  /** 409 `version_conflict`: someone changed the item since it was read (the item as it is now, from the answer). */
  conflict?: boolean
  /** 409 `stale`: a proposal's item was triaged since the run. */
  stale?: boolean
  /** 409 `conflict`: somebody made or linked a work item or a spec for this theme while this person pressed Create. */
  madeMeanwhile?: boolean
}

const FIELD_RULE_KEYS: Readonly<Record<FeedbackFieldProblem['rule'], string>> = {
  required: 'specs.feedback.errors.required',
  max_chars: 'specs.feedback.errors.maxChars',
  max_bytes: 'specs.feedback.errors.maxBytes',
  control_characters: 'specs.feedback.errors.controlCharacters',
  single_line: 'specs.feedback.errors.singleLine',
  email: 'specs.feedback.errors.email',
  metadata_size: 'specs.feedback.errors.metadata',
  metadata_value: 'specs.feedback.errors.metadata',
  metadata_key: 'specs.feedback.errors.metadata',
  not_in_item: 'specs.feedback.quotes.errors.notInItem',
  agreement: 'specs.feedback.errors.agreement',
}

const FIELDS: readonly FeedbackField[] = ['title', 'body', 'name', 'email', 'metadata', 'description', 'intro', 'text', 'brief']

/** The sentence of one field's problem (`checkFeedbackFields`, or the server's 422 `invalid_feedback`). */
export function fieldProblem(problem: Pick<FeedbackFieldProblem, 'field' | 'rule' | 'max'>): FeedbackProblem {
  const name = problem.field.replace(/^body\./, '').split('.')[0] as FeedbackField
  return {
    key: FIELD_RULE_KEYS[problem.rule] ?? 'specs.feedback.errors.invalid',
    ...(problem.max !== undefined ? { values: { max: problem.max } } : {}),
    ...(FIELDS.includes(name) ? { field: name } : {}),
  }
}

/** The details of an API error (`details.current` of a 409, `details.field` of a 422). */
export function detailsOf(error: unknown): Record<string, unknown> | null {
  const details = (error as { details?: unknown } | null | undefined)?.details
  return details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : null
}

/** The first field a 400 `validation_failed` names (`details: [{ path, message }]`). */
export function refusedPath(error: unknown): string | null {
  const details = (error as { details?: unknown } | null | undefined)?.details
  const first = Array.isArray(details) ? (details[0] as { path?: unknown } | undefined) : undefined
  return typeof first?.path === 'string' ? first.path : null
}

/** The sentence of a failed feedback call. */
export function feedbackProblem(error: unknown): FeedbackProblem {
  if (isHandledBySession(error)) return { key: 'specs.feedback.errors.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'invalid_feedback') {
    const field = detailString(error, 'field')
    const rule = detailString(error, 'rule') as FeedbackFieldProblem['rule'] | undefined
    const max = detailsOf(error)?.max
    if (field && rule) return fieldProblem({ field, rule, ...(typeof max === 'number' ? { max } : {}) })
    return { key: 'specs.feedback.errors.invalid' }
  }
  if (code === 'version_conflict') return { key: 'specs.feedback.errors.versionConflict', conflict: true }
  // FB-2: a feature moved to the trash, or an assignee who lost the right to triage, since the page was read
  const path = refusedPath(error)
  if (code === 'validation_failed' && path === 'body.featureId') return { key: 'specs.feedback.theme.errors.feature', retryable: true }
  if (code === 'validation_failed' && path === 'body.assigneeId') return { key: 'specs.feedback.theme.errors.assignee', retryable: true }
  // the item it names was marked as a duplicate of this one before
  if (code === 'validation_failed' && path === 'body.duplicateOf') return { key: 'specs.feedback.item.duplicateLoop' }
  // the labels a colleague added meanwhile leave no room for these
  if (code === 'validation_failed' && path === 'body.labelsAdd') return { key: 'specs.feedback.themes.field.tooManyLabels', values: { max: FEEDBACK_LIMITS.themeLabels }, conflict: true }
  if (code === 'stale' && detailString(error, 'field') === 'brief') return { key: 'specs.feedback.themes.field.briefChanged', field: 'brief', conflict: true }
  if (code === 'stale') return { key: 'specs.feedback.proposals.errors.stale', stale: true }
  if (code === 'conflict' && (detailString(error, 'reason') ?? reasonOf(error)) === 'made_meanwhile') return { key: 'specs.feedback.theme.errors.madeMeanwhile', madeMeanwhile: true }
  if (code === 'invalid_target' && (detailString(error, 'reason') ?? reasonOf(error)) === 'no_new_items') return { key: 'specs.feedback.suggest.errors.noNewItems' }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.feedback.errors.limitReached' }
  if (code === 'rate_limited' || status === 429) return { key: 'specs.feedback.errors.rateLimited', values: { minutes: Math.max(1, Math.ceil(retryAfterOf(error, 60) / 60)) }, retryable: true }
  if (code === 'feature_disabled') return { key: 'specs.feedback.errors.disabled' }
  const p = specsProblem(error)
  return {
    key: p.key,
    ...(p.values ? { values: p.values } : {}),
    ...(p.notAllowed ? { notAllowed: true } : {}),
    ...(p.gone ? { gone: true } : {}),
    ...(p.retryable ? { retryable: true } : {}),
    ...(p.silent ? { silent: true } : {}),
    ...(p.unanswered ? { unanswered: true } : {}),
  }
}

/**
 * The sentence of a refused Suggest themes: as `feedbackProblem`, and in the agent's own words when the agent cannot
 * work at all: it has no AI connection it can use (ACC-2), or the organisation used up its day.
 */
export function suggestProblem(error: unknown): FeedbackProblem {
  const code = codeOf(error)
  return code === 'agent_not_ready' || code === 'quota_exceeded' ? agentProblem(error) : feedbackProblem(error)
}

/** The sentence of a refused quote: as `feedbackProblem`, with the item's 100 quotes for `limit_reached`. */
export function quoteProblem(error: unknown): FeedbackProblem {
  const found = feedbackProblem(error)
  return codeOf(error) === 'limit_reached' ? { ...found, key: 'specs.feedback.quotes.errors.limit' } : found
}

/** The sentence of a refused link: as `feedbackProblem`, with the 20 web addresses of an item or a theme for `limit_reached` (not the item's files). */
export function linkProblem(error: unknown): FeedbackProblem {
  const found = feedbackProblem(error)
  return codeOf(error) === 'limit_reached' ? { ...found, key: 'specs.feedback.links.errors.limit', values: { max: FEEDBACK_LIMITS.externalLinks } } : found
}

/** The sentence of a failed post of the public form (signed out: the words never name a project or a team). */
export function publicFormProblem(error: unknown): FeedbackProblem {
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'invalid_feedback') return feedbackProblem(error)
  if (code === 'feature_disabled') return { key: 'specs.feedback.form.closed', gone: true }
  if (status === 404 || code === 'not_found') return { key: 'specs.feedback.public.notFound', gone: true }
  if (code === 'unauthenticated' || status === 401) return { key: 'specs.feedback.public.signInNeeded', silent: true }
  if (code === 'csrf_invalid') return { key: 'specs.feedback.public.reload', retryable: true }
  if (code === 'rate_limited' || status === 429) return { key: 'specs.feedback.public.rateLimited', values: { minutes: Math.max(1, Math.ceil(retryAfterOf(error, 60) / 60)) } }
  if (code === 'network' || code === 'timeout') return { key: 'specs.feedback.public.offline', retryable: true }
  return { key: 'specs.feedback.public.failed', retryable: true }
}

// ── quotes (FB-1) ──────────────────────────────────────────────────────────

/** A part of an item's text: quoted (by the quotes in `quoteIds`) or not. */
export interface BodyPart {
  text: string
  start: number
  quoteIds: string[]
}

/** The item's text cut where quotes start and end, so the quoted parts can be marked (overlapping quotes too). */
export function bodyParts(body: string, quotes: readonly Pick<FeedbackQuote, 'id' | 'start' | 'end'>[]): BodyPart[] {
  const cuts = new Set<number>([0, body.length])
  for (const q of quotes) if (q.start >= 0 && q.end <= body.length && q.start < q.end) cuts.add(q.start).add(q.end)
  const points = [...cuts].sort((a, b) => a - b)
  const parts: BodyPart[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i] as number
    const end = points[i + 1] as number
    if (end <= start) continue
    const quoteIds = quotes.filter((q) => q.start <= start && q.end >= end).map((q) => q.id)
    parts.push({ text: body.slice(start, end), start, quoteIds })
  }
  return parts
}

/**
 * Where the words to quote are in the item's text: the place the person selected (`picked`) while the words are still
 * those, else the first place the typed words are (trimmed); null when the text does not hold them.
 */
export function quotePlace(body: string, words: string, picked: { start: number; end: number } | null): { text: string; start: number; end: number } | null {
  if (picked && body.slice(picked.start, picked.end) === words) return trimQuote(body, picked.start, picked.end)
  const wanted = words.trim()
  if (!wanted) return null
  const start = body.indexOf(wanted)
  return start < 0 ? null : { text: wanted, start, end: start + wanted.length }
}

// ── Suggest themes ─────────────────────────────────────────────────────────

export const GROUP_FEEDBACK_KIND = 'group_feedback'

export interface ProposalGroup {
  /** The theme's id, or the new theme's ref (`new:1`). */
  id: string
  title: string
  /** An existing theme's key (`THM-3`), null for a new one not made yet. */
  themeKey: string | null
  /** The agent's description of a new theme. */
  description: string | null
  isNew: boolean
  proposals: ThemeProposal[]
}

/**
 * The proposals by the theme they put their items in, in the order the agent gave them: an existing theme, or a new
 * one (the first accept makes it, after which its proposals carry the theme).
 */
export function groupProposals(proposals: readonly ThemeProposal[]): ProposalGroup[] {
  const groups = new Map<string, ProposalGroup>()
  // a new theme an accept made: its other proposals still name the ref, so the ref and the theme are one group
  const madeFrom = new Map<string, string>()
  for (const p of proposals) if (p.newTheme && p.theme) madeFrom.set(p.newTheme.ref, p.theme.id)
  for (const p of proposals) {
    const id = p.theme?.id ?? (p.newTheme ? (madeFrom.get(p.newTheme.ref) ?? p.newTheme.ref) : p.id)
    let group = groups.get(id)
    if (!group) {
      group = {
        id,
        title: p.theme?.title ?? p.newTheme?.title ?? '',
        themeKey: p.theme?.key ?? null,
        description: p.newTheme?.description ?? null,
        isNew: p.newTheme !== null,
        proposals: [],
      }
      groups.set(id, group)
    }
    if (!group.themeKey && p.theme) {
      group.themeKey = p.theme.key
      group.title = p.theme.title
    }
    group.proposals.push(p)
  }
  return [...groups.values()]
}

export function openProposals(proposals: readonly ThemeProposal[]): ThemeProposal[] {
  return proposals.filter((p) => p.state === 'open')
}

export interface SuggestCounts {
  /** New items the run read (at most 200). */
  items: number
  /** New items left for another run. */
  more: number
  proposals: number | null
  newThemes: number | null
  skipped: number | null
}

/** The counts of a Suggest themes job's report (`result.counts`), or null before it has one. */
export function suggestCounts(job: Pick<AgentJob, 'result'> | null | undefined): SuggestCounts | null {
  const result = job?.result
  if (!result || result.kind !== GROUP_FEEDBACK_KIND) return null
  const counts = (result as { counts?: Record<string, number> }).counts ?? {}
  const n = (k: string) => (typeof counts[k] === 'number' ? counts[k]! : null)
  return { items: n('items') ?? 0, more: n('more') ?? 0, proposals: n('proposals'), newThemes: n('newThemes'), skipped: n('skipped') }
}

/** The sentence of a Suggest themes job that ended without proposals, or null. */
export function suggestEndKey(job: Pick<AgentJob, 'status' | 'errorCode' | 'errorDetail'>): string | null {
  if (job.status === 'succeeded' || job.status === 'queued' || job.status === 'dispatched' || job.status === 'running') return null
  if (job.errorCode === 'no_verdict') return 'specs.feedback.suggest.noGrouping'
  if (job.errorCode === 'target_gone') return 'specs.feedback.suggest.noNewItems'
  return null
}
