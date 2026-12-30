/**
 * LRN-1: what the new Automations page and its list of runs say (docs/specs/automations.md): the numbers of the month, the six lines
 * **From idea to live code**, and which automations are none of them. Pure, for the tests.
 */
import {
  AUTOMATION_LINES,
  AUTOMATION_RUNS_OF,
  type Automation,
  type AutomationFacts,
  type AutomationLine,
  type AutomationLineId,
  type AutomationOverview,
  type AutomationRunsOf,
} from '@nexgile/platform-client'
import { newWorkspacePath } from '../../cloud/agents/agents-model'
import { formatDollars, formatNumber } from '../../format'
import { settingsPath } from '../../settings/registry'
import { automationsPath, projectSettingsPath } from '../paths'
import { codeOf } from '../../shell/errors'
import { type SpecsProblem } from '../specs-errors'
import { automationProblem, recommendedTriggerWords, runReasonWords, stateWords, triggersOf, triggersText, usdWords, type Words } from './model'

type Say = (key: string, values?: Record<string, string | number>) => string

/** An amount as people write it: `$200`, `$61.20`, and four decimals below a cent. */
export const dollars = (amount: number): string => formatDollars(amount, { short: true })

// ── the numbers ─────────────────────────────────────────────────────────────

export type FigureId = AutomationRunsOf | 'found'

export interface FigureWords {
  id: FigureId
  label: string
  value: Words | string
  /** Small, under the number: the month before, and what else has to be known to read it. */
  notes: Words[]
  /** What it counts: runs, or the differences between code and documents that were found in a month. */
  counts: { runs: AutomationRunsOf } | { foundIn: string }
}

/** The words above each list of runs, and above its number. */
export const FIGURE_LABEL_KEYS: Readonly<Record<FigureId, string>> = {
  runs: 'specs.automations.figures.runs',
  ended_well: 'specs.automations.figures.endedWell',
  waited: 'specs.automations.figures.waited',
  cost: 'specs.automations.figures.cost',
  found: 'specs.automations.figures.found',
}

/** The four numbers of the month, and the fifth once the project has differences. */
export function figuresOf(o: Pick<AutomationOverview, 'figures' | 'month'>): FigureWords[] {
  const f = o.figures
  const number = (n: number) => formatNumber(n)
  const before = (value: string): Words => ({ key: 'specs.automations.figures.before', values: { value } })
  const out: FigureWords[] = [
    { id: 'runs', label: FIGURE_LABEL_KEYS.runs, value: number(f.runs.now), notes: [before(number(f.runs.before))], counts: { runs: 'runs' } },
    { id: 'ended_well', label: FIGURE_LABEL_KEYS.ended_well, value: number(f.endedWell.now), notes: [before(number(f.endedWell.before))], counts: { runs: 'ended_well' } },
    {
      id: 'waited',
      label: FIGURE_LABEL_KEYS.waited,
      value: number(f.waited.now),
      notes: [...(f.waited.open > 0 ? [{ key: 'specs.automations.figures.waitNow', values: { count: f.waited.open } }] : []), before(number(f.waited.before))],
      counts: { runs: 'waited' },
    },
    {
      id: 'cost',
      label: FIGURE_LABEL_KEYS.cost,
      value: f.cost.limitUsd === null ? dollars(f.cost.now) : { key: 'specs.automations.figures.ofLimit', values: { cost: dollars(f.cost.now), limit: dollars(f.cost.limitUsd) } },
      notes: [...(f.cost.unknown > 0 ? [{ key: 'specs.automations.figures.costUnknown', values: { count: f.cost.unknown } }] : []), before(dollars(f.cost.before))],
      counts: { runs: 'cost' },
    },
  ]
  if (f.found) out.push({ id: 'found', label: FIGURE_LABEL_KEYS.found, value: { key: 'specs.automations.figures.differences', values: { count: f.found.now } }, notes: [before(number(f.found.before))], counts: { foundIn: o.month } })
  return out
}

// ── what an automation or a line did ────────────────────────────────────────

export type Done = Pick<AutomationFacts, 'runs' | 'waiting' | 'pullRequests' | 'costUsd' | 'limitUsd' | 'days'>

