/**
 * What Settings, Git, Automatic review says and sends (PRQ-2, docs/cloud/automatic-review.md): the words of a repository's setting, the form that changes
 * it, the numbers of a month, and what a refusal means. Without React.
 */
import {
  REVIEW_AUTHORS_MAX,
  REVIEW_BRANCHES_MAX,
  REVIEW_LIMIT_MAX_USD,
  REVIEW_LIMIT_MIN_USD,
  REVIEW_PATHS_MAX,
  REVIEW_PATTERN_MAX_CHARS,
  type FindingSeverity,
  type ReviewNumbers,
  type ReviewOverviewRepository,
  type ReviewRepositoryBody,
  type ReviewSettings,
} from '@nexgile/platform-client'
import { amountOf } from '../../../budgets/model'
import { collator, formatDollars, formatLanguageName, formatList, formatNumber } from '../../../format'
import { apart, shortName } from '../../../shell/display'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import type { FieldProblems } from '../../components/use-checked-form'
import type { FieldProblem } from '../secret-rules'
import { holdsWords } from '../../../shell/find-words'

export type Say = (key: string, values?: Record<string, string | number>) => string

// ── a repository and its setting ────────────────────────────────────────────

/** "shop-demo" of "acme/shop-demo": what people call it; the rest stands below. */
export const nameOfRepository = (fullName: string): string => apart(fullName.slice(fullName.lastIndexOf('/') + 1) || fullName)
export const folderOfRepository = (fullName: string): string => fullName.slice(0, Math.max(0, fullName.lastIndexOf('/')))

const CLOUDS: Readonly<Record<string, string>> = { gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }
const hostAt = (url: string | null | undefined): string | null => (url && URL.canParse(url) ? new URL(url).host : null)
/** A GitLab or a Bitbucket that somebody runs for themselves. */
export const isOwnServer = ({ provider, url }: { provider: string; url?: string | null }): boolean => Object.hasOwn(CLOUDS, provider) && hostAt(url) !== null && hostAt(url) !== CLOUDS[provider]
/** Bitbucket Cloud keeps the commits of a fork in the fork: there is nothing to choose. */
export const hasForks = (r: Pick<ReviewOverviewRepository, 'provider' | 'url'>): boolean => r.provider !== 'bitbucket' || isOwnServer(r)

/** What stops a merge, which each host has its own switch for. */
const HOLDS_KEYS: Readonly<Record<string, string>> = { gitlab: 'web.settings.review.form.holdsHintGitLab', azure_devops: 'web.settings.review.form.holdsHintAzure', bitbucket: 'web.settings.review.form.holdsHintBitbucket' }
export const holdsKey = (provider: string): string => (Object.hasOwn(HOLDS_KEYS, provider) ? HOLDS_KEYS[provider]! : 'web.settings.review.form.holdsHint')

const MISSING_KEYS = { read: 'web.settings.review.missing.read', comments: 'web.settings.review.missing.comments', status: 'web.settings.review.missing.status' } as const
/** What the relay of the connection refused (`review/hosts/connected.ts` of the platform). */
const RELAY_KEYS: Readonly<Record<string, string>> = {
  'relay:repository_not_listed': 'web.settings.review.missing.relayRepository',
  'relay:push_not_allowed': 'web.settings.review.missing.relayPush',
  'relay:request_not_allowed': 'web.settings.review.missing.relayVersion',
}
/** What the connection may not do that a review needs. `right`: as the host names it. */
export const missingKey = ({ right, for: what }: NonNullable<ReviewOverviewRepository['missingRight']>): string => (Object.hasOwn(RELAY_KEYS, right) ? RELAY_KEYS[right]! : MISSING_KEYS[what])

export const STRICTNESS_KEYS: Readonly<Record<FindingSeverity, { short: string; long: string; hint: string }>> = {
  must: { short: 'web.settings.review.strict.must', long: 'web.settings.review.form.strict.must', hint: 'web.settings.review.form.strict.mustHint' },
  should: { short: 'web.settings.review.strict.should', long: 'web.settings.review.form.strict.should', hint: 'web.settings.review.form.strict.shouldHint' },
  note: { short: 'web.settings.review.strict.note', long: 'web.settings.review.form.strict.note', hint: 'web.settings.review.form.strict.noteHint' },
}

