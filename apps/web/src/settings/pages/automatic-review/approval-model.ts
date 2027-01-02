/**
 * What the cards about approving by a rule say and send (PRQ-9, docs/cloud/approval-rules.md): the words of a rule and of a record, the form that makes and changes a
 * rule, and what a refusal means. Without React.
 */
import {
  APPROVAL_CHECKS_MAX,
  APPROVAL_LINES_DEFAULT,
  APPROVAL_LINES_MAX,
  APPROVAL_PATHS_MAX,
  APPROVAL_PER_DAY_DEFAULT,
  APPROVAL_PER_DAY_MAX,
  APPROVAL_RULES_MAX,
  APPROVAL_WATCH_DAYS,
  REVIEW_AUTHORS_MAX,
  REVIEW_PATTERN_MAX_CHARS,
  type ApprovalConditions,
  type ApprovalRecord,
  type ApprovalRule,
  type ApprovalRuleState,
  type ApprovalState,
  type ApprovalWhy,
} from '@nexgile/platform-client'
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import { formatNumber } from '../../../format'
import { apart, shortName } from '../../../shell/display'
import { codeOf, reasonOf } from '../../../shell/errors'
import type { FieldProblems } from '../../components/use-checked-form'
import { settingsProblem } from '../../settings-errors'
import { linesOf, nameOfRepository, type ReviewSettingsProblem, type Say } from './review-model'

// ── a rule ──────────────────────────────────────────────────────────────────

/** So many files and folders stand in the line of a rule; the rest is a number. */
export const PATHS_SHOWN = 3

/** Something that no text holds: where the files go into the sentence. */
const HOLE = '\uE000'
export interface RuleLine {
  before: string
  paths: string[]
  after: string
}
/** "Only `docs/**`, up to 50 lines, checks green", with the files apart, so that they can stand in the letters of code. `most`: how many of them are named. */
export function ruleLine(rule: Pick<ApprovalConditions, 'paths' | 'maxLines'>, locale: string, say: Say, most: number = PATHS_SHOWN): RuleLine {
  const number = (n: number) => formatNumber(n, { locale })
  const more = rule.paths.length - most
  const paths = more > 0 ? say('web.settings.review.approvals.morePaths', { paths: HOLE, more: number(more) }) : HOLE
  const [before = '', after = ''] = say('web.settings.review.approvals.rule', { paths, count: rule.maxLines, lines: number(rule.maxLines) }).split(HOLE)
  return { before, paths: rule.paths.slice(0, most).map((p) => apart(shortName(p, 80))), after }
}
/** The same as one text, for a screen reader and a question. */
export function ruleText(rule: Pick<ApprovalConditions, 'paths' | 'maxLines'>, locale: string, say: Say): string {
  const { before, paths, after } = ruleLine(rule, locale, say)
  return `${before}${paths.join(', ')}${after}`
}

export type RuleTone = 'watches' | 'ready' | 'approves' | 'off'
/** How a rule stands now. `ready`: somebody may let it approve. */
export function ruleState({ state, watchDay, waitsFor }: Pick<ApprovalRule, 'state' | 'watchDay' | 'waitsFor'>, locale: string, say: Say): { tone: RuleTone; words: string } {
  if (state === 'approve') return { tone: 'approves', words: say('web.settings.review.approvals.state.approve') }
  if (state === 'off') return { tone: 'off', words: say('web.settings.review.approvals.state.off') }
  if (waitsFor === 'days') return { tone: 'watches', words: say('web.settings.review.approvals.state.watchDay', { day: formatNumber(watchDay, { locale }) }) }
  return { tone: waitsFor === null ? 'ready' : 'watches', words: say('web.settings.review.approvals.state.watched', { days: formatNumber(APPROVAL_WATCH_DAYS, { locale }) }) }
}

/** Whether one of the rules approved something already: then "Would have" is no head for all of them. */
export const hasApproved = (rules: readonly Pick<ApprovalRule, 'state' | 'counts'>[]): boolean => rules.some((r) => r.state === 'approve' || r.counts.approved > 0)

