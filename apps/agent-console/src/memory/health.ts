/** When the nightly look has gone through the memory, and what it has not decided, in words. */
import type { TextKey, Texts } from '../i18n/index.ts'
import { momentIn } from '../ui/time.ts'
import type { Health } from './findings.ts'

/** Somebody is looking, or will in a moment. */
export const isAtIt = ({ isLooking, nextAt, rules }: Health, now: number): boolean => rules !== null && (isLooking || (nextAt !== null && Date.parse(nextAt) <= now))

/** When somebody has looked, and when it happens again. */
export function lookText({ t, language }: Pick<Texts, 't' | 'language'>, health: Health, now: number): string {
  const { rules, isLooking, lookedAt, nextAt, timeZone } = health
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  if (rules === null) return t('memoryRepair.look.off')
  if (isLooking) return t('memoryRepair.look.now')
  if (isAtIt(health, now)) return t('memoryRepair.look.soon')
  if (lookedAt !== null) return t('memoryRepair.look.last', { at: moment(lookedAt) })
  return nextAt === null ? t('memoryRepair.look.nightly') : t('memoryRepair.look.first', { at: moment(nextAt) })
}

/** Why nobody has said yet of some pairs whether they say the same. Null: every pair is looked at. */
export function undecidedText({ t }: Pick<Texts, 't'>, { undecided, why, rules }: Health): string | null {
  if (undecided === 0 || rules === null) return null
  const reason: TextKey = rules.usd === 0 ? 'memoryRepair.undecided.no_model_wanted' : why === null ? 'memoryRepair.undecided.next' : `memoryRepair.undecided.${why}`
  return `${t('memoryRepair.undecided', { count: undecided })} ${t(reason)}`
}
