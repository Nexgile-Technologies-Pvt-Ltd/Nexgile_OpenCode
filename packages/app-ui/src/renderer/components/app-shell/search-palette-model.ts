/**
 * Which pages the tab All of the search palette lists of its own.
 *
 * Every page is an `html` creation (ART-05), so the creation's row is already there, with its type and age, and it
 * opens the viewer with history, comments and permissions. A page gets a row of its own only as long as its creation
 * is not listed. The tab Pages lists every page.
 */
export function pagesWithoutCreation<P extends { config: { slug: string } }>(
  pages: readonly P[],
  artifacts: readonly { id: string }[],
): P[] {
  const listed = new Set(artifacts.map(a => a.id))
  return pages.filter(p => !listed.has(p.config.slug))
}
