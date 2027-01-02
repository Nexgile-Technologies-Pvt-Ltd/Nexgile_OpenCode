/**
 * What the programs write beside a draft, "Is this what your company means by …?", and why they stopped an entry, in the language of the app. They write it in English, so only whoever reads another
 * language needs what knows their sentences, and only for an entry that has some of them.
 */
import { useTranslation } from 'react-i18next'
import { activeLanguage } from '../../format'
import { lateCode, useLate } from '../../shell/late-code'
import type { MapDecision, MapEntry } from './map-entry'

export const pointCode = lateCode(() => import('@nexgile/shared/databases/point-words'))

const isEnglish = (): boolean => /^en\b/.test(activeLanguage())
/** Why a program stopped an entry, and why it counts again: what changed in its source. The note of every other decision is the one of a person. */
export const isOfProgram = ({ decision, note }: Pick<MapDecision, 'decision' | 'note'>): boolean => note !== '' && (decision === 'outdated' || decision === 'again')
export const needsPointCode = ({ open, outdated, history }: Pick<MapEntry, 'open' | 'outdated' | 'history'>): boolean => !isEnglish() && (open.length > 0 || Boolean(outdated?.reason) || history.some(isOfProgram))

/** A sentence of a program as people read it here. What a person, a paper or a model wrote stays as it is. `isWanted`: there is one. */
export function usePointWords(isWanted = true): (text: string) => string {
  const { t } = useTranslation()
  const words = useLate(pointCode, isWanted && !isEnglish())
  return (text) => words?.pointInWords(text, activeLanguage(), t as (key: string, values: Record<string, string | number>) => string) ?? text
}
