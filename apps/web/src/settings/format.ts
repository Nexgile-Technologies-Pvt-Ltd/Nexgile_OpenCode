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

/**
 * One formatter per language, style and time zone: making an `Intl.DateTimeFormat` costs far more than using one, and
 * a table formats up to three dates a row (500 secrets took over 500 ms to render in WebKit, most of it here).
 */
const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(locale: string, options: Intl.DateTimeFormatOptions, timeZone?: string): Intl.DateTimeFormat {
  const key = `${locale}|${options.dateStyle ?? ''}|${options.timeStyle ?? ''}|${timeZone ?? ''}`
  let found = formatters.get(key)
  if (!found) {
    const withZone = timeZone ? { ...options, timeZone } : options
    try {
      found = new Intl.DateTimeFormat(locale, withZone)
    } catch {
      found = new Intl.DateTimeFormat('en', withZone)
    }
    formatters.set(key, found)
  }
  return found
}

function format(at: Date, locale: string, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  return formatter(locale, options, timeZone).format(at)
}
