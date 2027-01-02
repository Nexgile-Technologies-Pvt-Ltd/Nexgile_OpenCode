/** Times on the inbox (WEB-15 step 7): relative times and the day an item belongs to, in the person's language. */
import { dateTimeFormat, relativeTimeTo } from '../format'

/** "5 minutes ago", "yesterday"; "now" under a minute. Null for a time that does not parse. */
export function relativeTime(iso: string, now: Date, locale: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  return relativeTimeTo(at, now.getTime(), locale)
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
  // by the calendar: 24 hours before half past midnight is two days ago after the night in which the clocks went forward
  if (key === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).toISOString())) return labels.yesterday
  return dateTimeFormat(locale, { dateStyle: 'full' }).format(new Date(iso))
}

/** The inbox of all organisations, not only of the one whose page is open. */
export const INBOX_OF_ALL = '/inbox?all'

/** The bell's badge: the count, "99+" above 99, nothing at 0. */
export function badgeText(count: number | null): string | null {
  if (!count || count <= 0) return null
  return count > 99 ? '99+' : String(count)
}