/** So many names stand in a cell; the rest is a number. */
const NAMES_SHOWN = 2
const few = (names: readonly string[], locale: string, say: Say): string => {
  const shown = names.slice(0, NAMES_SHOWN).map((n) => apart(shortName(n, 40)))
  return names.length > NAMES_SHOWN ? say('web.settings.review.when.more', { names: shown.join(', '), more: formatNumber(names.length - NAMES_SHOWN, { locale }) }) : formatList(shown, { locale, type: 'disjunction' })
}

/** When a pull request is reviewed: one short sentence, and what it leaves out. */
export function whenWords(s: ReviewSettings, locale: string, say: Say): { main: string; more: string[] } {
  if (!s.isOn) return { main: say('web.settings.review.when.off'), more: [] }
  return {
    main: say(s.drafts ? 'web.settings.review.when.each' : 'web.settings.review.when.noDrafts'),
    more: [
      ...(s.branches.length > 0 ? [say('web.settings.review.when.branches', { names: few(s.branches, locale, say) })] : []),
      ...(s.authors.length > 0 ? [say('web.settings.review.when.authors', { names: few(s.authors, locale, say) })] : []),
      ...(s.authorsNot.length > 0 ? [say('web.settings.review.when.authorsNot', { names: few(s.authorsNot, locale, say) })] : []),
      ...(s.pathsNot.length > 0 ? [say('web.settings.review.when.pathsNot', { count: s.pathsNot.length, number: formatNumber(s.pathsNot.length, { locale }) })] : []),
      ...(s.forks ? [say('web.settings.review.when.forks')] : []),
    ],
  }
}

export const isMatch = (r: Pick<ReviewOverviewRepository, 'fullName'>, text: string): boolean => holdsWords(text, r.fullName)

// ── the form ────────────────────────────────────────────────────────────────

export type ReviewField = 'branches' | 'authors' | 'authorsNot' | 'pathsNot' | 'limitPrUsd' | 'limitDayUsd' | 'limitMonthUsd'
export interface ReviewForm extends Record<ReviewField, string> {
  isOn: boolean
  drafts: boolean
  forks: boolean
  strictness: FindingSeverity
  /** '': that of the pull request. */
  language: string
  holdsMerge: boolean
}

const LISTS = { branches: REVIEW_BRANCHES_MAX, authors: REVIEW_AUTHORS_MAX, authorsNot: REVIEW_AUTHORS_MAX, pathsNot: REVIEW_PATHS_MAX } as const
const AMOUNTS = ['limitPrUsd', 'limitDayUsd', 'limitMonthUsd'] as const
type ListField = keyof typeof LISTS
const LIST_FIELDS = Object.keys(LISTS) as ListField[]

export const LABEL_KEYS: Readonly<Record<ReviewField, string>> = {
  branches: 'web.settings.review.form.branches',
  authors: 'web.settings.review.form.authors',
  authorsNot: 'web.settings.review.form.authorsNot',
  pathsNot: 'web.settings.review.form.pathsNot',
  limitPrUsd: 'web.settings.review.form.limitPr',
  limitDayUsd: 'web.settings.review.form.limitDay',
  limitMonthUsd: 'web.settings.review.form.limitMonth',
}

/** The names of a field, one on each line; what stands there twice counts once. */
export const linesOf = (text: string): string[] => [...new Set(text.split(/[\r\n\u2028\u2029]+/).map((l) => l.trim()).filter((l) => l !== ''))]
const amountText = (usd: number | null): string => (usd === null ? '' : String(usd))

