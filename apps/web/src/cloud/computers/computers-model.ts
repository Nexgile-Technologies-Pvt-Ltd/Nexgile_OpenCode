/** CLI-7: what the pages of people's own computers say, without drawing them. */
import type { TFunction } from 'i18next'
import { type Computer, COMPUTER_REACHES, type ComputerList, type ComputerReach } from '@nexgile/platform-client'
import { dateTimeFormat, formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { reasonOf } from '../../shell/errors'
import type { SettingsProblem } from '../../settings/settings-errors'
import { agentsProblem } from '../agents/agents-errors'

export const ownComputersPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/agents/computers`
export const computerRulePath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/settings/own-computers`

export const REACH_KEYS: Record<ComputerReach, string> = {
  off: 'cloud.computers.rule.off', read: 'cloud.computers.rule.read', write: 'cloud.computers.rule.write', commands: 'cloud.computers.rule.commands',
}
export const isNarrower = (now: ComputerReach, next: ComputerReach): boolean => COMPUTER_REACHES.indexOf(next) < COMPUTER_REACHES.indexOf(now)

export const SYSTEM_KEYS: Record<Computer['system'], string> = { windows: 'cloud.computers.system.windows', macos: 'cloud.computers.system.macos', linux: 'cloud.computers.system.linux' }

const isDay = (at: Date, other: Date): boolean => at.getFullYear() === other.getFullYear() && at.getMonth() === other.getMonth() && at.getDate() === other.getDate()

/** "today, 18:00", "tomorrow, 18:00", "7 January, 18:00". */
export function untilWords(until: string, locale: string, t: TFunction, now: Date = new Date(serverNow())): string {
  const at = new Date(until)
  const time = dateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (isDay(at, now)) return t('cloud.computers.until.today', { time })
  if (isDay(at, tomorrow)) return t('cloud.computers.until.tomorrow', { time })
  return t('cloud.computers.until.day', { day: dateTimeFormat(locale, { day: 'numeric', month: 'long', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }).format(at), time })
}

/** What the cloud may do there: what its person allowed, and never more than the rule lets through. */
export const mayKey = ({ mayWrite, mayRun }: Pick<Computer, 'mayWrite' | 'mayRun'>, reach: ComputerReach): string => {
  const [write, run] = [mayWrite && reach !== 'read' && reach !== 'off', mayRun && reach === 'commands']
  if (run) return write ? 'cloud.computers.may.all' : 'cloud.computers.may.readRun'
  return write ? 'cloud.computers.may.write' : 'cloud.computers.may.read'
}

export const usedWords = ({ usedAt }: Pick<Computer, 'usedAt'>, locale: string, t: TFunction, now?: number): string =>
  usedAt === null ? t('cloud.computers.notUsed') : t('cloud.computers.used', { ago: formatRelative(usedAt, now, { locale }) })

export const computersProblem = (error: unknown): SettingsProblem =>
  reasonOf(error) === 'changed' ? { key: 'cloud.computers.problem.changed' } : agentsProblem(error)

/** So many computers stand in the list of a chat's sources; the page shows them all. */
const SOURCES_SHOW = 3

/** The computers in the list of a chat's sources, those that can be reached first, and how many more there are. None where nobody may use one. */
export function computersForSources({ reach, computers }: Pick<ComputerList, 'reach' | 'computers'>): { shown: Computer[]; more: number } {
  if (reach === 'off') return { shown: [], more: 0 }
  const sorted = [...computers].sort((one, other) => Number(other.isThere) - Number(one.isThere))
  return { shown: sorted.slice(0, SOURCES_SHOW), more: Math.max(0, sorted.length - SOURCES_SHOW) }
}
