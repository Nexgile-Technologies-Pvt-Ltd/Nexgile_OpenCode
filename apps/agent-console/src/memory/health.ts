/** When the nightly look has gone through the memory, and what it has not decided, in words. */
import type { TextKey, Texts } from '../i18n/index.ts'
import { clockIn, momentIn } from '../ui/time.ts'
import type { Health } from './findings.ts'

/** Somebody is looking, or will in a moment. While the look rests nobody is. */
export const isAtIt = ({ isLooking, restsUntil, nextAt, rules }: Health, now: number): boolean => rules !== null && restsUntil === null && (isLooking || (nextAt !== null && Date.parse(nextAt) <= now))

/** When somebody has looked, and when it happens again. */
export function lookText({ t, language }: Pick<Texts, 't' | 'language'>, health: Health, now: number): string {
  const { rules, isLooking, restsUntil, isStopped, lookedAt, nextAt, timeZone } = health
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  if (rules === null) return t('memoryRepair.look.off')
  if (isStopped && (isLooking || isAtIt(health, now))) return t('memoryRepair.look.stopped')
  if (restsUntil !== null) return t('memoryRepair.look.rests', { time: clockIn(language, Date.parse(restsUntil), timeZone) })
  if (isLooking) return t('memoryRepair.look.now')
  if (isAtIt(health, now)) return t('memoryRepair.look.soon')
  if (lookedAt !== null) return t('memoryRepair.look.last', { at: moment(lookedAt) })
  return nextAt === null ? t('memoryRepair.look.nightly') : t('memoryRepair.look.first', { at: moment(nextAt) })
}

/** Entries that the look has left to the next one. Null: there are none, or somebody is about to look at them. */
export const notReadText = ({ t }: Pick<Texts, 't'>, health: Health, now: number): string | null =>
  health.notRead === 0 || health.lookedAt === null || health.rules === null || health.isLooking || isAtIt(health, now) ? null : t('memoryRepair.notRead', { count: health.notRead })

/** Why nobody has said yet of some pairs whether they say the same. Null: every pair is looked at. */
export function undecidedText({ t }: Pick<Texts, 't'>, { undecided, why, rules, isLooking }: Health): string | null {
  if (undecided === 0 || rules === null) return null
  // the reason is that of the look before
  if (isLooking) return t('memoryRepair.undecided', { count: undecided })
  const reason: TextKey = rules.usd === 0 ? 'memoryRepair.undecided.no_model_wanted' : why === null ? 'memoryRepair.undecided.next' : `memoryRepair.undecided.${why}`
  return `${t('memoryRepair.undecided', { count: undecided })} ${t(reason)}`
}
