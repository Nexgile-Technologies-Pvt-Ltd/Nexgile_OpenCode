const BROWSE_CURSOR_PREFIX = 'browse:'
const SEARCH_WARNING = 'Search is unavailable; showing matching entries from catalog browsing.'

/** Keep browsing usable when a registry's search index fails but its listing works.
 * Callers must apply the query locally and surface searchError as a partial-source warning.
 * Only transient failures qualify; authentication and rate limits retain their normal handling.
 */
export async function withBrowseFallback<T extends { next: string | null }>(
  query: string,
  cursor: string | null,
  fetchPage: (query: string, cursor: string | null) => Promise<T>,
): Promise<T & { searchError?: string }> {
  const browsing = !!query && !!cursor?.startsWith(BROWSE_CURSOR_PREFIX)
  let page: T
  let searchError: string | undefined = browsing ? SEARCH_WARNING : undefined
  try {
    page = await fetchPage(browsing ? '' : query, browsing ? cursor!.slice(BROWSE_CURSOR_PREFIX.length) : cursor)
  } catch (error) {
    const failure = error as { kind?: string; status?: number }
    if (!query || browsing || !(failure?.kind === 'network' || (failure?.status !== undefined && failure.status >= 500 && failure.status < 600))) throw error
    page = await fetchPage('', null)
    searchError = SEARCH_WARNING
  }
  return {
    ...page,
    ...(searchError ? { searchError, next: page.next ? `${BROWSE_CURSOR_PREFIX}${page.next}` : null } : {}),
  }
}
