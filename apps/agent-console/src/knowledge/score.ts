/** The score of a part that a search has found, and the weight of its age beside it. A file of its own: it says no words, so whoever needs it brings none. */
import type { Texts } from '../i18n/index.ts'

const score = (language: string): Intl.NumberFormat => new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** It never says more than it is: 0.996 is not the 1.00 that a perfect part would have. */
export const scoreText = ({ language }: Pick<Texts, 'language'>, value: number): string => score(language).format(Math.floor(value * 100 + 1e-9) / 100)
