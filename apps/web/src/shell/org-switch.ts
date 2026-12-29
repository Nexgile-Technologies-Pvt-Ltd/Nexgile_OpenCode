/** Resolve the new organisation's home. A switch inside Specs keeps the project list. */
export function orgSwitchPath(currentPath: string, slug: string): string {
  // Keep the Specs project-list shortcut. Otherwise let the destination
  // resolve its own enabled products and the person's last choice there.
  const inSpecs = /^\/o\/[^/]+\/specs(?:\/|$)/.test(currentPath)
  return `/o/${encodeURIComponent(slug)}${inSpecs ? '/specs' : ''}`
}

/**
 * The organisation the switcher names and checks: the page's own (`/o/<slug>/…`) when it is one of the person's, else
 * the session's current one. On a page without an organisation in its address, such as the inbox, the session's may be
 * the one that another tab of the same person opened last.
 */
export function switcherOrg<M extends { orgId: string; slug: string }>(memberships: readonly M[], currentOrgId: string | null, currentPath: string): M | undefined {
  const page = /^\/o\/([^/]+)(?:\/|$)/.exec(currentPath)?.[1]
  let slug: string | null = null
  if (page) {
    try {
      slug = decodeURIComponent(page)
    } catch {
      slug = null
    }
  }
  return (slug === null ? undefined : memberships.find(m => m.slug === slug)) ?? memberships.find(m => m.orgId === currentOrgId)
}
