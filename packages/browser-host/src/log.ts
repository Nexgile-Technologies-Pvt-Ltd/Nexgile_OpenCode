/**
 * Where the browser host logs: the runner's log in the cloud, nothing in tests. A line names a page
 * by its host only, never its path or query (RUN-06 observability), so no token in a URL is logged.
 */

export interface BrowserHostLog {
  info(message: string, ...rest: unknown[]): void
  warn(message: string, ...rest: unknown[]): void
  error(message: string, ...rest: unknown[]): void
}

export const SILENT_LOG: BrowserHostLog = { info: () => {}, warn: () => {}, error: () => {} }

/** A URL as a log line may name it: the scheme and host, without path, query or user name. */
export function hostForLog(url: string | undefined | null): string {
  if (!url) return 'none'
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return `${parsed.protocol}//${parsed.host}`
    return parsed.protocol.replace(/:$/, '')
  } catch {
    return 'invalid'
  }
}
