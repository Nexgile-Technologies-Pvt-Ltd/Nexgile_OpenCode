/** "We come tomorrow", written on Monday and read on Wednesday: what the words of a text mean on the day on which it goes out (docs/agents/days-that-move.md). */
import { isMoved, readAt, readsOn } from '@nexgile/agent-spec/moved-days'
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import type { Times } from '../runs/times.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { fullDayIn } from '../ui/time.ts'
import type { Approval } from './words.ts'

export type Moving = NonNullable<Approval['moving']>
type Word = Moving['words'][number]

const monthIn = (language: string, day: string): string => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(day))

/** What one of them meant, and what whoever reads it on the day `on` takes it for. */
export function movedText({ t, language }: Texts, { path, written, says, writtenOn, meant }: Word, { on, reads }: { on: string; reads: string | null }, fields: Approval['inputFields'], times: Times): string {
  const named = (day: string): string => (says === 'week' ? t('inbox.far.moved.week', { from: fullDayIn(language, day) }) : says === 'month' ? monthIn(language, day) : says === 'moment' ? times.moment(day) : fullDayIn(language, day))
  const words = { field: visible(nameOf(wayOf(path), fields)), written: visible(written ?? ''), from: fullDayIn(language, writtenOn), meant: named(meant), on: fullDayIn(language, on) }
  if (written === null) return t('inbox.far.moved.field', words)
  if (says === 'date' || says === 'moment') return t('inbox.far.moved.over', words)
  return reads === null ? t('inbox.far.moved.either', words) : t('inbox.far.moved.day', { ...words, reads: named(reads) })
}

/** What is right as long as it goes out on the day `moving.on`, and not at this later time. */
export function movedBy(moving: Approval['moving'], goesAt: string | null): Array<{ word: Word; on: string; reads: string | null }> {
  if (!moving || goesAt === null) return []
  const at = readAt(new Date(goesAt), moving.timeZone)
  return moving.words.flatMap((word) => {
    const given = { ...word, path: word.path.join('/') }
    const reads = readsOn(given, at.day)
    return isMoved(given, at) && !(word.isMoved && word.reads === reads) ? [{ word, on: at.day, reads }] : []
  })
}