/** What came of a rule, and what people decided about it. `isUnderWould`: the head of the column says "Would have" already. */
export function countWords({ counts: c }: Pick<ApprovalRule, 'counts'>, isUnderWould: boolean, locale: string, say: Say): { main: string; differed: string | null } {
  const number = (n: number) => formatNumber(n, { locale })
  if (c.would + c.approved === 0) return { main: say('web.settings.review.approvals.counts.none'), differed: null }
  const what =
    c.would === 0 ? say('web.settings.review.approvals.counts.approved', { number: number(c.approved) })
    : c.approved > 0 ? say('web.settings.review.approvals.counts.both', { number: number(c.approved), would: number(c.would) })
    : say(isUnderWould ? 'web.settings.review.approvals.counts.approved' : 'web.settings.review.approvals.counts.would', { number: number(c.would) })
  const people = c.agreed > 0 ? say('web.settings.review.approvals.counts.agreed', { count: c.agreed, times: number(c.agreed) }) : c.differed === 0 ? say('web.settings.review.approvals.counts.undecided') : null
  return {
    main: people === null ? what : say('web.settings.review.approvals.counts.and', { what, people }),
    differed: c.differed > 0 ? say('web.settings.review.approvals.counts.differed', { count: c.differed, times: number(c.differed) }) : null,
  }
}

// ── the form of a rule ──────────────────────────────────────────────────────

export type RuleField = 'repositoryId' | 'paths' | 'maxLines' | 'authors' | 'checks' | 'maxPerDay'
export interface RuleForm extends Record<RuleField, string> {
  state: ApprovalRuleState
}
export const RULE_LABELS: Readonly<Record<RuleField, string>> = {
  repositoryId: 'web.settings.review.approvals.form.repository',
  paths: 'web.settings.review.approvals.form.paths',
  maxLines: 'web.settings.review.approvals.form.lines',
  authors: 'web.settings.review.approvals.form.authors',
  checks: 'web.settings.review.approvals.form.checks',
  maxPerDay: 'web.settings.review.approvals.form.perDay',
}
const CHECK_NAME_MAX = 300
const LISTS = {
  paths: { max: APPROVAL_PATHS_MAX, chars: REVIEW_PATTERN_MAX_CHARS },
  authors: { max: REVIEW_AUTHORS_MAX, chars: REVIEW_PATTERN_MAX_CHARS },
  checks: { max: APPROVAL_CHECKS_MAX, chars: CHECK_NAME_MAX },
} as const
const LIST_FIELDS = ['paths', 'authors', 'checks'] as const
const NUMBERS = { maxLines: APPROVAL_LINES_MAX, maxPerDay: APPROVAL_PER_DAY_MAX } as const
const NUMBER_FIELDS = ['maxLines', 'maxPerDay'] as const

export const newRuleForm = (repositoryId: string): RuleForm => ({ repositoryId, paths: '', maxLines: String(APPROVAL_LINES_DEFAULT), authors: '', checks: '', maxPerDay: String(APPROVAL_PER_DAY_DEFAULT), state: 'watch' })
export const ruleFormOf = (rule: ApprovalRule): RuleForm => ({
  repositoryId: rule.repository.id, paths: rule.paths.join('\n'), maxLines: String(rule.maxLines), authors: rule.authors.join('\n'), checks: rule.checks.join('\n'), maxPerDay: String(rule.maxPerDay), state: rule.state,
})

/** A whole number, as people type it; null when it is none. */
const wholeOf = (text: string): number | null => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : null)

export function ruleProblems(form: RuleForm, locale: string): FieldProblems<RuleField> {
  const problems: FieldProblems<RuleField> = {}
  const number = (n: number) => formatNumber(n, { locale })
  if (form.repositoryId === '') problems.repositoryId = { key: 'web.settings.review.approvals.form.repositoryMissing' }
  for (const field of LIST_FIELDS) {
    const { max, chars } = LISTS[field]
    const lines = linesOf(form[field])
    const long = lines.find((l) => l.length > chars)
    if (long !== undefined) problems[field] = { key: 'web.settings.review.form.lineTooLong', values: { line: shortName(long, 40), max: number(chars) } }
    else if (lines.length > max) problems[field] = { key: 'web.settings.review.form.tooMany', values: { max: number(max) } }
  }
  if (linesOf(form.paths).length === 0) problems.paths = { key: 'web.settings.review.approvals.form.pathsMissing' }
  for (const field of NUMBER_FIELDS) {
    const n = wholeOf(form[field])
    if (n === null || n < 1 || n > NUMBERS[field]) problems[field] = { key: 'web.settings.review.approvals.form.number', values: { max: number(NUMBERS[field]) } }
  }
  return problems
}

