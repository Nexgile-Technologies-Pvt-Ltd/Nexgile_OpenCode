/** Dates on the settings pages, in the person's language and time zone (`Intl.DateTimeFormat` from `../format`). */
import { dateTimeFormat } from '../format'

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

/** "1 Dec 2026, 14:05:09.107", or null for a time that does not parse. */
export function formatExactTime(iso: string, locale: string, timeZone?: string): string | null {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  return format(new Date(at), locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 }, timeZone)
}

/** "1 December 2026 at 14:05". */
export function formatDateTime(at: Date, locale: string, timeZone?: string): string {
  return format(at, locale, { dateStyle: 'long', timeStyle: 'short' }, timeZone)
}

/** A table formats up to three dates a row, so each formatter is made once (`dateTimeFormat` keeps them). */
function format(at: Date, locale: string, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  return dateTimeFormat(locale, timeZone ? { ...options, timeZone } : options).format(at)
}