/** The facts of several automations as one: their runs, what waits, their pull requests and what they cost; the limit only when each has one. */
export function together(facts: readonly Done[]): Done {
  const sum = (of: (f: Done) => number) => facts.reduce((n, f) => n + of(f), 0)
  const limits = facts.map((f) => f.limitUsd)
  return {
    runs: sum((f) => f.runs),
    waiting: sum((f) => f.waiting),
    pullRequests: sum((f) => f.pullRequests),
    costUsd: Math.round(sum((f) => f.costUsd) * 10_000) / 10_000,
    limitUsd: limits.length > 0 && limits.every((l) => l !== null) ? limits.reduce((n: number, l) => n + l!, 0) : null,
    days: (facts[0]?.days ?? []).map((_, day) => sum((f) => f.days[day] ?? 0)),
  }
}

/** "48 runs, 2 wait"; "9 runs, 8 pull requests" of what opens some. */
export function doneWords(done: Pick<Done, 'runs' | 'waiting' | 'pullRequests'>, t: Say): string {
  const ran = t('specs.automations.lines.runs', { count: done.runs })
  const runs = done.pullRequests > 0 ? t('specs.automations.lines.runsAndPullRequests', { runs: ran, count: done.pullRequests }) : ran
  return done.waiting > 0 ? t('specs.automations.lines.runsAndWait', { runs, count: done.waiting }) : runs
}

/** "$3.10 of $20", "$3.10" without a limit; null when it cost nothing and has no limit. */
export function costWords(done: Pick<Done, 'costUsd' | 'limitUsd'>, t: Say): string | null {
  if (done.limitUsd !== null) return t('specs.automations.figures.ofLimit', { cost: dollars(done.costUsd), limit: dollars(done.limitUsd) })
  return done.costUsd > 0 ? dollars(done.costUsd) : null
}

/** Beside the heading of the runs: "5 runs, $0.12", and of how many the cost is not known; a sum of runs that all did not say it is not "$0". */
export function runsFact(all: { total: number; costUsd: number; costUnknown?: number | undefined }, t: Say): string {
  const unknown = all.costUnknown ?? 0
  const fact = t('specs.automations.runsPage.fact', { count: all.total, cost: all.costUsd === 0 && unknown > 0 ? t('specs.agent.price.costNotKnown') : dollars(all.costUsd) })
  return all.costUsd > 0 && unknown > 0 ? `${fact} · ${t('specs.automations.figures.costUnknown', { count: unknown })}` : fact
}

/** The height of each bar in percent of the highest; a day with a run is never invisible, one without is 0. */
export function barHeights(days: readonly number[]): number[] {
  const most = Math.max(...days, 1)
  return days.map((n) => (n === 0 ? 0 : Math.max(20, Math.round((n / most) * 100))))
}

