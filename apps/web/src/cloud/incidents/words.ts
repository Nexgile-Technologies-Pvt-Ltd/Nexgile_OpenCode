/** The words of the page Alerts and incidents, with no React, so that the tests read them directly. What an alarm or an agent wrote is shown as text and never as markup. */
import { ALARM_TOOL_NAMES, type AlarmTool, type IncidentAgent, type Incident, type IncidentCauseKind, type IncidentEventKind, type IncidentRepairState, type IncidentRow, type IncidentState, type IncidentTime, type IncidentWhy } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { dateTimeFormat, activeLanguage, formatList, formatNumber } from '../../format'

export type T = (key: string, values?: Record<string, unknown>) => string

/** The name of a tool; one's own monitoring has none. */
export const toolWord = (t: T, tool: AlarmTool): string => ALARM_TOOL_NAMES[tool] ?? t('web.incidents.ownTool')

export const STATE_KEYS: Readonly<Record<IncidentState, string>> = {
  waiting: 'web.incidents.state.waiting', looking: 'web.incidents.state.looking', needs_you: 'web.incidents.state.needsYou', reported: 'web.incidents.state.reported', not_looked: 'web.incidents.state.notLooked', failed: 'web.incidents.state.failed',
}
export const CAUSE_KEYS: Readonly<Record<IncidentCauseKind, string>> = {
  code: 'web.incidents.cause.code', setting: 'web.incidents.cause.setting', outside: 'web.incidents.cause.outside', false_alarm: 'web.incidents.cause.falseAlarm',
}
const WHY_KEYS: Readonly<Record<IncidentWhy, string>> = {
  no_person: 'web.incidents.why.noPerson', no_right: 'web.incidents.why.noRight', no_workspace: 'web.incidents.why.noWorkspace', no_repository: 'web.incidents.why.noRepository', switched_off: 'web.incidents.why.switchedOff',
  budget: 'web.incidents.why.budget', too_many: 'web.incidents.why.tooMany', suspended: 'web.incidents.why.suspended', not_started: 'web.incidents.why.notStarted', address_refused: 'web.incidents.why.addressRefused',
  address_gone: 'web.incidents.why.addressGone', address_away: 'web.incidents.why.addressAway', channel_gone: 'web.incidents.why.channelGone', over_before: 'web.incidents.why.overBefore', day_full: 'web.incidents.why.dayFull',
  paused: 'web.incidents.why.paused', agent_off: 'web.incidents.why.agentOff', agent_gone: 'web.incidents.why.agentGone', stopped: 'web.incidents.why.stopped', no_report: 'web.incidents.why.noReport', thread_failed: 'web.incidents.why.threadFailed', thread_budget: 'web.incidents.why.threadBudget',
}
/** A whole sentence. */
export const whyWord = (t: T, why: IncidentWhy | null): string => t(WHY_KEYS[why ?? 'thread_failed'])

const REPAIR_KEYS: Readonly<Record<IncidentRepairState, string>> = {
  asked: 'web.incidents.repair.asked', working: 'web.incidents.repair.working', needs_you: 'web.incidents.repair.needsYou', ready: 'web.incidents.repair.ready', merged: 'web.incidents.repair.merged',
  closed: 'web.incidents.repair.closed', no_change: 'web.incidents.repair.noChange', failed: 'web.incidents.repair.failed',
}
export const repairWord = (t: T, state: IncidentRepairState): string => t(REPAIR_KEYS[state])

/** "3:02", and with its day when that is not today. In the time zone of whoever looks. */
export function timeWord(at: string, now: number, locale = activeLanguage(), timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {}
  const day = dateTimeFormat(locale, { dateStyle: 'short', ...zone })
  return dateTimeFormat(locale, day.format(new Date(at)) === day.format(now) ? { timeStyle: 'short', ...zone } : { dateStyle: 'medium', timeStyle: 'short', ...zone }).format(new Date(at))
}
/** "4 minutes after the alarm". Null: it was before, or more than three hours later: then the time itself says more. */
export function minutesAfter(t: T, at: string, alarmAt: string): string | null {
  const minutes = Math.round((Date.parse(at) - Date.parse(alarmAt)) / 60_000)
  if (!(minutes >= 0 && minutes <= 180)) return null
  return minutes < 1 ? t('web.incidents.withinAMinute') : t('web.incidents.minutesAfter', { count: minutes, n: formatNumber(minutes) })
}

export const alarmsWord = (t: T, { times, state }: Pick<IncidentRow, 'times' | 'state'>): string =>
  t(state === 'not_looked' || state === 'waiting' ? 'web.incidents.alarms' : 'web.incidents.alarmsOneThread', { count: times, n: formatNumber(times) })

