/** SHW-4: what the pages of shared chats say, without drawing them. */
import type { TFunction } from 'i18next'
import type { SharedChatCan, SharedChatListed, SharedChatPerson, SharedChatRule } from '@nexgile/platform-client'
import { addressQueryOf } from '@nexgile/shared/all-work/cloud'
import { dateTimeFormat, formatList, formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { codeOf, statusOf } from '../../shell/errors'
import { shortName } from '../../shell/display'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'
import { workspacePath } from '../agents/agents-model'

/** The chat itself, for those who have a place in its workspace. */
export const chatInWorkspacePath = (orgSlug: string, workspaceId: string, chatId: string): string => `${workspacePath(orgSlug, workspaceId)}?${addressQueryOf({ kind: 'chat', id: chatId, project: null })}`

/** "13 January", with the year when it is another one. */
export function dayWords(at: string, locale: string, now: Date = new Date(serverNow())): string {
  const day = new Date(at)
  return dateTimeFormat(locale, { day: 'numeric', month: 'long', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }).format(day)
}

export const CAN_KEYS: Record<SharedChatCan, string> = { read: 'cloud.sharedChat.can.read', write: 'cloud.sharedChat.can.write' }
export const RULE_KEYS: Record<SharedChatRule, string> = { nobody: 'cloud.sharedChat.rule.nobody', read: 'cloud.sharedChat.rule.read', write: 'cloud.sharedChat.rule.write' }

export const untilWords = (until: string | null, locale: string, t: TFunction, now?: Date): string =>
  until === null ? t('cloud.sharedChat.noEnd') : t('cloud.sharedChat.until', { day: dayWords(until, locale, now) })

/** "Victor Viewer", "Support (6 people)". */
export function whoWords({ name, people }: Pick<SharedChatPerson, 'name' | 'people'>, t: TFunction): string {
  const words = name === null || name === '' ? t('cloud.sharedChat.unnamed') : shortName(name, 60)
  return people === null ? words : t('cloud.sharedChat.group', { name: words, count: people })
}

/** Everybody in one line; the first few of many. */
export function peopleWords(people: readonly SharedChatPerson[], locale: string, t: TFunction): string {
  const shown = people.slice(0, people.length > 4 ? 3 : 4).map((one) => whoWords(one, t))
  const more = people.length - shown.length
  return formatList(more > 0 ? [...shown, t('cloud.sharedChat.more', { count: more })] : shown, { locale })
}

/** What the chat does now, in the list. */
export const stateWords = ({ isWorking, isAsking, changedAt }: Pick<SharedChatListed, 'isWorking' | 'isAsking' | 'changedAt'>, locale: string, t: TFunction): string =>
  isAsking ? t('cloud.sharedChat.asks') : isWorking ? t('cloud.sharedChat.works') : t('cloud.sharedChat.changed', { ago: formatRelative(changedAt, undefined, { locale }) })

/** What went wrong with what is shared, in words. */
export function sharedProblem(error: unknown): AgentsProblem {
  if (statusOf(error) === 404 && codeOf(error) !== 'feature_disabled') return { key: 'cloud.sharedChat.problem.over' }
  return agentsProblem(error)
}
