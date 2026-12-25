/** The words and rules of the standards' pages (DSI-2), with no React. */
import {
  AGENT_JOB_ERRORS,
  STANDARDS_API_LIMITS,
  type DesignStandardRow,
  type DesignStandards,
  type StandardException,
  type StandardPerson,
  type StandardsFileProblem,
  type StandardVerdictName,
} from '@nexgile/platform-client'
import { codeOf, detailString, invalidFields, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { designDocPath, specPath } from '../paths'
import { typedNumber } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The page of a design, open at its Standards tab; null for a document that has no page of its own. */
export function designHref(orgSlug: string, projectKey: string, design: { kind: 'design' | 'system_design'; name: string | null; specSlug: string | null }): string | null {
  const path = design.kind === 'design' && design.specSlug ? specPath(orgSlug, projectKey, design.specSlug, 'design') : design.name ? designDocPath(orgSlug, projectKey, design.name) : null
  return path && `${path}?panel=standards`
}

export const LEVEL_KEYS = { must: 'specs.standards.level.must', should: 'specs.standards.level.should' } as const

export const VERDICT_KEYS: Readonly<Record<StandardVerdictName, string>> = {
  breaks: 'specs.standards.verdict.breaks',
  unclear: 'specs.standards.verdict.unclear',
  keeps: 'specs.standards.verdict.keeps',
  not_applicable: 'specs.standards.verdict.notApplicable',
}

export const EXCEPTION_STATE_KEYS: Readonly<Record<StandardException['state'], string>> = {
  requested: 'specs.standards.exception.state.requested',
  approved: 'specs.standards.exception.state.approved',
  rejected: 'specs.standards.exception.state.rejected',
  withdrawn: 'specs.standards.exception.state.withdrawn',
  ended: 'specs.standards.exception.state.ended',
}

export const FILE_PROBLEM_KEYS: Readonly<Record<StandardsFileProblem['code'], string>> = {
  no_text: 'specs.standards.file.problem.noText',
  no_rules: 'specs.standards.file.problem.noRules',
  duplicate_number: 'specs.standards.file.problem.duplicateNumber',
  heading_rules: 'specs.standards.file.problem.headingRules',
  too_many_rules: 'specs.standards.file.problem.tooManyRules',
  too_long: 'specs.standards.file.problem.tooLong',
}

/** Who decides about a rule's exceptions, in words: its owner, or the organisation's Owners and Admins. */
export function ownerWords(owner: StandardPerson | null, t: (key: string) => string): string {
  if (!owner) return t('specs.standards.rule.noOwner')
  return owner.displayName ?? t('specs.members.unnamed')
}

// ── a design's rows ─────────────────────────────────────────────────────────

export interface DesignGroups {
  /** Broken without an exception: musts before shoulds. */
  breaks: DesignStandardRow[]
  unclear: DesignStandardRow[]
  excepted: DesignStandardRow[]
  keeps: DesignStandardRow[]
  notApplicable: DesignStandardRow[]
  unchecked: DesignStandardRow[]
}

export const GROUP_KEYS: Readonly<Record<keyof DesignGroups, string>> = {
  breaks: 'specs.standards.panel.group.breaks',
  unclear: 'specs.standards.panel.group.unclear',
  excepted: 'specs.standards.panel.group.excepted',
  keeps: 'specs.standards.panel.group.keeps',
  notApplicable: 'specs.standards.panel.group.notApplicable',
  unchecked: 'specs.standards.panel.group.unchecked',
}

/** The panel's groups; the server's order (by file and number) stays within each. */
export function designGroups(rows: readonly DesignStandardRow[]): DesignGroups {
  const breaks = rows.filter((r) => r.verdict === 'breaks' && !r.exception)
  return {
    breaks: [...breaks.filter((r) => r.rule.level === 'must'), ...breaks.filter((r) => r.rule.level === 'should')],
    unclear: rows.filter((r) => r.verdict === 'unclear'),
    excepted: rows.filter((r) => r.verdict === 'breaks' && r.exception),
    keeps: rows.filter((r) => r.verdict === 'keeps'),
    notApplicable: rows.filter((r) => r.verdict === 'not_applicable'),
    unchecked: rows.filter((r) => r.verdict === null),
  }
}

/** Whether a design has something to show: its organisation checks designs and a rule is for its project. */
export function standardsShown(value: DesignStandards | null): boolean {
  return value !== null && value.state !== 'off' && value.state !== 'no_rules'
}

/** Why the last check gave no answer, as a sentence (an agent job's error code). */
export function failureKey(reason: string | null): string {
  return reason && Object.hasOwn(AGENT_JOB_ERRORS, reason) ? AGENT_JOB_ERRORS[reason as keyof typeof AGENT_JOB_ERRORS] : AGENT_JOB_ERRORS.turn_failed
}

// ── days ────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000

/** A day in UTC, `2027-03-31`: exceptions begin and end at midnight UTC. */
export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

export function latestUntil(now: number): string {
  return utcDay(now + STANDARDS_API_LIMITS.exceptionDays * DAY_MS)
}

/** The day the ask dialog proposes: three months from now. */
export function proposedUntil(now: number): string {
  return utcDay(now + 90 * DAY_MS)
}

export type DayFault = 'missing' | 'past' | 'far' | null

export function dayFault(value: string, now: number): DayFault {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) return 'missing'
  if (value < utcDay(now)) return 'past'
  return value > latestUntil(now) ? 'far' : null
}

