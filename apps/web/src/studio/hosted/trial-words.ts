/** The trial of an organisation in words (HST-1): how far it is, what is wrong, why it ended, and what was deleted. */
import type { TFunction } from 'i18next'
import type { StudioTrial, StudioTrialPart, StudioTrialProblem, StudioTrialState, StudioTrialStep, TrialForOperators } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDate, formatRelative, numberFormat } from '../../format'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export const GOOD = 'border-success/40 bg-success-tint text-success'
export const WAITS = 'border-info/50 bg-info-tint text-info'
export const STILL = 'border-border text-secondary'

/** "48 sec", and from two minutes on "3 min" */
export function howLong(ms: number): string {
  const [unit, value] = ms < 2 * MINUTE ? ['second', ms / 1_000] as const : ['minute', ms / MINUTE] as const
  return numberFormat(activeLanguage(), { style: 'unit', unit, unitDisplay: 'short' }).format(Math.max(1, Math.round(value)))
}

/** "11 January 2027" */
export const longDate = (at: string): string => dateTimeFormat(activeLanguage(), { dateStyle: 'long' }).format(new Date(at))

/** "$20", and "$4.10" for an amount with cents. What is less than a cent counts too. */
export function dollars(amount: string): string {
  const value = Number(amount)
  return numberFormat(activeLanguage(), { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2 }).format(value)
}

const STATES: Readonly<Record<StudioTrialState, { word: string; look: string }>> = {
  making: { word: 'studio.trial.state.making', look: WAITS },
  ready: { word: 'studio.trial.state.ready', look: GOOD },
  sleeping: { word: 'studio.trial.state.sleeping', look: STILL },
  waking: { word: 'studio.trial.state.waking', look: WAITS },
  ending: { word: 'studio.trial.state.ending', look: WAITS },
  ended: { word: 'studio.trial.state.ended', look: STILL },
}

/** What stands beside the title. On its first day it says how long it took. */
export function tagOf(t: TFunction, { state, createdAt, readyAt }: Pick<StudioTrial, 'state' | 'createdAt' | 'readyAt'>, now: number): { text: string; look: string } {
  const { word, look } = STATES[state]
  const isNew = state === 'ready' && readyAt !== null && now - Date.parse(readyAt) < DAY
  return { text: isNew ? t('studio.trial.state.readyIn', { time: howLong(Date.parse(readyAt) - Date.parse(createdAt)) }) : t(word), look }
}

const STEPS: Readonly<Record<StudioTrialStep, string>> = {
  space: 'studio.trial.step.space', database: 'studio.trial.step.database', answers: 'studio.trial.step.answers', connected: 'studio.trial.step.connected',
}
export interface StepWords {
  step: StudioTrialStep
  text: string
  /** `now`: the first one that is not done yet. */
  how: 'done' | 'now' | 'next'
}
export function stepsOf(t: TFunction, { steps, version }: Pick<StudioTrial, 'steps' | 'version'>): StepWords[] {
  const now = steps.find(({ doneAt }) => doneAt === null)
  return steps.map((one) => ({
    step: one.step,
    text: one.step === 'answers' && version !== null ? t('studio.trial.step.answersVersion', { version }) : t(STEPS[one.step]),
    how: one.doneAt !== null ? 'done' : one === now ? 'now' : 'next',
  }))
}

export const PROBLEMS: Readonly<Record<StudioTrialProblem, string>> = {
  no_room: 'studio.trial.problem.noRoom', away: 'studio.trial.problem.away', broken: 'studio.trial.problem.broken', slow: 'studio.trial.problem.slow',
}

export const PARTS: Readonly<Record<StudioTrialPart, string>> = {
  machine: 'studio.trial.part.machine', space: 'studio.trial.part.space', copies: 'studio.trial.part.copies', keys: 'studio.trial.part.keys', connection: 'studio.trial.part.connection',
}

/** Why the last one is not there any more. */
export function endOf(t: TFunction, { ended, deleted, endsAt }: Pick<StudioTrial, 'ended' | 'deleted' | 'endsAt'>): string {
  const date = formatDate(deleted?.at ?? endsAt)
  switch (ended?.why) {
    case 'asked': return ended.by ? t('studio.trial.ended.asked', { name: ended.by.name || t('studio.changes.maker.nobody'), date }) : t('studio.trial.ended.askedBySomebody', { date })
    case 'operator': return t('studio.trial.ended.operator', { date })
    case 'failed': return t('studio.trial.ended.failed', { date })
    default: return t('studio.trial.ended.over', { date })
  }
}

/** Whether its models may cost nothing more. */
export const isUsedUp = ({ spentUsd, limitUsd }: Pick<StudioTrial, 'spentUsd' | 'limitUsd'>): boolean => Number(spentUsd) >= Number(limitUsd)

/** One line for operators: "Works", "Fell asleep 2 hours ago" */
export function stateForOperators(t: TFunction, { state, since }: Pick<TrialForOperators, 'state' | 'since'>, now: number): string {
  const when = formatRelative(since, now)
  switch (state) {
    case 'ready': return t('studio.trial.operators.state.ready')
    case 'sleeping': return t('studio.trial.operators.state.sleeping', { when })
    case 'ended': return t('studio.trial.operators.state.ended', { when })
    default: return t(STATES[state].word)
  }
}
