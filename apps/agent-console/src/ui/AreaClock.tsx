/** Whose clock the times of a page follow, for a person who is elsewhere: without a word they read "15:44" as their own. */
import { useNow, useTexts } from '../state/console.tsx'

const HALF_A_YEAR = 182 * 86_400_000

/** Whether two time zones have the same clock in winter and in summer. Without the second one: as the browser has it. */
export function isSameClock(at: number, one: string, other?: string): boolean {
  const shown = (moment: number, timeZone?: string): string => new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone }).format(moment)
  return [at, at - HALF_A_YEAR].every((moment) => shown(moment, one) === shown(moment, other))
}

export function AreaClock({ timeZone }: { timeZone: string | undefined }) {
  const { t } = useTexts()
  const now = useNow(60_000)
  if (timeZone === undefined || isSameClock(now, timeZone)) return null
  return <p className="mt-4 text-label text-secondary">{t('shell.areaClock', { zone: timeZone })}</p>
}
