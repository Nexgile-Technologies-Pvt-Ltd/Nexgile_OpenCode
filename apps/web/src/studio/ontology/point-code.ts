/**
 * What the programs write beside a draft, "Is this what your company means by …?", in the language of the app. They write it in English, so only whoever reads another language needs what knows their
 * sentences, and only for an entry that has some of them.
 */
import { useTranslation } from 'react-i18next'
import { activeLanguage } from '../../format'
import { lateCode, useLate } from '../../shell/late-code'
import type { MapEntry } from './map-entry'

export const pointCode = lateCode(() => import('@nexgile/shared/databases/point-words'))

const isEnglish = (): boolean => /^en\b/.test(activeLanguage())
export const needsPointCode = ({ open }: Pick<MapEntry, 'open'>): boolean => open.length > 0 && !isEnglish()

/** A sentence of a program as people read it here. What a person, a paper or a model wrote stays as it is. */
export function usePointWords(): (text: string) => string {
  const { t } = useTranslation()
  const words = useLate(pointCode, !isEnglish())
  return (text) => words?.pointInWords(text, activeLanguage(), t as (key: string, values: Record<string, string | number>) => string) ?? text
}