export const conditionsOfForm = (form: RuleForm): ApprovalConditions => ({
  paths: linesOf(form.paths), maxLines: wholeOf(form.maxLines) ?? 0, authors: linesOf(form.authors), checks: linesOf(form.checks), maxPerDay: wholeOf(form.maxPerDay) ?? 0,
})

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** What the person changed of the conditions: each of them begins the days of watching again. */
export function changedConditions(form: RuleForm, rule: ApprovalConditions): Partial<ApprovalConditions> {
  return Object.fromEntries(Object.entries(conditionsOfForm(form)).filter(([field, value]) => !same(value, rule[field as keyof ApprovalConditions])))
}

/** What the rule does after this is saved: with other conditions none approves, whatever was chosen before. */
export const stateOfForm = (form: RuleForm, rule: ApprovalConditions): ApprovalRuleState => (form.state === 'approve' && Object.keys(changedConditions(form, rule)).length > 0 ? 'watch' : form.state)

/** After somebody else saved: what they saved, with what this person changed on top. */
export function rebasedRuleForm(form: RuleForm, before: ApprovalRule, now: ApprovalRule): RuleForm {
  const [was, is] = [ruleFormOf(before), ruleFormOf(now)]
  return { ...is, ...Object.fromEntries(Object.entries(form).filter(([field, value]) => value !== was[field as keyof RuleForm])) }
}

// ── a record ────────────────────────────────────────────────────────────────

export const STATE_KEYS: Readonly<Record<ApprovalState, string>> = {
  waits: 'web.settings.review.approvals.record.state.waits',
  no: 'web.settings.review.approvals.record.state.no',
  would: 'web.settings.review.approvals.record.state.would',
  approving: 'web.settings.review.approvals.record.state.approving',
  approved: 'web.settings.review.approvals.record.state.approved',
  refused: 'web.settings.review.approvals.record.state.refused',
  taking: 'web.settings.review.approvals.record.state.taking',
  withdrawn: 'web.settings.review.approvals.record.state.withdrawn',
}

export const CHECK_STATE_KEYS = {
  passed: 'web.settings.review.approvals.record.checkState.passed',
  failed: 'web.settings.review.approvals.record.checkState.failed',
  pending: 'web.settings.review.approvals.record.checkState.pending',
  skipped: 'web.settings.review.approvals.record.checkState.skipped',
} as const

/** "Pull request #12 in shop-demo", in the words of its host. */
export function requestWords({ repository, number, url }: Pick<ApprovalRecord, 'repository' | 'number' | 'url'>, say: Say): string {
  const isMergeRequest = repository.provider === 'gitlab'
  const sign = url === null ? `${isMergeRequest || repository.provider === 'azure_devops' ? '!' : '#'}${number}` : requestNumber(url, number)
  return say(isMergeRequest ? 'web.settings.review.approvals.record.ofMergeRequest' : 'web.settings.review.approvals.record.of', { number: sign, name: apart(shortName(nameOfRepository(repository.fullName), 60)) })
}

