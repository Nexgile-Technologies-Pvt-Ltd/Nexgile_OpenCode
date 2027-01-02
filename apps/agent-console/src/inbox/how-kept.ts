/** What a business system keeps otherwise than it was sent, in words (docs/agents/kept-otherwise.md). It is alone here, because the story of a run needs no more of it. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'

export type KeptOtherwise = Pick<Answer<'kept_otherwise.list'>['kept'][number], 'how' | 'by'>

const MINUTES = 60

/** Such as "Only the first 40 characters". */
export function howKept({ t, language }: Pick<Texts, 't' | 'language'>, { how, by }: KeptOtherwise): string {
  const size = Math.abs(by ?? 0)
  const isBefore = (by ?? 0) < 0
  switch (how) {
    case 'cut': return t('otherwise.how.cut', { count: size })
    case 'larger': return t('otherwise.how.larger', { number: new Intl.NumberFormat(language).format(size) })
    case 'smaller': return t(size === 100 ? 'otherwise.how.smaller.hundredth' : 'otherwise.how.smaller.thousandth')
    case 'day': return t(isBefore ? 'otherwise.how.day.before' : 'otherwise.how.day.after')
    case 'time': {
      const isHours = size % MINUTES === 0
      const time = new Intl.NumberFormat(language, { style: 'unit', unit: isHours ? 'hour' : 'minute', unitDisplay: 'long' }).format(isHours ? size / MINUTES : size)
      return t(isBefore ? 'otherwise.how.time.earlier' : 'otherwise.how.time.later', { time })
    }
    default: return t(`otherwise.how.${how}`)
  }
}
