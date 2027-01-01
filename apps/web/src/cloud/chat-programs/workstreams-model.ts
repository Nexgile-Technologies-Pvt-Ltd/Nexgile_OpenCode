/**
 * The words and rules of the card "Workstreams that live in a channel" (AUT-8, docs/cloud/workstreams-in-chat.md), without React: when a summary comes, why a workstream
 * says nothing in its channel, and the sentence of a refused change. The server decides every request.
 */
import type { ChatHome, ChatHomeHeld, ChatRoom } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, dateTimeFormat, zoneName } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { chatProblem, type ChatProblemSaid } from './model'

export const WORKSTREAMS_FLAG = 'cloud.workstream_goal'

type Translate = (key: string, values?: Record<string, string | number>) => string
export type When = Pick<ChatHome, 'every' | 'day' | 'at' | 'timeZone'>

/** Mondays at nine, by the clock of whoever connects it. */
export const FIRST_WHEN = (): When => ({ every: 'week', day: 1, at: '09:00', timeZone: browserTimeZone() ?? 'UTC' })
export const isTime = (at: string): boolean => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at)
export const sameWhen = (a: When, b: When): boolean => a.every === b.every && (a.every === 'day' || a.day === b.day) && a.at === b.at && a.timeZone === b.timeZone

const timeOf = (at: string): string => dateTimeFormat(activeLanguage(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(`2027-01-04T${at}:00Z`))
const ON_DAY = [
  'web.chatPrograms.homes.on.sunday', 'web.chatPrograms.homes.on.monday', 'web.chatPrograms.homes.on.tuesday', 'web.chatPrograms.homes.on.wednesday',
  'web.chatPrograms.homes.on.thursday', 'web.chatPrograms.homes.on.friday', 'web.chatPrograms.homes.on.saturday',
] as const
/** "report on Mondays at 9:00, questions at once"; the time zone only when it is not the reader's own. */
export function whenText({ every, day, at, timeZone }: When, t: Translate, mine = browserTimeZone()): string {
  const time = timeZone === mine ? timeOf(at) : `${timeOf(at)} (${zoneName(timeZone)})`
  return every === 'day' ? t('web.chatPrograms.homes.eachDay', { time }) : t(ON_DAY[day] ?? ON_DAY[1], { time })
}

const HELD: Readonly<Record<ChatHomeHeld, string>> = {
  nobody: 'web.chatPrograms.homes.held.nobody', public: 'web.chatPrograms.homes.held.public', shared: 'web.chatPrograms.homes.held.shared', left: 'web.chatPrograms.homes.held.left',
  paused: 'web.chatPrograms.homes.held.paused', archived: 'web.chatPrograms.homes.held.archived', gone: 'web.chatPrograms.homes.held.gone',
}
export const heldKey = (held: ChatHomeHeld): string => (Object.hasOwn(HELD, held) ? HELD[held] : 'web.chatPrograms.homes.held.left')
/** Somebody has to agree to it once more: then it goes on, and that person looks after it. */
export const waitsForSomebody = ({ held }: Pick<ChatHome, 'held'>): boolean => held === 'nobody' || held === 'public'

export const homeRoom = (room: Pick<ChatHome['room'], 'name' | 'isPrivate'>, t: Translate): string => room.name ?? t('web.chatPrograms.room.noName')
/** Those whose name, channel, workspace or person holds every word. */
export function foundHomes(items: readonly ChatHome[], typed: string): readonly ChatHome[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  return items.filter((one) => {
    const text = [one.workstream.name, one.room.name, one.title, one.workspace.name, one.owner?.displayName].join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** A channel in which a workstream can live. */
export const canHost = ({ isThere, isArchived, isShared }: Pick<ChatRoom, 'isThere' | 'isArchived' | 'isShared'>): boolean => isThere && !isArchived && !isShared

const REFUSED: Readonly<Record<string, string>> = {
  limits: 'web.chatPrograms.homes.refused.limits', workspace_away: 'web.chatPrograms.homes.refused.away', switched_off: 'web.chatPrograms.homes.refused.off', not_there: 'web.chatPrograms.homes.refused.notThere',
  shared: 'web.chatPrograms.homes.refused.shared', no_threads: 'web.chatPrograms.homes.refused.noThreads', lives_there: 'web.chatPrograms.homes.refused.livesThere', too_many: 'web.chatPrograms.homes.refused.tooMany',
}
/** `isListed`: it is about one of the list. When that is not there, somebody else took it out meanwhile. */
export function homeProblem(error: unknown, isListed = false): ChatProblemSaid {
  const reason = reasonOf(error) ?? ''
  const code = codeOf(error)
  if (code === 'conflict' && Object.hasOwn(REFUSED, reason)) return { key: REFUSED[reason]! }
  if (isListed && code === 'not_found') return { key: 'web.chatPrograms.homes.refused.gone', stale: true }
  // whoever may not work in a workspace is told that it is not there
  if (code === 'not_found' || code === 'forbidden') return { key: 'web.chatPrograms.homes.refused.notYours' }
  return chatProblem(error)
}
