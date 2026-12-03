/** A legal document's version (`YYYY-MM-DD`, the date it takes effect) as a date in the reader's language (OPS-14). */
import { dateTimeFormat } from '../format'

export function formatLegalDate(version: string, language: string): string {
  const date = new Date(`${version}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return version
  return dateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(date)
}
