/**
 * The form "What agents may spend" of Settings > AI (AgentLimitsPanel.tsx, docs/cloud/organisation-ai.md): one line of text for
 * each number, empty where the service's own holds. Without React.
 */
import { AGENT_LIMIT_NAMES, isAgentLimitInUsd, type AgentLimitName, type AgentLimits, type PutAgentLimitsBody } from '@nexgile/platform-client'
import { numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'
import { amountFault, amountOf, amountText } from '../budgets/model'
import { formatNumber } from '../format'
import { formatUsd } from './AiHostedModelPanel'

export type AgentLimitsForm = Record<AgentLimitName, string>
export type AgentLimitProblems = Partial<Record<AgentLimitName, { key: string; values?: Record<string, string> }>>

/** The numbers as the page groups them. */
export const LIMIT_GROUPS: ReadonlyArray<{ titleKey: string; names: readonly AgentLimitName[] }> = [
  { titleKey: 'web.settings.ai.limits.groupCost', names: ['specsDayUsd', 'requestUsd', 'recoveryDayUsd', 'runsDayUsd', 'runUsd'] },
  { titleKey: 'web.settings.ai.limits.groupWork', names: ['runsAtOnce', 'jobsAtOnce', 'answersPerPerson'] },
]

export const LIMIT_KEYS: Readonly<Record<AgentLimitName, { label: string; hint: string }>> = {
  specsDayUsd: { label: 'web.settings.ai.limits.specsDay', hint: 'web.settings.ai.limits.specsDayHint' },
  recoveryDayUsd: { label: 'web.settings.ai.limits.recoveryDay', hint: 'web.settings.ai.limits.recoveryDayHint' },
  requestUsd: { label: 'web.settings.ai.limits.request', hint: 'web.settings.ai.limits.requestHint' },
  runsDayUsd: { label: 'web.settings.ai.limits.runsDay', hint: 'web.settings.ai.limits.runsDayHint' },
  runUsd: { label: 'web.settings.ai.limits.run', hint: 'web.settings.ai.limits.runHint' },
  runsAtOnce: { label: 'web.settings.ai.limits.runsAtOnce', hint: 'web.settings.ai.limits.runsAtOnceHint' },
  jobsAtOnce: { label: 'web.settings.ai.limits.jobsAtOnce', hint: 'web.settings.ai.limits.jobsAtOnceHint' },
  answersPerPerson: { label: 'web.settings.ai.limits.answers', hint: 'web.settings.ai.limits.answersHint' },
}

const each = <T>(of: (name: AgentLimitName) => T) => Object.fromEntries(AGENT_LIMIT_NAMES.map((name) => [name, of(name)])) as Record<AgentLimitName, T>

/** A number as it is typed: "25", "0.5", and "0,5" where people write so. */
export const asTyped = amountText

/** A number as the page writes it: "$25.00", "20". */
export const limitWords = (name: AgentLimitName, value: number, locale: string): string => (isAgentLimitInUsd(name) ? formatUsd(value, locale) : formatNumber(value, { locale }))

export const agentLimitsForm = (limits: AgentLimits): AgentLimitsForm => each((name) => asTyped(limits.own[name]))

/** What somebody typed: null when the line is empty, undefined when it is no number of this kind. */
function valueOf(name: AgentLimitName, typed: string): number | null | undefined {
  const read = readTypedNumber(typed, { isWhole: true })
  if (read.is === 'empty') return null
  if (isAgentLimitInUsd(name)) return amountOf(typed) ?? undefined
  return read.is === 'number' && read.value >= 0 ? read.value : undefined
}

const countFault = (typed: string): { key: string; values?: Record<string, string> } =>
  readTypedNumber(typed, { isWhole: true }).is === 'two_ways' ? numberProblemWords('two_ways', typed, { isWhole: true }) : { key: 'web.settings.ai.limits.notACount' }

export function agentLimitProblems(form: AgentLimitsForm, limits: AgentLimits, locale: string): AgentLimitProblems {
  const problems: AgentLimitProblems = {}
  for (const name of AGENT_LIMIT_NAMES) {
    const value = valueOf(name, form[name])
    if (value === null) continue
    if (value === undefined) problems[name] = isAgentLimitInUsd(name) ? amountFault(form[name], 'web.settings.ai.limits.notAnAmount') : countFault(form[name])
    else if (value > limits.max[name]) problems[name] = { key: 'web.settings.ai.limits.tooHigh', values: { max: limitWords(name, limits.max[name], locale) } }
    else if (value < limits.min[name]) problems[name] = { key: 'web.settings.ai.limits.tooLow', values: { min: limitWords(name, limits.min[name], locale) } }
  }
  return problems
}

/** The body of the save; the form holds no problem. */
export const agentLimitsBody = (form: AgentLimitsForm, version: number): PutAgentLimitsBody => ({ expectedVersion: version, own: each((name) => valueOf(name, form[name]) ?? null) })

export const agentLimitsChanged = (form: AgentLimitsForm, limits: AgentLimits): boolean => AGENT_LIMIT_NAMES.some((name) => valueOf(name, form[name]) !== limits.own[name])

/** After someone else saved: their numbers, with those that this person changed on top. */
export function reloadedAgentLimits(form: AgentLimitsForm, before: AgentLimits, now: AgentLimits): AgentLimitsForm {
  return each((name) => (valueOf(name, form[name]) === before.own[name] ? asTyped(now.own[name]) : form[name]))
}

/** The number that holds now. */
export const limitInForce = (limits: AgentLimits, name: AgentLimitName): number => limits.own[name] ?? limits.defaults[name]

const TODAY = ['specsDayUsd', 'recoveryDayUsd', 'runsDayUsd', 'runsAtOnce', 'jobsAtOnce'] as const satisfies readonly AgentLimitName[]

/** How much of a limit is used, for those that the day or the work going on counts against; `percent` is at most 100. */
export function usedOf(limits: AgentLimits, name: AgentLimitName): { used: number; limit: number; percent: number } | null {
  const counted = TODAY.find((one) => one === name)
  if (!counted) return null
  const used = limits.today[counted]
  const limit = limitInForce(limits, name)
  return { used, limit, percent: Math.min(100, Math.round((used / limit) * 100)) }
}