/** The words for each reason; `bare`: where the platform does not say about what. */
const WHY_KEYS: Readonly<Record<ApprovalWhy, { key: string; bare?: string }>> = {
  draft: { key: 'web.settings.review.approvals.why.draft' },
  fork: { key: 'web.settings.review.approvals.why.fork' },
  own: { key: 'web.settings.review.approvals.why.own' },
  commits_unknown: { key: 'web.settings.review.approvals.why.commitsUnknown' },
  author: { key: 'web.settings.review.approvals.why.author', bare: 'web.settings.review.approvals.why.authorUnknown' },
  author_program: { key: 'web.settings.review.approvals.why.authorProgram', bare: 'web.settings.review.approvals.why.authorUnknown' },
  author_unknown: { key: 'web.settings.review.approvals.why.authorUnknown' },
  author_left: { key: 'web.settings.review.approvals.why.authorLeft', bare: 'web.settings.review.approvals.why.authorUnknown' },
  pusher: { key: 'web.settings.review.approvals.why.pusher', bare: 'web.settings.review.approvals.why.pushersUnknown' },
  pushers_unknown: { key: 'web.settings.review.approvals.why.pushersUnknown' },
  changes_requested: { key: 'web.settings.review.approvals.why.changesRequested', bare: 'web.settings.review.approvals.why.changesRequestedAny' },
  no_files: { key: 'web.settings.review.approvals.why.noFiles' },
  many_files: { key: 'web.settings.review.approvals.why.manyFiles', bare: 'web.settings.review.approvals.why.filesUnknown' },
  files_unknown: { key: 'web.settings.review.approvals.why.filesUnknown' },
  path: { key: 'web.settings.review.approvals.why.path', bare: 'web.settings.review.approvals.why.filesUnknown' },
  guarded: { key: 'web.settings.review.approvals.why.guarded', bare: 'web.settings.review.approvals.why.filesUnknown' },
  owner: { key: 'web.settings.review.approvals.why.owner', bare: 'web.settings.review.approvals.why.ownersUnreadable' },
  owners_unreadable: { key: 'web.settings.review.approvals.why.ownersUnreadable' },
  link: { key: 'web.settings.review.approvals.why.link', bare: 'web.settings.review.approvals.why.filesUnknown' },
  submodule: { key: 'web.settings.review.approvals.why.submodule', bare: 'web.settings.review.approvals.why.filesUnknown' },
  mode: { key: 'web.settings.review.approvals.why.mode', bare: 'web.settings.review.approvals.why.filesUnknown' },
  binary: { key: 'web.settings.review.approvals.why.binary', bare: 'web.settings.review.approvals.why.filesUnknown' },
  no_difference: { key: 'web.settings.review.approvals.why.noDifference', bare: 'web.settings.review.approvals.why.filesUnknown' },
  lines: { key: 'web.settings.review.approvals.why.lines', bare: 'web.settings.review.approvals.why.linesUnknown' },
  review_waits: { key: 'web.settings.review.approvals.why.reviewWaits' },
  not_reviewed: { key: 'web.settings.review.approvals.why.notReviewed' },
  not_read: { key: 'web.settings.review.approvals.why.notRead', bare: 'web.settings.review.approvals.why.notReadWhole' },
  finding: { key: 'web.settings.review.approvals.why.finding', bare: 'web.settings.review.approvals.why.findingAnywhere' },
  finding_closed: { key: 'web.settings.review.approvals.why.findingClosed' },
  no_checks: { key: 'web.settings.review.approvals.why.noChecks' },
  checks_unknown: { key: 'web.settings.review.approvals.why.checksUnknown' },
  check_missing: { key: 'web.settings.review.approvals.why.checkMissing', bare: 'web.settings.review.approvals.why.noChecks' },
  check_waits: { key: 'web.settings.review.approvals.why.checkWaits', bare: 'web.settings.review.approvals.why.noChecks' },
  check_failed: { key: 'web.settings.review.approvals.why.checkFailed', bare: 'web.settings.review.approvals.why.checkFailedAny' },
  day_full: { key: 'web.settings.review.approvals.why.dayFull' },
  other_rule: { key: 'web.settings.review.approvals.why.otherRule' },
  locked: { key: 'web.settings.review.approvals.why.locked' },
  rule_off: { key: 'web.settings.review.approvals.why.ruleOff' },
  rule_changed: { key: 'web.settings.review.approvals.why.ruleChanged' },
  switched_off: { key: 'web.settings.review.approvals.why.switchedOff' },
  taken_back: { key: 'web.settings.review.approvals.why.takenBackBy', bare: 'web.settings.review.approvals.why.takenBack' },
  not_by_rule: { key: 'web.settings.review.approvals.why.notByRule' },
  us_unknown: { key: 'web.settings.review.approvals.why.usUnknown' },
  us_person: { key: 'web.settings.review.approvals.why.usPerson', bare: 'web.settings.review.approvals.why.usUnknown' },
  host_refused: { key: 'web.settings.review.approvals.why.hostRefused' },
  right_missing: { key: 'web.settings.review.approvals.why.rightMissing' },
  host_lost: { key: 'web.settings.review.approvals.why.hostLost' },
  new_commit: { key: 'web.settings.review.approvals.why.newCommit' },
  closed: { key: 'web.settings.review.approvals.why.closed' },
}
/** These name a number, which is written as numbers are here. */
const OF_NUMBERS: ReadonlySet<ApprovalWhy> = new Set(['lines', 'many_files'])

