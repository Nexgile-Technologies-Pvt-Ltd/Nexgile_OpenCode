/**
 * Restoring a deleted organisation from its owners' email (OPS-07 step 3): PLT-12's `org.deletion_scheduled` links to
 * `/o/<slug>/settings/data#restore=<orgId>`. The deleted organisation is no longer among the person's memberships, so
 * `OrgRoute` would show the not-found page; for this address it shows the restore page instead, which calls
 * `POST /api/v1/orgs/:orgId/restore` (owners only, the server decides, and the page reveals nothing before that).
 *
 * A sign-in, the first one or the recent one the restore needs, comes back to the page's path and query only (WEB-03
 * never carries a fragment, which may hold a token), and the id must survive it: the sign-in guard puts it in the query
 * of `returnTo` (`withRestoreInQuery`), and the page moves it from the fragment to the query (`?restore=<orgId>`) as
 * soon as it shows.
 */
export const RESTORE_PARAM = 'restore'

const ORG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATA_PAGE = /^\/o\/([^/]+)\/settings\/data\/?$/

export interface RestoreTarget {
  slug: string
  orgId: string
  /** The id came in the fragment (the email's link), not yet in the query. */
  fromHash: boolean
}

function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part)
  } catch {
    return null
  }
}

/** The organisation a restore address names, or null for any other address. */
export function restoreTargetOf(location: Pick<Location, 'pathname' | 'search' | 'hash'>): RestoreTarget | null {
  const match = DATA_PAGE.exec(location.pathname)
  const slug = match ? decoded(match[1]!) : null
  if (!slug) return null
  const inQuery = new URLSearchParams(location.search).get(RESTORE_PARAM)
  const inHash = new URLSearchParams(location.hash.replace(/^#/, '')).get(RESTORE_PARAM)
  const orgId = inQuery && ORG_ID.test(inQuery) ? inQuery : inHash && ORG_ID.test(inHash) ? inHash : null
  if (!orgId) return null
  return { slug, orgId: orgId.toLowerCase(), fromHash: orgId !== inQuery }
}

/** The restore page's address with the id in the query. */
export function restorePagePath(slug: string, orgId: string): string {
  return `/o/${encodeURIComponent(slug)}/settings/data?${new URLSearchParams({ [RESTORE_PARAM]: orgId.toLowerCase() }).toString()}`
}

/**
 * The page's path and query, with a restore address's id moved from the fragment into the query (the `returnTo` of a
 * sign-in); any other address as it is.
 */
export function withRestoreInQuery(location: Pick<Location, 'pathname' | 'search' | 'hash'>): Pick<Location, 'pathname' | 'search'> {
  const target = restoreTargetOf(location)
  if (!target?.fromHash) return { pathname: location.pathname, search: location.search }
  const query = new URLSearchParams(location.search)
  query.set(RESTORE_PARAM, target.orgId)
  return { pathname: location.pathname, search: `?${query.toString()}` }
}
