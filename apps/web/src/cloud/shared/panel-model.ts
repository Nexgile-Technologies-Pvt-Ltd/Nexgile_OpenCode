/** SHW-4: what the panel "Share this chat" says and does, without drawing it. */
import type { TFunction } from 'i18next'
import type { SharedChat, SharedChatHides, SharedChatLook, SharedChatLookItem, SharedChatPerson, SharedChatReader, SharedChatTo } from '@nexgile/platform-client'
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client'
import type { PersonalDataKind } from '@nexgile/shared/personal-data'
import { dateTimeFormat, formatList } from '../../format'
import { serverNow } from '../../server-clock'
import { shortName } from '../../shell/display'
import { dayWords } from './shared-model'

/** Why a reader does not get one: everything until there was left out, somebody left it out, it may hold personal data, a rule keeps it back, or the step around it is left out. */
export type WhyNot = 'before' | 'chosen' | 'found' | 'locked' | 'inside'
export interface LookRow { item: SharedChatLookItem; index: number; whyNot: WhyNot | null }

/** Up to which place everything is left out. The runner does not know an id that is gone, and leaves out nothing for it. */
const placeOf = (items: readonly SharedChatLookItem[], id: string | null): number => (id === null ? -1 : items.findIndex((item) => item.id === id))

/** `hides`: what the person chose last, which may be newer than the look. What only the workspace knows stays as it said. */
export function rowsOf(items: readonly SharedChatLookItem[], hides: SharedChatHides, lookedWith: SharedChatHides): LookRow[] {
  const until = placeOf(items, hides.until)
  const [steps, shown] = [new Set(hides.steps), new Set(hides.shown)]
  const asLooked = { until: placeOf(items, lookedWith.until), steps: new Set(lookedWith.steps), shown: new Set(lookedWith.shown) }
  const whyNot = (item: SharedChatLookItem, index: number, by: { until: number; steps: ReadonlySet<string>; shown: ReadonlySet<string> }): Exclude<WhyNot, 'inside'> | null =>
    item.found?.isLocked ? 'locked' : index <= by.until ? 'before' : by.steps.has(item.id) ? 'chosen' : item.found && !by.shown.has(item.id) ? 'found' : null
  return items.map((item, index) => {
    const why = whyNot(item, index, { until, steps, shown })
    const isInside = why === null && !item.isShown && whyNot(item, index, asLooked) === null
    return { item, index, whyNot: isInside ? 'inside' : why }
  })
}

const without = (ids: readonly string[], id: string) => ids.filter((one) => one !== id)

/**
 * The choice with this one message or step in it, or without it. Null: it cannot be made, because so many were chosen one by one already. Nothing else
 * changes with it: what was left out before it stays so, and what stood between it and the end of that is left out by name.
 */
export function withItem(items: readonly SharedChatLookItem[], hides: SharedChatHides, id: string, isShown: boolean): SharedChatHides | null {
  const index = items.findIndex((item) => item.id === id)
  const item = items[index]
  if (!item || item.found?.isLocked) return null
  const until = placeOf(items, hides.until)
  let next: SharedChatHides
  if (!isShown) next = { ...hides, steps: index <= until ? hides.steps : [...without(hides.steps, id), id], shown: without(hides.shown, id) }
  else {
    const between = index <= until ? items.slice(index + 1, until + 1).map((one) => one.id) : []
    next = {
      ...hides,
      until: index <= until ? items[index - 1]?.id ?? null : hides.until,
      steps: [...new Set([...without(hides.steps, id), ...between])],
      shown: item.found ? [...without(hides.shown, id), id] : hides.shown,
    }
  }
  return next.steps.length > SHARED_CHAT_LIMITS.chosen || next.shown.length > SHARED_CHAT_LIMITS.chosen ? null : next
}

/** Everything until now, or only what comes from now on. What was left out one by one stays left out. */
export const withAll = (items: readonly SharedChatLookItem[], hides: SharedChatHides, isShown: boolean): SharedChatHides => ({ ...hides, until: isShown ? null : items.at(-1)?.id ?? null })

/** This one and what comes after it, nothing before it. */
export const fromHere = (items: readonly SharedChatLookItem[], hides: SharedChatHides, id: string): SharedChatHides => ({
  ...hides, until: items[items.findIndex((item) => item.id === id) - 1]?.id ?? null, steps: without(hides.steps, id),
})

