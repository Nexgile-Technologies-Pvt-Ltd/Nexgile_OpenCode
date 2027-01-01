/** What the filters of the whole graph (KNW-5) say: on their buttons, and below a picture that somebody takes along. Pure. */
import type { Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { kindName, type Kinds, linkWords } from '../facts.ts'
import { type Confirmed, daysOf, type Filter, isEverything } from './asked.ts'

/** `Order waits for Part`: two relations of a base can have the same words. */
export const relationName = (map: Kinds, { id, from, to }: { id: string; from: string; to: string }): string => `${kindName(map, from)} ${linkWords(map, id)} ${kindName(map, to)}`

export const CONFIRMED_WORDS = { yes: 'bases.whole.confirmed.yes', person: 'bases.whole.confirmed.person', rule: 'bases.whole.confirmed.rule', no: 'bases.whole.confirmed.no', all: 'bases.whole.confirmed.all' } as const satisfies Record<Confirmed, string>

/** What a filter says, as it stands on its button. `today`: by the calendar of the area. */
export function filterTexts(texts: Texts, map: Kinds, filter: Filter, today: string) {
  const { t, language } = texts
  const { kinds, links, document, since, until, sure, confirmed } = filter
  const few = (names: string[]): string => (names.length === 0 ? t('bases.whole.filter.all') : names.length === 1 ? names[0]! : new Intl.NumberFormat(language).format(names.length))
  const days = daysOf(filter, today)
  return {
    kind: t('bases.whole.filter.kind', { kinds: few(kinds.map((id) => kindName(map, id))) }),
    link: t('bases.whole.filter.link', { links: few(links.map((id) => linkWords(map, id))) }),
    document: document === null ? t('bases.whole.filter.document') : t('bases.whole.filter.document.one', { name: visible(document) }),
    time: days !== null
      ? t('bases.whole.filter.time.days', { count: days })
      : since !== null && until !== null
        ? t('bases.whole.filter.time.both', { since: dayIn(language, since), until: dayIn(language, until) })
        : since !== null
          ? t('bases.whole.filter.time.since', { day: dayIn(language, since) })
          : until !== null
            ? t('bases.whole.filter.time.until', { day: dayIn(language, until) })
            : t('bases.whole.filter.time'),
    sure: sure === null ? t('bases.whole.filter.sure') : t('bases.whole.filter.sure.over', { percent: inPercent(language, sure) }),
    confirmed: t(CONFIRMED_WORDS[confirmed]),
  }
}
/** `70 %` in German, `70%` in English. */
export const inPercent = (language: string, value: number): string => new Intl.NumberFormat(language, { style: 'percent' }).format(value / 100)
/** Everything that a filter takes away, for below a picture that somebody takes along. */
export function filterLine(texts: Texts, map: Kinds, filter: Filter, today: string): string {
  if (isEverything(filter)) return texts.t('bases.whole.confirmed.yes')
  const words = filterTexts(texts, map, filter, today)
  return [filter.kinds.length > 0 && words.kind, filter.links.length > 0 && words.link, filter.document !== null && words.document, (filter.since !== null || filter.until !== null) && words.time, filter.sure !== null && words.sure, words.confirmed].filter(Boolean).join(' · ')
}
