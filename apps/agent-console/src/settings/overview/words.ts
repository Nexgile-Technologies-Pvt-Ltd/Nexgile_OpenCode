/** Words and small sums of what stands above the list of the changes (SEE-6). */
import { plainWord, type TextKey, type Texts } from '../../i18n/index.ts'
import { roleName } from '../../people/roles.ts'
import { tagOf } from '../../runs/lengths.ts'
import { spanIn, type Times } from '../../runs/times.ts'
import { visible } from '../../ui/outside.ts'
import type { PillTone } from '../../ui/Pill.tsx'
import { dayIn } from '../../ui/time.ts'
import { nameInQuotes } from '../words.ts'
import type { Asked, Look, Overview, Result } from './asked.ts'

type Sums = Overview['sums']
type Say = Pick<Texts, 't' | 'language'>

export const numberIn = ({ language }: Say, value: number): string => new Intl.NumberFormat(tagOf(language)).format(value)
export const doneOf = ({ all, refused, outdated }: Sums): number => all - refused - outdated
/** "97.8 %". What is not quite everything never reads as all of it. Of nothing there is no share. */
export function shareIn({ language }: Say, part: number, all: number): string {
  if (all === 0) return '–'
  const share = Math.round((part * 1000) / all) / 1000
  return new Intl.NumberFormat(tagOf(language), { style: 'percent', maximumFractionDigits: 1 }).format(part < all && share === 1 ? 0.999 : part > 0 && share === 0 ? 0.001 : share)
}
const signed = ({ language }: Say, value: number, options: Intl.NumberFormatOptions = {}): string => new Intl.NumberFormat(tagOf(language), { signDisplay: 'exceptZero', maximumFractionDigits: 1, ...options }).format(value).replace('-', '−')
/** "+29", "−3", "0". */
export const differenceIn = (texts: Say, now: number, before: number): string => signed(texts, now - before)
/** "+6 %". From nothing there is no share: the number itself. */
export const changeIn = (texts: Say, now: number, before: number): string => (before === 0 ? differenceIn(texts, now, before) : signed(texts, (now - before) / before, { style: 'percent', maximumFractionDigits: 0 }))
/** "−0.7 points" in the share that was done. Null: one of both times had none. */
export function pointsIn(texts: Say, now: Sums, before: Sums): string | null {
  if (now.all === 0 || before.all === 0) return null
  return texts.t('changes.over.points', { points: signed(texts, (doneOf(now) / now.all - doneOf(before) / before.all) * 100) })
}

/** `4 Dec 2026`, or `4–10 Dec 2026`. */
export const daysIn = ({ language }: Say, from: string, to: string): string => (from === to ? dayIn(language, from) : spanIn(language, 'UTC', from, to))

export const RESULT_NAMES = {
  new: 'changes.over.result.new', back: 'changes.over.result.back', file: 'changes.over.result.file', refused: 'changes.over.result.refused', outdated: 'changes.over.result.outdated',
} as const satisfies Record<Result, TextKey>

/** What stands under a bar: the day of the week in a week, else a date under every few bars, and not under the first one, whose date would touch the next. */
export function labelsOf({ language }: Say, { times, step }: Pick<Overview, 'times' | 'step'>): Array<string | null> {
  const every = Math.ceil(times.length / 7)
  const first = Math.floor(every / 2)
  const format = new Intl.DateTimeFormat(tagOf(language), { timeZone: 'UTC', ...(step === 'month' ? { month: 'short' } : times.length <= 7 && step === 'day' ? { weekday: 'short' } : { day: 'numeric', month: 'short' }) } as const)
  return times.map(({ from }, at) => (at % every === first ? format.format(Date.parse(from)) : null))
}

export type Actor = { kind: 'person' | 'access_key'; id: string; name: string | null }
/** An access key says that it is one, because its name can be that of a person. */
export function actorIn({ t }: Say, { kind, name }: Actor): string {
  if (kind === 'person') return name === null ? t('shell.somebody') : visible(name)
  return name === null ? t('changes.over.look.goneKey') : t('changes.over.look.key', { name: visible(name) })
}

