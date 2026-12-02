/** Times on the inbox (WEB-15 step 7): relative times and the day an item belongs to, in the person's language. */

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]

/** "5 minutes ago", "yesterday"; "now" under a minute. Null for a time that does not parse. */
export function relativeTime(iso: string, now: Date, locale: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const diff = at - now.getTime()
  let format: Intl.RelativeTimeFormat
  try {
    format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  } catch {
    format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  }
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return format.format(Math.round(diff / ms), unit)
  }
  return format.format(0, 'second')
}

/** The local day of a time (`2026-12-01`), for grouping. */
export function dayKey(iso: string): string {
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return 'unknown'
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/** The heading of a day: "Today", "Yesterday" (from `labels`) or the date. */
export function dayLabel(iso: string, now: Date, locale: string, labels: { today: string; yesterday: string }): string {
  const key = dayKey(iso)
  if (key === dayKey(now.toISOString())) return labels.today
  if (key === dayKey(new Date(now.getTime() - 86_400_000).toISOString())) return labels.yesterday
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(new Date(iso))
  } catch {
    return new Intl.DateTimeFormat('en', { dateStyle: 'full' }).format(new Date(iso))
  }
}

/** The bell's badge: the count, "99+" above 99, nothing at 0. */
export function badgeText(count: number | null): string | null {
  if (!count || count <= 0) return null
  return count > 99 ? '99+' : String(count)
}
