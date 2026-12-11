/**
 * Where the organisation switcher goes (WEB-03 step 8): the chosen organisation's Agents home, or its Specs home when
 * the person is in the Specs area (SPC-16), so switching organisation there switches the project list. Never a page
 * of the old organisation's projects: their keys mean nothing in the other organisation.
 */
export function orgSwitchPath(currentPath: string, slug: string): string {
  const area = /^\/o\/[^/]+\/specs(?:\/|$)/.test(currentPath) ? 'specs' : 'agents'
  return `/o/${encodeURIComponent(slug)}/${area}`
}

/**
 * The organisation the switcher names and checks: the page's own (`/o/<slug>/…`) when it is one of the person's, else
 * the session's current one. The session's `currentOrgId` belongs to the session, not to the tab: another tab of the
 * same person that opens another organisation makes that one current, and this tab's next session read brings it
 * here. Naming it would put another organisation's name, check mark and Settings link over this page.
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