export interface LookWords {
  what: string
  why: string
  tone: PillTone
}
const RECEIVERS = ['record', 'traces', 'metrics', 'studio'] as const
/** A day in a sentence that is about one of a few weeks: `Friday, 15 January 2027`. */
const longDay = ({ language }: Say, day: string): string => new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'full', timeZone: 'UTC' }).format(Date.parse(day))

export function lookWords(texts: Texts, look: Look, times: Times): LookWords {
  const { t } = texts
  const number = (count: number) => ({ count, number: numberIn(texts, count) })
  switch (look.kind) {
    case 'requests':
      return {
        what: t('changes.over.look.requests', { ...number(look.count), name: actorIn(texts, look.who), day: longDay(texts, look.day) }), tone: 'bad',
        why: look.usual === 0 ? t('changes.over.look.requests.never') : t('changes.over.look.requests.usual', { number: numberIn(texts, look.usual) }),
      }
    case 'refused': return { what: t('changes.over.look.refused', { ...number(look.count), name: actorIn(texts, look.who), day: longDay(texts, look.day) }), why: t('changes.over.look.refused.why'), tone: 'bad' }
    case 'key': return { what: look.who.name === null ? t('changes.over.look.used.gone') : t('changes.over.look.used', { name: visible(look.who.name) }), why: t('changes.over.look.used.why', { count: Math.max(2, Math.floor(look.days / 30.4)) }), tone: 'bad' }
    case 'saved': return { what: t('changes.over.look.saved', { ...number(look.count), name: actorIn(texts, look.who), day: longDay(texts, look.day) }), why: t('changes.over.look.saved.why'), tone: 'info' }
    case 'night': return { what: t('changes.over.look.night', { ...number(look.count), name: actorIn(texts, look.who), day: longDay(texts, look.day) }), why: t('changes.over.look.night.why'), tone: 'info' }
    case 'right': return { what: rightWords(texts, look), why: look.by ? t('changes.over.look.right.whyBy', { name: actorIn(texts, look.by) }) : t('changes.over.look.right.why'), tone: 'info' }
    case 'sending': {
      const name = visible(look.name ?? '')
      const isOver = look.until !== null
      const what = look.of === 'receiver' ? t(`changes.over.look.receiver.${RECEIVERS.find((one) => one === look.name) ?? 'record'}${isOver ? '.was' : ''}`) : t(look.of === 'report' ? 'changes.over.look.report' : isOver ? 'changes.over.look.webhook.was' : 'changes.over.look.webhook', { name })
      return { what, why: isOver ? t('changes.over.look.fromUntil', { from: times.moment(look.at), until: times.moment(look.until!) }) : t('changes.over.look.since', { time: times.moment(look.at) }), tone: isOver ? 'none' : 'bad' }
    }
    // of a newer Runtime
    default: return { what: plainWord((look as Look).kind), why: '', tone: 'none' }
  }
}

function rightWords(texts: Texts, { right, what, to, count }: Extract<Look, { kind: 'right' }>): string {
  const { t } = texts
  const name = to === null ? t('shell.somebody') : to.kind === 'person' ? actorIn(texts, to) : visible(to.name ?? '')
  const role = what === null ? '' : roleName(texts, what)
  const many = { count, number: numberIn(texts, count) }
  switch (right) {
    case 'role': return count > 1 ? t('changes.over.look.roles', { ...many, role }) : t('changes.over.look.role', { name, role })
    case 'key': return count > 1 ? t('changes.over.look.newKeys', { ...many, role }) : to?.name ? t('changes.over.look.newKey', { name, role }) : t('changes.over.look.newKey.gone', { role })
    case 'setting': return count > 1 ? t('changes.over.look.settings', many) : t('changes.over.look.setting', { name: what === null ? '' : nameInQuotes(texts, what) })
    case 'help': return t('changes.over.look.help', { name: visible(what ?? '') })
    default: return plainWord(right)
  }
}

/** Which changes of the list a line is about. Null: they are not in it. */
export function filtersOf(look: Look): Partial<Asked> | null {
  if (look.kind === 'refused') return { from: look.day, to: look.day, person: look.who.id, result: 'refused', name: '', search: '' }
  if (look.kind === 'right' && look.right === 'setting' && look.what !== null) return { days: 'all', name: look.what, person: '', result: '', search: '' }
  return null
}
