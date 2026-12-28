/** What is said of a "do not touch" (MAP-5, docs/specs/oddities.md): on the map, beside a design, and on the page of a component. */
import type { TFunction } from 'i18next'
import type { DesignMapMark } from '@nexgile/platform-client'
import { formatDay, formatLongDay } from '../../format'
import { today } from '../open-points/model'

/** What the map and the block beside a design both know of one. */
export type Mark = Omit<DesignMapMark, 'boxes'>

/** "Found by Adam, 14 November." */
export const foundWords = (t: TFunction, { by, at }: Pick<Mark, 'by' | 'at'>, now: number): string => {
  const day = formatLongDay(at, today(now))
  return by === null ? t('specs.doNotTouch.foundOn', { day }) : t('specs.doNotTouch.found', { name: by, day })
}

/** Where it stands: that nobody has decided, until when it stays, and what asks somebody to look again. Empty for one that simply stays. */
export function standingWords(t: TFunction, { verdict, until, question }: Pick<Mark, 'verdict' | 'until' | 'question'>): string[] {
  return [
    ...(verdict === null ? [t('specs.doNotTouch.undecided')] : []),
    ...(question === 'date_over' && until ? [t('specs.oddities.until.keepOver', { day: formatDay(until) })] : verdict === 'keep' && until ? [t('specs.oddities.until.keep', { day: formatDay(until) })] : []),
    ...(question === 'code_gone' ? [t('specs.doNotTouch.codeGone')] : []),
  ]
}

/** First those that wait for a word: with a difference to decide, then with a question. The others as they came. */
export const inTurn = <M extends Pick<Mark, 'difference' | 'question'>>(marks: readonly M[]): M[] => {
  const rank = (m: M) => (m.difference !== null ? 0 : m.question !== null ? 1 : 2)
  return marks.toSorted((a, b) => rank(a) - rank(b))
}

