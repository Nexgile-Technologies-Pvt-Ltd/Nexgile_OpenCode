/** Dates on the settings pages, in the person's language and time zone (`Intl.DateTimeFormat`). */

/** "1 Dec 2026", or null for a time that does not parse. */
export function formatDate(iso: string, locale: string, timeZone?: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  return format(new Date(at), locale, { dateStyle: 'medium' }, timeZone)
}

/** "1 Dec 2026, 14:05", or null for a time that does not parse. */
export function formatShortDateTime(iso: string, locale: string, timeZone?: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  return format(new Date(at), locale, { dateStyle: 'medium', timeStyle: 'short' }, timeZone)
}

/** "1 December 2026 at 14:05". */
export function formatDateTime(at: Date, locale: string, timeZone?: string): string {
  return format(at, locale, { dateStyle: 'long', timeStyle: 'short' }, timeZone)
}

function format(at: Date, locale: string, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  const withZone = timeZone ? { ...options, timeZone } : options
  try {
    return new Intl.DateTimeFormat(locale, withZone).format(at)
  } catch {
    return new Intl.DateTimeFormat('en', withZone).format(at)
  }
}
