/** Where a document of Specs stands in the web app. */
const PAGES: Record<string, string> = { product: 'product', steering: 'product', system_design: 'design', skill: 'skills', feature: 'features' }

/** Behind `/o/<organisation>`: `/specs/SHOP/s/returns/requirements`. Null for a kind without a page. */
export function documentPath(projectKey: string, d: { id: string; kind: string; name: string | null; specSlug: string | null }): string | null {
  const home = `/specs/${encodeURIComponent(projectKey)}`
  if (d.specSlug) return `${home}/s/${encodeURIComponent(d.specSlug)}/${d.kind === 'contract' ? `contract/${d.id}` : d.kind}`
  return PAGES[d.kind] && d.name ? `${home}/${PAGES[d.kind]}/${encodeURIComponent(d.name)}` : null
}
