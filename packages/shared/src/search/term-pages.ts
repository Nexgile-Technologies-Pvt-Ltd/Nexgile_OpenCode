import { normalizeSearchText } from './text'

/** Retrieve a union of word searches from APIs that only support a literal phrase.
 * Callers must filter with the full query, deduplicate and rank before displaying.
 * Each word keeps its own cursor so exhausted streams are never restarted.
 */
export async function withSearchTerms<T extends { next: string | null }>(
  query: string,
  cursor: string | null,
  fetchPage: (term: string, cursor: string | null) => Promise<T>,
  merge: (pages: T[], next: string | null) => T,
): Promise<T> {
  const terms = [...new Set(normalizeSearchText(query).split(' ').filter(Boolean))]
  if (terms.length <= 1) return fetchPage(terms[0] ?? '', cursor)
  let positions: Array<string | null> = terms.map(() => '')
  if (cursor) {
    const saved: unknown = JSON.parse(cursor)
    if (!Array.isArray(saved) || saved.length !== terms.length || saved.some(p => p !== null && typeof p !== 'string')) {
      throw new Error('Invalid search continuation')
    }
    positions = saved
  }
  const pages: T[] = []
  // Limit concurrent upstream calls for long queries.
  for (let start = 0; start < terms.length; start += 3) {
    const batch = await Promise.all(terms.slice(start, start + 3).map(async (term, offset) => {
      const index = start + offset
      if (positions[index] === null) return null
      const page = await fetchPage(term, positions[index] || null)
      positions[index] = page.next
      return page
    }))
    for (const page of batch) if (page) pages.push(page)
  }
  return merge(pages, positions.some(p => p !== null) ? JSON.stringify(positions) : null)
}
