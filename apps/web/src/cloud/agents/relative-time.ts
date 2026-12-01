/**
 * "Last active" as relative time on the Agents home (WEB-04 step 2): "5 minutes ago", "yesterday", in the person's
 * language through `Intl.RelativeTimeFormat`. A time in the future (a clock ahead of the server's) reads "now".
 */
const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

export function relativeTime(iso: string, now: number, locale: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  let format: Intl.RelativeTimeFormat
  try {
    format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  } catch {
    format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  }
  const seconds = Math.round((at - now) / 1000)
  if (seconds > -45) return format.format(0, 'second')
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return format.format(Math.round(seconds / 60), 'minute')
}
