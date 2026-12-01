/**
 * Where the organisation switcher goes (WEB-03 step 8): the chosen organisation's Agents home, or its Specs home when
 * the person is in the Specs area (SPC-16), so switching organisation there switches the project list. Never a page
 * of the old organisation's projects: their keys mean nothing in the other organisation.
 */
export function orgSwitchPath(currentPath: string, slug: string): string {
  const area = /^\/o\/[^/]+\/specs(?:\/|$)/.test(currentPath) ? 'specs' : 'agents'
  return `/o/${encodeURIComponent(slug)}/${area}`
}