export const DAY_FAULT_KEYS: Readonly<Record<Exclude<DayFault, null>, string>> = {
  missing: 'specs.standards.ask.untilMissing',
  past: 'specs.standards.ask.untilPast',
  far: 'specs.standards.ask.untilFar',
}

// ── kinds of project ────────────────────────────────────────────────────────

/** `kinds` with `name` added, or null when it is empty, too many, or there already in any case. */
export function withKind(kinds: readonly string[], name: string): string[] | null {
  const kind = name.trim()
  if (kind === '' || kinds.length >= STANDARDS_API_LIMITS.kinds || kinds.some((k) => k.toLowerCase() === kind.toLowerCase())) return null
  return [...kinds, kind]
}

/** A cost limit as typed, or null when it is not one the server takes. */
export function costOf(typed: string): number | null {
  const text = typedNumber(typed).replace(',', '.')
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(text)) return null
  const value = Number(text)
  return value >= STANDARDS_API_LIMITS.dailyCostMin && value <= STANDARDS_API_LIMITS.dailyCostMax ? value : null
}

// ── refusals ────────────────────────────────────────────────────────────────

export interface StandardsProblem extends SpecsProblem {
  /** Somebody else changed what is shown: the page reads it again. */
  changed?: boolean
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  standards_off: 'specs.standards.errors.off',
  empty_design: 'specs.standards.errors.emptyDesign',
  already_added: 'specs.standards.errors.alreadyAdded',
  file_restricted: 'specs.standards.errors.fileRestricted',
  kind_in_use: 'specs.standards.errors.kindInUse',
  already_requested: 'specs.standards.errors.alreadyRequested',
  decided: 'specs.standards.errors.decided',
  past: 'specs.standards.errors.past',
}

const FIELD_KEYS: Readonly<Record<string, string>> = {
  ownerId: 'specs.standards.errors.owner',
  fileId: 'specs.standards.errors.file',
  kinds: 'specs.standards.errors.kinds',
  ruleId: 'specs.standards.errors.rule',
  documentId: 'specs.standards.errors.design',
  until: 'specs.standards.ask.untilMissing',
}

export function standardsProblem(error: unknown): StandardsProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.standards.errors.changed', changed: true }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(REASON_KEYS, reason)) return { key: REASON_KEYS[reason]!, changed: reason === 'decided' || reason === 'already_added' || reason === 'already_requested' }
  }
  if (code === 'limit_reached') {
    return detailString(error, 'limit') === 'standards_files' ? { key: 'specs.standards.errors.filesFull', values: { max: STANDARDS_API_LIMITS.files } } : { key: 'specs.standards.errors.exceptionsFull', values: { max: STANDARDS_API_LIMITS.exceptionsPerProject } }
  }
  if (code === 'validation_failed') {
    const field = invalidFields(error).map((f) => f.split('.')[0]!).find((f) => Object.hasOwn(FIELD_KEYS, f))
    if (field) return { key: FIELD_KEYS[field]! }
  }
  return specsProblem(error)
}

/** Why a check did not start: the standards' own limit and reasons, else what every agent job says. */
export function checkProblem(error: unknown): StandardsProblem {
  const code = codeOf(error)
  if (code === 'quota_exceeded' && detailString(error, 'limitKey') === 'specs.standards.daily_cost') return { key: 'specs.standards.errors.dailyCost' }
  if (code === 'conflict' && Object.hasOwn(REASON_KEYS, reasonOf(error) ?? '')) return standardsProblem(error)
  return agentProblem(error)
}