export const formOf = (s: ReviewSettings): ReviewForm => ({
  isOn: s.isOn, drafts: s.drafts, forks: s.forks, strictness: s.strictness, language: s.language ?? '', holdsMerge: s.holdsMerge,
  branches: s.branches.join('\n'), authors: s.authors.join('\n'), authorsNot: s.authorsNot.join('\n'), pathsNot: s.pathsNot.join('\n'),
  limitPrUsd: amountText(s.limitPrUsd), limitDayUsd: amountText(s.limitDayUsd), limitMonthUsd: amountText(s.limitMonthUsd),
})

export function formProblems(form: ReviewForm, locale: string): FieldProblems<ReviewField> {
  const problems: FieldProblems<ReviewField> = {}
  for (const field of LIST_FIELDS) {
    const lines = linesOf(form[field])
    const long = lines.find((l) => l.length > REVIEW_PATTERN_MAX_CHARS)
    if (long !== undefined) problems[field] = { key: 'web.settings.review.form.lineTooLong', values: { line: shortName(long, 40), max: formatNumber(REVIEW_PATTERN_MAX_CHARS, { locale }) } }
    else if (lines.length > LISTS[field]) problems[field] = { key: 'web.settings.review.form.tooMany', values: { max: formatNumber(LISTS[field], { locale }) } }
  }
  for (const field of AMOUNTS) {
    if (form[field].trim() === '') continue
    const usd = amountOf(form[field])
    if (usd === null) problems[field] = { key: 'web.settings.review.form.amountWrong' }
    else if (usd < REVIEW_LIMIT_MIN_USD || usd > REVIEW_LIMIT_MAX_USD) problems[field] = { key: 'web.settings.review.form.amountRange', values: { min: formatDollars(REVIEW_LIMIT_MIN_USD, { locale }), max: formatDollars(REVIEW_LIMIT_MAX_USD, { locale, short: true }) } }
  }
  return problems
}

/** The whole setting, as the person sees it in the form. `version`: of the setting that the form began with. */
export const bodyOf = (form: ReviewForm, version: number): ReviewRepositoryBody => ({
  isOn: form.isOn, drafts: form.drafts, forks: form.forks, strictness: form.strictness, language: form.language === '' ? null : form.language, holdsMerge: form.holdsMerge,
  branches: linesOf(form.branches), authors: linesOf(form.authors), authorsNot: linesOf(form.authorsNot), pathsNot: linesOf(form.pathsNot),
  limitPrUsd: amountOf(form.limitPrUsd), limitDayUsd: amountOf(form.limitDayUsd), limitMonthUsd: amountOf(form.limitMonthUsd), version,
})

/** After somebody else saved: what they saved, with what this person changed on top. */
export function rebasedForm(form: ReviewForm, before: ReviewSettings, now: ReviewSettings): ReviewForm {
  const [was, is] = [formOf(before), formOf(now)]
  const mine = Object.entries(form).filter(([field, value]) => value !== was[field as keyof ReviewForm])
  return { ...is, ...Object.fromEntries(mine) }
}

/** The languages that the list offers; one that somebody set through the interface for programs stands there too. */
const LANGUAGES = ['ar', 'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant']
export function languageChoices(chosen: string, locale: string): Array<{ code: string; name: string }> {
  const codes = chosen === '' || LANGUAGES.includes(chosen) ? LANGUAGES : [...LANGUAGES, chosen]
  const { compare } = collator(locale)
  return codes.map((code) => ({ code, name: formatLanguageName(code, { locale }) })).sort((a, b) => compare(a.name, b.name))
}

// ── the numbers ─────────────────────────────────────────────────────────────

export interface MonthSums extends ReviewNumbers {
  /** Repositories in which a pull request was reviewed. */
  repositories: number
  found: number
}

const NOTHING: MonthSums = { pullRequests: 0, must: 0, should: 0, note: 0, solved: 0, closed: 0, mustSolved: 0, costUsd: 0, repositories: 0, found: 0 }