/** What stands under the title of a row: what most likely broke it, or how far the agent is. */
export function rowWords(t: T, { state, why, found, cause }: Pick<IncidentRow, 'state' | 'why' | 'found' | 'cause'>): string {
  if (state === 'not_looked' || state === 'failed') return whyWord(t, why)
  if (found === true && cause) return t('web.incidents.mostLikely', { cause: written(cause) })
  if (found === false) return t('web.incidents.notKnown')
  return t(STATE_KEYS[state])
}

const EVENT_KEYS: Readonly<Record<Exclude<IncidentEventKind, 'found'>, string>> = {
  alarm: 'web.incidents.event.alarm', back: 'web.incidents.event.back', over: 'web.incidents.event.over', storm: 'web.incidents.event.storm', begun: 'web.incidents.event.begun', report: 'web.incidents.event.report',
  report_changed: 'web.incidents.event.reportChanged', not_looked: 'web.incidents.event.notLooked', failed: 'web.incidents.event.failed', needs_you: 'web.incidents.event.needsYou', repair_begun: 'web.incidents.event.repairBegun',
  repair_ready: 'web.incidents.event.repairReady', repair_ended: 'web.incidents.event.repairEnded', look_again: 'web.incidents.event.lookAgain', said: 'web.incidents.event.said', draft: 'web.incidents.event.draft',
}
const isRepairState = (why: string): why is IncidentRepairState => Object.hasOwn(REPAIR_KEYS, why)
export function eventWords(t: T, { kind, text, by, why }: Pick<IncidentTime, 'kind' | 'text' | 'by' | 'why'>): string {
  // what an agent wrote stands as it is: the signs that turn the reading direction are shown, so that they change nothing beside it
  if (kind === 'found') return written(text ?? '')
  const name = by?.displayName ?? t('web.incidents.somebody')
  const reason = why === null ? '' : isRepairState(why) && kind === 'repair_ended' ? repairWord(t, why) : Object.hasOwn(WHY_KEYS, why) ? whyWord(t, why as IncidentWhy) : ''
  return t(EVENT_KEYS[kind], { text: written(text ?? ''), name, reason }).trim()
}

/** The rows of the card "Set up", as the drawing has them. */
export function setUpRows(t: T, agent: IncidentAgent): Array<{ name: string; label: string; says: string }> {
  const list = (words: readonly string[]) => formatList(words.map((one) => written(one)))
  const only = [
    ...(agent.severities.length > 0 ? [t('web.incidents.setUp.severity', { words: list(agent.severities) })] : []), ...(agent.services.length > 0 ? [t('web.incidents.setUp.service', { words: list(agent.services) })] : []),
    ...(agent.environments.length > 0 ? [t('web.incidents.setUp.environment', { words: list(agent.environments) })] : []),
  ]
  const from = agent.tools.length > 0 ? agent.tools.map((tool) => toolWord(t, tool)) : [t('web.incidents.setUp.everyTool')]
  const projects = [...agent.projects.map(({ name }) => written(name)), ...(agent.otherProjects > 0 ? [t('web.incidents.setUp.otherProjects', { count: agent.otherProjects, n: formatNumber(agent.otherProjects) })] : [])]
  const reads = [...agent.sources.map((one) => written(one)), ...(agent.readCommands.length > 0 ? [t('web.incidents.setUp.commands', { count: agent.readCommands.length, n: formatNumber(agent.readCommands.length) })] : [])]
  return [
    { name: 'alarms', label: t('web.incidents.setUp.alarms'), says: formatList([...from, ...only], { type: 'conjunction', style: 'narrow' }) },
    { name: 'projects', label: t('web.incidents.setUp.projects'), says: formatList(projects) },
    { name: 'code', label: t('web.incidents.setUp.code'), says: agent.repositories.length > 0 ? list(agent.repositories.map(({ name }) => name)) : t('web.incidents.setUp.noCode') },
    { name: 'reads', label: t('web.incidents.setUp.reads'), says: reads.length > 0 ? t('web.incidents.setUp.onlyReading', { words: formatList(reads) }) : t('web.incidents.setUp.readsCode') },
    { name: 'tells', label: t('web.incidents.setUp.tells'), says: agent.tell === 'nobody' ? t('web.incidents.setUp.nobody') : agent.tells === null ? t('web.incidents.why.channelGone') : agent.tell === 'webhook' ? t('web.incidents.setUp.webhook', { host: agent.tells }) : written(agent.tells) },
    { name: 'repair', label: t('web.incidents.setUp.repair'), says: t(agent.mayRepair ? 'web.incidents.setUp.mayRepair' : 'web.incidents.setUp.mayNotRepair') },
  ]
}

/** Whether something moves, so that the page looks again soon. */
export const isAtWork = ({ state, repair }: Pick<Incident, 'state' | 'repair'>): boolean => state === 'waiting' || state === 'looking' || repair === 'asked' || repair === 'working'