/** Why it was not approved, or not any more. Null: there is nothing to say. `host`: the name of the code host. */
export function whyWords(r: Pick<ApprovalRecord, 'why' | 'about' | 'takenBy'>, host: string, locale: string, say: Say): string | null {
  if (r.why === null) return null
  // a platform that is newer than this page may name another one
  const words = Object.hasOwn(WHY_KEYS, r.why) ? WHY_KEYS[r.why] : null
  if (!words) return null
  const about = r.why === 'taken_back' ? (r.takenBy?.name ?? null) : r.about
  if (about === null && words.bare) return say(words.bare, { host })
  if (about !== null && OF_NUMBERS.has(r.why)) {
    const n = Number(about)
    return Number.isInteger(n) ? say(words.key, { count: n, number: formatNumber(n, { locale }) }) : say(words.bare!, { host })
  }
  return say(words.key, { about: apart(shortName(about ?? '', 120)), host })
}

const DECIDED_KEYS = {
  merged: 'web.settings.review.approvals.decided.merged',
  closed: 'web.settings.review.approvals.decided.closed',
  changes_requested: 'web.settings.review.approvals.decided.changesRequested',
  taken_back: 'web.settings.review.approvals.decided.takenBack',
} as const
/** What people did with the pull request. Null: nobody decided yet. */
export function decidedWords(r: Pick<ApprovalRecord, 'decidedHow' | 'isOld' | 'why'>, say: Say): string | null {
  // the reason says it already
  if (r.decidedHow === 'taken_back' && r.why === 'taken_back') return null
  if (r.decidedHow !== null) return Object.hasOwn(DECIDED_KEYS, r.decidedHow) ? say(DECIDED_KEYS[r.decidedHow]) : null
  return r.isOld && r.why !== 'new_commit' ? say('web.settings.review.approvals.decided.old') : null
}

// ── the address ─────────────────────────────────────────────────────────────

/** `?approval=<repository>:<number>`, as the approval at the code host links to its record. */
export function askedRecord(text: string): { repositoryId: string; number: number } | null {
  const m = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):([1-9]\d{0,8})$/i.exec(text)
  return m ? { repositoryId: m[1]!.toLowerCase(), number: Number(m[2]) } : null
}

// ── refusals ────────────────────────────────────────────────────────────────

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'web.settings.review.approvals.refused.changed',
  locked: 'web.settings.review.approvals.refused.locked',
  still_watching: 'web.settings.review.approvals.refused.watching',
  rule_exists: 'web.settings.review.approvals.refused.exists',
  too_many_rules: 'web.settings.review.approvals.refused.tooMany',
  not_standing: 'web.settings.review.approvals.refused.notStanding',
  host_not_supported: 'web.settings.review.refused.host',
}
/** The words for a refused change of a rule, of the lock or of an approval. */
export function approvalProblem(error: unknown): ReviewSettingsProblem {
  if (codeOf(error) === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]!, reason, values: { days: APPROVAL_WATCH_DAYS, max: APPROVAL_RULES_MAX } }
  }
  if (codeOf(error) === 'not_found') return { key: 'web.settings.review.approvals.refused.gone', reason: 'gone' }
  return settingsProblem(error)
}
