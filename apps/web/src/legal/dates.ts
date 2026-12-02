/** A legal document's version (`YYYY-MM-DD`, the date it takes effect) as a date in the reader's language (OPS-14). */
export function formatLegalDate(version: string, language: string): string {
  const date = new Date(`${version}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return version
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(date)
  } catch {
    return version
  }
}
