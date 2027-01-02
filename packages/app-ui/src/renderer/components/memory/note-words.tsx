/** The words about notes (WIS-7) that the look and the lists of a memory share: the day, who wrote one, when it was used, and names inside a sentence. */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToday } from '@nexgile/ui/each-minute'
import { hostNow } from '@nexgile/ui/host-clock'
import type { TidyNote, TidyView } from '@nexgile/shared/memory/tidy/types'

const DAY_MS = 86_400_000
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** "today", "yesterday", "4 June", "4 June 2025" */
export function useDay(): (at: string | number) => string {
  const { t, i18n } = useTranslation()
  const today = useToday()
  return useCallback((at) => {
    // A day without a time is that day everywhere
    const isDay = typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at)
    const date = new Date(isDay ? `${at}T12:00:00` : at)
    const back = Math.round((dayOf(hostNow()) - dayOf(date.getTime())) / DAY_MS)
    if (back === 0) return t('memoryTidy.today')
    if (back === 1) return t('memoryTidy.yesterday')
    return new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: 'numeric', month: 'long', ...(date.getFullYear() !== new Date(hostNow()).getFullYear() ? { year: 'numeric' } : {}) }).format(date)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- after midnight "today" is another day
  }, [t, i18n.resolvedLanguage, today])
}

/** "4 June, Eddie", "2 October, the agent": when a note was written and by whom, as far as somebody knows it. */
export function useWrittenBy(): (note: TidyNote, about?: TidyView['about'][string]) => string {
  const { t } = useTranslation()
  const day = useDay()
  return useCallback((note, about) => {
    const who = about?.by?.name ?? (note.writer === 'user' ? t('memoryTidy.byPerson') : note.writer ? t('memoryTidy.byAgent', { chat: note.writer }) : '')
    return [note.writtenAt ? day(note.writtenAt) : '', who].filter(Boolean).join(', ')
  }, [t, day])
}

/** "last used today", "not used since 30 December": since a note is there, or since anybody writes it down. */
export function useUsed(): (at: { writtenAt?: number; usedAt?: number }, since: string) => string {
  const { t } = useTranslation()
  const day = useDay()
  return useCallback(({ writtenAt = 0, usedAt }, since) => (usedAt ? t('memoryTidy.used', { day: day(usedAt) }) : t('memoryTidy.notUsedSince', { day: day(Math.max(writtenAt, Date.parse(since))) })), [t, day])
}

/** A text with some names in it as code, or in bold. */
export function Named({ text, names, as: Tag = 'code' }: { text: string; names: readonly string[]; as?: 'code' | 'strong' }): ReactNode {
  const parts: ReactNode[] = []
  let from = 0
  while (from < text.length) {
    const next = names.filter(Boolean).map(name => ({ name, at: text.indexOf(name, from) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at || b.name.length - a.name.length)[0]
    if (!next) break
    if (next.at > from) parts.push(text.slice(from, next.at))
    parts.push(<Tag key={next.at} className={Tag === 'code' ? 'font-mono text-[0.92em]' : 'font-semibold'}>{next.name}</Tag>)
    from = next.at + next.name.length
  }
  if (from < text.length) parts.push(text.slice(from))
  return <>{parts}</>
}