export const isLeavingOut = (rows: readonly LookRow[], hides: SharedChatHides, look: SharedChatLook): boolean => rows.some(({ whyNot }) => whyNot !== null) || (hides.files && look.files.length > 0)

/** Whoever may write asks the agent, and the agent knows the whole chat. */
export const isAskable = (share: SharedChat | null, chosen: 'read' | 'write' | null): boolean => chosen === 'write' || !!share?.people.some(({ can }) => can === 'write')

export const idOfTo = (to: SharedChatTo): string => ('userId' in to ? to.userId : 'groupId' in to ? to.groupId : to.directoryGroupId)

const KIND_KEYS: Record<PersonalDataKind, string> = {
  person_name: 'cloud.sharedChat.share.kind.personName', email: 'cloud.sharedChat.share.kind.email', phone: 'cloud.sharedChat.share.kind.phone', address: 'cloud.sharedChat.share.kind.address', birth_date: 'cloud.sharedChat.share.kind.birthDate',
  iban: 'cloud.sharedChat.share.kind.iban', card: 'cloud.sharedChat.share.kind.card', national_id: 'cloud.sharedChat.share.kind.nationalId', ip_address: 'cloud.sharedChat.share.kind.ipAddress',
}
/** "Names, e-mail addresses": what was found in one. A runner of tomorrow may find more kinds than this page knows. */
export const kindWords = (kinds: readonly string[], locale: string, t: TFunction): string =>
  formatList(kinds.flatMap((kind) => (Object.hasOwn(KIND_KEYS, kind) ? [t(KIND_KEYS[kind as PersonalDataKind])] : [])), { locale })

export type EndChoice = 'none' | 'week' | 'month' | 'day'
export const END_KEYS: Record<EndChoice, string> = { none: 'cloud.sharedChat.share.until.none', week: 'cloud.sharedChat.share.until.week', month: 'cloud.sharedChat.share.until.month', day: 'cloud.sharedChat.share.until.day' }

const twoDigits = (n: number) => String(n).padStart(2, '0')
/** A day as a date field has it, in the person's own time. */
export const dayField = (day: Date): string => `${String(day.getFullYear()).padStart(4, '0')}-${twoDigits(day.getMonth() + 1)}-${twoDigits(day.getDate())}`
export const daysFrom = (now: Date, days: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
/** The first and the last day that can be named. */
export const endDays = (now: Date): { min: string; max: string } => ({ min: dayField(now), max: dayField(daysFrom(now, SHARED_CHAT_LIMITS.days - 1)) })

/** The end of the named day, in the person's own time. Undefined: no day that can be named. */
export function untilOf(choice: EndChoice, day: string, now: Date): string | null | undefined {
  if (choice === 'none') return null
  const field = choice === 'week' ? dayField(daysFrom(now, 7)) : choice === 'month' ? dayField(daysFrom(now, 30)) : day
  const { min, max } = endDays(now)
  const [, year, month, date] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(field) ?? []
  if (!year || field < min || field > max) return undefined
  return new Date(Number(year), Number(month) - 1, Number(date), 23, 59, 59).toISOString()
}

/** "Victor Viewer reads along since 10:12", or everybody by name. */
export function readingWords(reading: readonly SharedChatReader[], locale: string, t: TFunction, now: Date = new Date(serverNow())): string | null {
  if (reading.length === 0) return null
  const nameOf = ({ name }: SharedChatReader) => (name ? shortName(name, 60) : t('cloud.sharedChat.unnamed'))
  const [first] = reading
  if (reading.length > 1) return t('cloud.sharedChat.share.readMany', { names: formatList([...reading.slice(0, 3).map(nameOf), ...(reading.length > 3 ? [t('cloud.sharedChat.more', { count: reading.length - 3 })] : [])], { locale }) })
  const since = new Date(first!.since)
  const time = dateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(since)
  return since.toDateString() === now.toDateString()
    ? t('cloud.sharedChat.share.readOne', { name: nameOf(first!), time })
    : t('cloud.sharedChat.share.readOneDay', { name: nameOf(first!), day: dayWords(first!.since, locale, now), time })
}

/** Whose page the last card describes: the first person, else nobody by name. */
export const firstPerson = (people: ReadonlyArray<Pick<SharedChatPerson, 'to' | 'name'>>): string | null => people.find(({ to, name }) => 'userId' in to && name)?.name ?? null
