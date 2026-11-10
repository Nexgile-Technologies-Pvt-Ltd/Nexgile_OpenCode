/**
 * Page health: how many console errors and failed requests a browser session saw over a stretch
 * of time, as one line of model-facing text (BRW-03 uses it for what happened while the user had
 * the page). Wording follows the Coding Agent's page-health line.
 */

export interface PageHealthConsoleEntry { timestamp: number; level: string; message: string }
export interface PageHealthNetworkEntry { timestamp: number; method: string; url: string; status: number; ok: boolean }

/** Requests named in a line, at most; the rest are "and N more". */
export const PAGE_HEALTH_REQUESTS_LISTED = 5
const URL_CHARS = 120

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** A request as the line names it: a URL on the page's origin by its path. */
function requestName(entry: PageHealthNetworkEntry, pageUrl?: string): string {
  let url = entry.url
  try {
    const parsed = new URL(entry.url)
    if (pageUrl && new URL(pageUrl).origin === parsed.origin) url = `${parsed.pathname}${parsed.search}`
  } catch { /* keep the raw URL */ }
  if (url.length > URL_CHARS) url = `${url.slice(0, URL_CHARS - 1)}…`
  return `${entry.method || 'GET'} ${url}${entry.status > 0 ? ` ${entry.status}` : ' (failed)'}`
}

/** The line for the console and network entries logged at or after `since`. */
export function formatPageHealthSince(args: {
  label: string
  since: number
  console: PageHealthConsoleEntry[]
  network: PageHealthNetworkEntry[]
  pageUrl?: string
}): string {
  const errors = args.console.filter(e => e.timestamp >= args.since && e.level === 'error').length
  const failed = args.network.filter(e => e.timestamp >= args.since && !e.ok)
  const parts: string[] = []
  if (errors > 0) parts.push(plural(errors, 'console error', 'console errors'))
  if (failed.length > 0) {
    const names = failed.slice(0, PAGE_HEALTH_REQUESTS_LISTED).map(e => requestName(e, args.pageUrl))
    const more = failed.length - names.length
    parts.push(`${plural(failed.length, 'failed request', 'failed requests')} (${names.join(', ')}${more > 0 ? ` and ${more} more` : ''})`)
  }
  if (parts.length === 0) parts.push('no errors')
  return `${args.label}: ${parts.join(', ')}.`
}