/** The day (`YYYY-MM-DD`) of the bar at `index`. */
export const barDay = (firstDay: string, index: number): string => new Date(Date.parse(`${firstDay}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10)

/** What a run of an action has beside its code: whose code it is tells the words for it. */
const RAN: Readonly<Partial<Record<Automation['action']['type'], Pick<Parameters<typeof runReasonWords>[0], 'threadRef' | 'agentJobId'>>>> = {
  agent_job: { agentJobId: '' },
  agent_prompt: { threadRef: { agentChatMessageId: '' } },
  cloud_task: { threadRef: { cloudRunId: '' } },
}

/** It failed or was refused several times in a row: the sentence, and the run to look at. `action`: what the automation does. */
export function failingWords(f: Pick<AutomationFacts, 'failing'>, action: Automation['action']['type'] | undefined, t: Say): { title: string; text: string; runId: string } | null {
  if (!f.failing) return null
  const { times, runId, errorCode, skippedReason } = f.failing
  const why = runReasonWords({ status: skippedReason ? 'skipped' : 'failed', skippedReason, errorCode, webhookStatus: null, ...(action && RAN[action]) })
  return { title: t('specs.automations.failing.title', { count: times }), text: why ? t(why.key, why.values) : t('specs.automations.failing.noReason'), runId }
}

// ── the six lines ───────────────────────────────────────────────────────────

export const LINE_KEYS: Readonly<Record<AutomationLineId, { name: string; what: string }>> = {
  sort: { name: 'specs.automations.lines.sort.name', what: 'specs.automations.lines.sort.what' },
  decide: { name: 'specs.automations.lines.decide.name', what: 'specs.automations.lines.decide.what' },
  build: { name: 'specs.automations.lines.build.name', what: 'specs.automations.lines.build.what' },
  compare: { name: 'specs.automations.lines.compare.name', what: 'specs.automations.lines.compare.what' },
  design: { name: 'specs.automations.lines.design.name', what: 'specs.automations.lines.design.what' },
  weekly: { name: 'specs.automations.lines.weekly.name', what: 'specs.automations.lines.weekly.what' },
}
/** What starts a line, in few words; a schedule says its days and time. */
const WHEN_KEYS: Readonly<Partial<Record<AutomationLineId, string>>> = {
  sort: 'specs.automations.lines.sort.when',
  build: 'specs.automations.lines.build.when',
  compare: 'specs.automations.lines.compare.when',
  design: 'specs.automations.lines.design.when',
}

const sameTrigger = (a: Automation, line: Pick<AutomationLine, 'trigger'>): boolean => {
  const { repositoryId: _one, ...own } = triggersOf(a)[0] as Record<string, unknown>
  return triggersOf(a).length === 1 && Object.entries(line.trigger).every(([k, v]) => JSON.stringify(own[k]) === JSON.stringify(v))
}

/** What starts a line: the short words while its automations start as the recommended one does, else each of theirs. */
export function whenWords(line: Pick<AutomationLine, 'id' | 'trigger'>, mine: readonly Automation[], locale: string, t: Say, repository: (id: string) => string | null): string {
  const other = mine.find((a) => !sameTrigger(a, line))
  if (other) return triggersText(triggersOf(other), locale, t, repository)
  const short = WHEN_KEYS[line.id]
  if (short) return t(short)
  const schedule = recommendedTriggerWords(line.trigger, locale, (k) => t(k))
  const words = t(schedule.key, schedule.values)
  return line.id === 'decide' ? t('specs.automations.lines.decide.when', { when: words }) : words
}

/** What a line needs and does not have, and the page where that is put right. */
export function missingWords(line: Pick<AutomationLine, 'missing'>, at: { orgSlug: string; projectKey: string; repository: string | null }): { text: string; link: { href: string; label: string } | null } | null {
  const repositories = projectSettingsPath(at.orgSlug, at.projectKey, 'repositories')
  switch (line.missing) {
    case null:
      return null
    case 'repository':
      return { text: 'specs.automations.lines.missing.repository', link: { href: repositories, label: 'specs.automations.lines.missing.connect' } }
    case 'pushes':
      return { text: 'specs.automations.lines.missing.pushes', link: { href: repositories, label: 'specs.automations.lines.missing.seeRepositories' } }
    case 'workspace':
      return {
        text: 'specs.automations.lines.missing.workspace',
        link: { href: newWorkspacePath(at.orgSlug, { ...(at.repository ? { repository: at.repository } : {}), returnTo: automationsPath(at.orgSlug, at.projectKey) }), label: 'specs.automations.lines.missing.makeWorkspace' },
      }
    case 'ai':
      return { text: 'specs.automations.lines.missing.ai', link: { href: settingsPath(at.orgSlug, 'ai'), label: 'specs.automations.lines.missing.openAi' } }
    default:
      return { text: 'specs.automations.lines.missing.switchedOff', link: null }
  }
}

export type SwitchState =
  /** It can be pressed. `asks`: it is made by this press, so what it does and its limit are asked first. */
  | { can: true; asks: boolean }
  | { can: false; why: 'missing' | 'notTheirs' | 'adminsOnly' }

/** Whether the caller can press the switch of a line, and what stands in the way. Off never needs anything. */
export function switchState(line: Pick<AutomationLine, 'on' | 'missing' | 'adminsOnly' | 'automationIds'>, rights: Pick<AutomationOverview, 'canManage' | 'canSetRisky'>): SwitchState {
  if (!rights.canManage) return { can: false, why: 'notTheirs' }
  if (line.on) return { can: true, asks: false }
  if (line.adminsOnly && !rights.canSetRisky) return { can: false, why: 'adminsOnly' }
  if (line.missing) return { can: false, why: 'missing' }
  return { can: true, asks: line.automationIds.length === 0 }
}

/** Why a line that has an automation is off without anybody having switched it off (null: nothing to say). */
export function pausedWords(line: Pick<AutomationLine, 'on'>, mine: readonly Automation[]): Words | null {
  const paused = line.on ? undefined : mine.find((a) => a.enabled && a.pausedReason !== null)
  return paused ? { key: stateWords({ state: 'paused', pausedReason: paused.pausedReason }).key } : null
}

const NEED_KEYS: Readonly<Record<string, string>> = {
  needs_repository: 'specs.automations.lines.missing.repository',
  needs_pushes: 'specs.automations.lines.missing.pushes',
  needs_workspace: 'specs.automations.lines.missing.workspace',
  needs_ai: 'specs.automations.lines.missing.ai',
}

/** Why a switch was refused; `month`: the limit of the month is what is wrong. */
export function lineProblem(error: unknown): SpecsProblem & { month?: true } {
  const details = (error as { details?: unknown } | null)?.details
  const reason = String((details as { reason?: unknown } | undefined)?.reason ?? '')
  if (codeOf(error) === 'conflict' && Object.hasOwn(NEED_KEYS, reason)) return { key: NEED_KEYS[reason]! }
  if (codeOf(error) === 'forbidden' && reason === 'risky_setting') return { key: 'specs.automations.lines.adminsOnlyNobody' }
  const found = automationProblem(error)
  if (Array.isArray(details) && details.some((d: { path?: unknown } | null) => d?.path === 'body.maxCostUsdPerMonth')) return { ...found, month: true }
  return found
}

/** The limit of a month as it was written: the amount, or null when it is none (`least`: what one run may cost). */
export function monthOf(text: string, least: number, most: number): number | null {
  const amount = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(amount) && amount >= least && amount <= most ? amount : null
}

/** The automations that belong to none of the lines, in the order of the list. */
export function ownAutomations(items: readonly Automation[], lines: ReadonlyArray<Pick<AutomationLine, 'automationIds'>>): Automation[] {
  const inLines = new Set(lines.flatMap((l) => l.automationIds))
  return items.filter((a) => !inLines.has(a.id))
}

/** The Recommended automations that are no line. */
export const otherEntries = <E extends { id: string }>(entries: readonly E[], lines: ReadonlyArray<Pick<AutomationLine, 'entryId'>>): E[] => entries.filter((e) => !lines.some((l) => l.entryId === e.id))

export const isLineId = (id: string): id is AutomationLineId => (AUTOMATION_LINES as readonly string[]).includes(id)

// ── the list of runs behind a number ────────────────────────────────────────

/** The words of each choice of the list. */
export const RUNS_OF_KEYS: Readonly<Record<AutomationRunsOf, string>> = {
  runs: 'specs.automations.runsPage.all',
  ended_well: 'specs.automations.figures.endedWell',
  waited: 'specs.automations.figures.waited',
  cost: 'specs.automations.runsPage.withCost',
}

export interface RunsFilter {
  of: AutomationRunsOf
  /** `YYYY-MM`; null: this month. */
  month: string | null
  automationId: string | null
}

/** What the address of the list asks for; what it does not know is left out. */
export function runsFilterOf(search: string): RunsFilter {
  const q = new URLSearchParams(search)
  const of = AUTOMATION_RUNS_OF.find((x) => x === q.get('of')) ?? 'runs'
  const month = q.get('month') ?? ''
  const automationId = q.get('automation') ?? ''
  return { of, month: /^20[2-9]\d-(0[1-9]|1[0-2])$/.test(month) ? month : null, automationId: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(automationId) ? automationId.toLowerCase() : null }
}

/** This month and those before it whose runs are still kept (90 days), newest first. */
export function monthsKept(nowMs: number): string[] {
  const now = new Date(nowMs)
  return [0, 1, 2, 3].map((back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7))
}
