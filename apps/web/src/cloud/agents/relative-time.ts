/**
 * "Last active" as relative time on the Agents home (WEB-04 step 2): "5 minutes ago", "yesterday", in the person's
 * language through `Intl.RelativeTimeFormat`. A time in the future (a clock ahead of the server's) reads "now".
 */
import { relativeTimeFormat, relativeTimeTo } from '../../format'

export function relativeTime(iso: string, now: number, locale: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const seconds = Math.round((at - now) / 1000)
  if (seconds > -45) return relativeTimeFormat(locale).format(0, 'second')
  return seconds > -60 ? relativeTimeFormat(locale).format(-1, 'minute') : relativeTimeTo(now + seconds * 1000, now, locale)
}
