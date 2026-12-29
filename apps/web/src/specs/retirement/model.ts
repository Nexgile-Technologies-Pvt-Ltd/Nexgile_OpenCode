/** IMP-11: the words of a plan to retire a feature, what its form still misses, and what is sent. */
import {
  RETIREMENT_LIMITS as L,
  type ChangeRetirementBody,
  type FeatureRetirement,
  type PlanRetirementBody,
  type RetirementCode,
  type RetirementPart,
  type RetirementPlan,
  type RetirementWorkDecision,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, invalidFields, reasonOf } from '../../shell/errors'
import { CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { featureProblem } from '../features/model'
import type { SpecsProblem } from '../specs-errors'

export type RetirementProblem = SpecsProblem & { /** What the page shows is no longer what is there: it reads again. */ stale?: boolean }
export interface Words {
  key: string
  values?: Record<string, string>
}

export const PART_KEYS = {
  code: 'specs.retirement.part.code',
  flags: 'specs.retirement.part.flags',
  data: 'specs.retirement.part.data',
  documentation: 'specs.retirement.part.documentation',
  tests: 'specs.retirement.part.tests',
  contracts: 'specs.retirement.part.contracts',
} as const satisfies Record<RetirementPart, string>

export const DECISION_KEYS = { goes_on: 'specs.retirement.work.goesOn', stops: 'specs.retirement.work.stops' } as const satisfies Record<RetirementWorkDecision, string>

const REASON_KEYS: Readonly<Record<string, string>> = {
  retirement_planned: 'specs.retirement.errors.planned',
  retirement_changed: 'specs.retirement.errors.changed',
  retirement_state: 'specs.retirement.errors.state',
}
const FIELD_KEYS: Readonly<Record<string, string>> = {
  approverId: 'specs.retirement.errors.approver',
  replacedById: 'specs.retirement.errors.replacement',
  retireOn: 'specs.retirement.fault.dayPast',
}

export function retirementProblem(error: unknown): RetirementProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASON_KEYS, reason)) return { key: REASON_KEYS[reason]!, stale: true }
  if (reason === 'retirement_own') return { key: 'specs.retirement.errors.own' }
  const field = invalidFields(error).find((f) => Object.hasOwn(FIELD_KEYS, f))
  if (field) return { key: FIELD_KEYS[field]!, stale: true }
  const code = codeOf(error)
  if (code === 'version_conflict') return CHANGED_MEANWHILE
  if (code === 'feature_disabled') return { key: 'specs.retirement.errors.off', stale: true }
  if (code === 'not_found') return { key: 'specs.retirement.errors.gone', stale: true, gone: true }
  if (code === 'forbidden') return { key: 'specs.retirement.errors.notAllowed', stale: true, notAllowed: true }
  // also the limit of features, which one that comes back needs room under
  return featureProblem(error)
}

/** Which plan the feature has, and where it stands: what was said about it holds until this changes. */
export const planStand = (answer: Pick<FeatureRetirement, 'plan'>): string => (answer.plan ? `${answer.plan.id} ${answer.plan.state}` : '')

// ── the form ────────────────────────────────────────────────────────────────

export interface PlanForm {
  reason: string
  retireOn: string
  /** Empty: nothing replaces it. */
  replacedById: string
  touched: string
  told: string
  approverId: string
}
export type PlanField = keyof PlanForm
/** In the order of the form. */
export const PLAN_FIELDS = ['reason', 'retireOn', 'replacedById', 'touched', 'told', 'approverId'] as const satisfies readonly PlanField[]

export const planForm = (plan: RetirementPlan | null): PlanForm => ({
  reason: plan?.reason ?? '',
  retireOn: plan?.retireOn ?? '',
  replacedById: plan?.replacedBy?.id ?? '',
  touched: plan?.touched ?? '',
  told: plan?.told ?? '',
  approverId: plan?.approver.userId ?? '',
})

/** What is wrong with a text somebody typed. */
export function textFault(text: string, max: number): Words | null {
  const typed = Array.from(text.trim()).length
  if (typed === 0) return { key: 'specs.retirement.fault.missing' }
  return typed > max ? { key: 'specs.retirement.fault.tooLong', values: { max: formatNumber(max) } } : null
}

export const lastDay = (today: string): string => `${Number(today.slice(0, 4)) + L.years}${today.slice(4)}`

function dayFault(day: string, today: string): Words | null {
  if (day === '') return { key: 'specs.retirement.fault.missing' }
  if (day < today) return { key: 'specs.retirement.fault.dayPast' }
  return day > lastDay(today) ? { key: 'specs.retirement.fault.dayFar', values: { years: formatNumber(L.years) } } : null
}

/** `plan`: the one that is changed; a day it has already is right although it has passed. */
export function planFaults(form: PlanForm, today: string, plan: RetirementPlan | null): Partial<Record<PlanField, Words>> {
  const found: Partial<Record<PlanField, Words | null>> = {
    reason: textFault(form.reason, L.reasonChars),
    retireOn: form.retireOn === plan?.retireOn ? null : dayFault(form.retireOn, today),
    touched: textFault(form.touched, L.touchedChars),
    told: textFault(form.told, L.toldChars),
    approverId: form.approverId === '' ? { key: 'specs.retirement.fault.approver' } : null,
  }
  return Object.fromEntries(Object.entries(found).filter(([, words]) => words !== null))
}

export const planBody = (form: PlanForm): PlanRetirementBody => ({
  reason: form.reason.trim(),
  retireOn: form.retireOn,
  replacedById: form.replacedById || null,
  touched: form.touched.trim(),
  told: form.told.trim(),
  approverId: form.approverId,
})

/** Only what is not as it was when the dialog opened; null when nothing is. */
export function planChange(opened: RetirementPlan, form: PlanForm): ChangeRetirementBody | null {
  const [before, now] = [planBody(planForm(opened)), planBody(form)]
  const changed = Object.entries(now).filter(([field, value]) => value !== before[field as PlanField])
  return changed.length === 0 ? null : { version: opened.version, ...Object.fromEntries(changed) }
}

// ── the page ────────────────────────────────────────────────────────────────

/** Whether the plan's approver may no longer approve, as far as this person is told who may. */
export const approverLeft = (answer: Pick<FeatureRetirement, 'plan' | 'mayPlan' | 'approvers'>, me: string): boolean =>
  answer.mayPlan && answer.plan?.state === 'waiting' && answer.plan.approver.userId !== me && !answer.approvers.some((p) => p.userId === answer.plan!.approver.userId)

/** `src/till.ts, lines 4 to 9`. */
export function linesOf(code: Pick<RetirementCode, 'lineFrom' | 'lineTo'>): Words | null {
  if (code.lineFrom === null) return null
  return code.lineTo === null || code.lineTo === code.lineFrom
    ? { key: 'specs.retirement.code.line', values: { from: formatNumber(code.lineFrom) } }
    : { key: 'specs.retirement.code.lines', values: { from: formatNumber(code.lineFrom), to: formatNumber(code.lineTo) } }
}

/** The day of a point in time as a plan counts it: in UTC. */
export const utcDay = (at: string): string => new Date(at).toISOString().slice(0, 10)