export function monthSums(repositories: ReadonlyArray<Pick<ReviewOverviewRepository, 'numbers'>>): MonthSums {
  return repositories.reduce<MonthSums>((sums, { numbers: n }) => ({
    pullRequests: sums.pullRequests + n.pullRequests, must: sums.must + n.must, should: sums.should + n.should, note: sums.note + n.note, solved: sums.solved + n.solved, closed: sums.closed + n.closed,
    mustSolved: sums.mustSolved + n.mustSolved, costUsd: sums.costUsd + n.costUsd, repositories: sums.repositories + (n.pullRequests > 0 ? 1 : 0), found: sums.found + n.must + n.should + n.note,
  }), NOTHING)
}

export const hasNumbers = ({ numbers: n }: Pick<ReviewOverviewRepository, 'numbers'>): boolean => n.pullRequests > 0 || n.must + n.should + n.note > 0 || n.costUsd > 0

/** How much of what was found people closed as no problem, in whole percent. Something is never said to be nothing. */
export function closedPercent({ closed, found }: Pick<MonthSums, 'closed' | 'found'>): number {
  if (found === 0 || closed === 0) return 0
  return Math.max(1, Math.round((closed / found) * 100))
}

export const monthAt = (now: number): string => new Date(now).toISOString().slice(0, 7)

function monthBefore(month: string, back: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 - back
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
}

/** Reviews are kept for a year and some days, so there are never more months than these. */
const MONTHS_MAX = 14

/** The months that can be shown, the newest first. */
export function monthsSince(since: string | null, now: string, chosen: string): string[] {
  const months = Array.from({ length: MONTHS_MAX }, (_, i) => monthBefore(now, i)).filter((m) => m === now || (since !== null && m >= since))
  return months.includes(chosen) ? months : [...months, chosen].sort().reverse()
}

export type FileRange = 'month' | 'year'
/** What a saved table holds: the month that is shown, or that one and the eleven before it. */
export const fileMonths = (range: FileRange, month: string): { from: string; to: string } => ({ from: range === 'month' ? month : monthBefore(month, 11), to: month })
export const fileName = (slug: string, { from, to }: { from: string; to: string }): string => `${slug}-reviews-${from === to ? from : `${from}-${to}`}.csv`

// ── what was left out ───────────────────────────────────────────────────────

const MISSED_KEYS: Readonly<Record<string, string>> = {
  pr_cost_limit: 'web.settings.review.missed.why.pullRequest',
  repository_day_limit: 'web.settings.review.missed.why.day',
  repository_month_limit: 'web.settings.review.missed.why.month',
  cost_limit: 'web.settings.review.missed.why.one',
  day_cost_limit: 'web.settings.review.missed.why.agentsDay',
  budget_ended: 'web.settings.review.missed.why.budget',
  no_ai_connection: 'web.settings.review.missed.why.noModel',
}
export const missedKey = (reason: string): string => (Object.hasOwn(MISSED_KEYS, reason) ? MISSED_KEYS[reason]! : 'web.settings.review.missed.why.other')

// ── refusals ────────────────────────────────────────────────────────────────

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'web.settings.review.refused.changed',
  host_not_supported: 'web.settings.review.refused.host',
  asked: 'web.settings.review.refused.asked',
  decided: 'web.settings.review.refused.decided',
  access_lost: 'web.settings.review.refused.access',
  unavailable: 'web.settings.review.refused.away',
  branch_moved: 'web.settings.review.refused.moved',
  branch_taken: 'web.settings.review.refused.taken',
  no_branch: 'web.settings.review.refused.noBranch',
  no_file: 'web.settings.review.refused.noFile',
  not_text: 'web.settings.review.refused.notText',
  too_large: 'web.settings.review.refused.tooLarge',
}

export interface ReviewSettingsProblem extends SettingsProblem {
  reason?: string
  /** The pull request that has the line already. */
  url?: string
  fieldProblems?: Partial<Record<ReviewField, FieldProblem>>
}

/** The words for a refused change of this page. */
export function reviewSettingsProblem(error: unknown): ReviewSettingsProblem {
  if (codeOf(error) === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(REFUSED_KEYS, reason)) {
      const url = detailString(error, 'url')
      return { key: REFUSED_KEYS[reason]!, reason, ...(url ? { url } : {}) }
    }
  }
  return settingsProblem(error)
}
