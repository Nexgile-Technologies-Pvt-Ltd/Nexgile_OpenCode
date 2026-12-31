/** How the pages about reading scans call whoever reads them, and how well it goes. */
import type { Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import type { Choice, Score } from './known.ts'
import { kindsOf } from './known.ts'

type Reader = Choice['reader']

export function readerName({ t }: Pick<Texts, 't'>, { kind, name, title, model }: Reader): string {
  if (kind === 'here') return t('reads.here')
  return kind === 'service' ? visible(title ?? name) : model === null ? t('reads.model.gone', { name: visible(name) }) : t('reads.model', { name: visible(name), model: visible(model) })
}

/** Rounded down: 99.6 percent is not all of them. */
export const percentOf = (language: Texts['language'], right: number, all: number): string => new Intl.NumberFormat(language === 'de' ? 'de-DE' : 'en-GB', { style: 'percent', maximumFractionDigits: 0 }).format(Math.floor((right * 100) / all) / 100)

/** In one sentence, for one page. */
export const foundIn = ({ t, language }: Texts, score: Score): string =>
  new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(kindsOf(score).map(({ kind, right, all }) => t('reads.found.of', { kind: t(`reads.scored.${kind}`), right, all })))

/** Where its pages go. */
export const goesIn = ({ t }: Pick<Texts, 't'>, { goesTo }: Pick<Reader, 'goesTo'>): string => (goesTo === null ? t('reads.stays') : t('reads.goes', { host: visible(goesTo) }))
