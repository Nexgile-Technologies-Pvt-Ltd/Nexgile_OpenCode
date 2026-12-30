/**
 * What came of a label that asks for the agent on a work item (CWK-6, docs/specs/automations.md#build-it), in sentences: what an
 * item waits for, why nothing started and what to do about it. The comment that the automation writes on the item says the same.
 */
import { trackerName, type CloudRun, type LabelStart, type LabelStartMissing, type LabelStartWait } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../../format'
import { dollars } from './run-model'

type T = (key: string, values?: Record<string, unknown>) => string

const WAITS: Readonly<Record<LabelStartWait, string>> = {
  hours: 'specs.cloudRun.label.waits.hours',
  at_once: 'specs.cloudRun.label.waits.atOnce',
  day_items: 'specs.cloudRun.label.waits.dayItems',
  day_cost: 'specs.cloudRun.label.waits.dayCost',
  month_cost: 'specs.cloudRun.label.waits.monthCost',
  org_hour: 'specs.cloudRun.label.waits.orgHour',
  org_runs: 'specs.cloudRun.label.waits.orgRuns',
  org_paused: 'specs.cloudRun.label.waits.orgPaused',
  paused: 'specs.cloudRun.label.waits.paused',
  off: 'specs.cloudRun.label.waits.off',
}

const MISSING: Readonly<Record<LabelStartMissing, string>> = {
  closed: 'specs.cloudRun.label.missing.closed',
  epic: 'specs.cloudRun.label.missing.epic',
  criteria: 'specs.cloudRun.label.missing.criteria',
  waits_for: 'specs.cloudRun.label.missing.waitsFor',
  repository: 'specs.cloudRun.label.missing.repository',
  repository_archived: 'specs.cloudRun.label.missing.repositoryArchived',
  which_repository: 'specs.cloudRun.label.missing.whichRepository',
  workspace: 'specs.cloudRun.label.missing.workspace',
  run_active: 'specs.cloudRun.label.missing.runActive',
}

const ROLES = { owner: 'specs.cloudRun.label.role.owner', admin: 'specs.cloudRun.label.role.admin', editor: 'specs.cloudRun.label.role.editor' } as const

/**
 * Whether the item shows its last label: while it waits, for the moment between the label and its run, and after it started nothing,
 * until a run is made. The box of the run says the rest.
 */
export function showsLabelStart(start: LabelStart | null, runs: ReadonlyArray<Pick<CloudRun, 'id' | 'createdAt'>>): start is LabelStart {
  if (!start) return false
  if (start.state === 'waiting') return true
  if (start.state === 'running') return start.runId === null
  return start.state === 'refused' && !runs.some((run) => run.createdAt > start.askedAt)
}

/** What it waits for, and for whom: a sentence each. */
export function waitWords(start: LabelStart, t: T, locale: string): string[] {
  const at = start.roomAt ? formatDateTime(start.roomAt, { locale }) : null
  const ofMoney = start.waitsFor === 'day_cost' || start.waitsFor === 'month_cost'
  const number = (n: number): string => (ofMoney ? dollars(n, locale) : formatNumber(n))
  const out: string[] = []
  if (start.waitsFor) out.push(t(WAITS[start.waitsFor], { name: start.automationName }))
  if (start.limit) out.push(t('specs.cloudRun.label.used', { used: number(start.limit.used), max: number(start.limit.max) }))
  if (at) out.push(t('specs.cloudRun.label.roomAt', { time: at }))
  if (start.before > 0) out.push(t('specs.cloudRun.label.before', { count: start.before }))
  return out
}

/** Whether it stays as it is until somebody turns something on again. */
export const goesOnBySomebody = (start: Pick<LabelStart, 'waitsFor'>): boolean => start.waitsFor === 'off' || start.waitsFor === 'paused' || start.waitsFor === 'org_paused'

/** Why nothing started. */
export function refusalWords(start: LabelStart, t: T): string {
  const tracker = start.askedIn ? trackerName(start.askedIn) : ''
  switch (start.refusal) {
    case 'not_allowed': {
      const who = start.mayStart ? [...start.mayStart.roles.map((r) => t(ROLES[r])), ...start.mayStart.people] : []
      return who.length > 0 ? t('specs.cloudRun.label.refused.notAllowed', { who: formatList(who, { type: 'disjunction' }) }) : t('specs.cloudRun.label.refused.nobody')
    }
    case 'not_a_person':
      return t('specs.cloudRun.label.refused.notAPerson')
    case 'not_linked':
      return t('specs.cloudRun.label.refused.notLinked', { tracker })
    case 'not_known':
      return t('specs.cloudRun.label.refused.notKnown', { tracker })
    case 'not_ready':
      return t('specs.cloudRun.label.refused.notReady')
    default:
      return t('specs.cloudRun.label.refused.notStarted', { name: start.automationName })
  }
}

/** What the item lacks, a sentence for each. */
export const missingWords = (start: LabelStart, t: T): Array<{ what: LabelStartMissing; words: string }> =>
  start.missing.map((m) => ({ what: m.what, words: t(MISSING[m.what], { names: formatList(m.names), count: m.names.length }) }))
