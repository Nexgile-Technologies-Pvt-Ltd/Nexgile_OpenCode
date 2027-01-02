/**
 * An organisation can change its URL name, and the links that were sent before hold the old one: in emails, pull requests, tickets and chats. The session
 * and the list of a guest's organisations name the older ones (`formerSlugs`), so such a link opens the page that it always meant, and the
 * address says the name of today. Once another organisation has taken the old name, it is that one's.
 */
import { useEffect } from 'react'
import { navigateShell } from './router'

/** The organisation that an address means: the one with this slug, else the one that had it before. */
export const bySlug = <T extends { slug: string; formerSlugs?: readonly string[] }>(orgs: readonly T[] | undefined, slug: string | null | undefined): T | undefined =>
  !slug ? undefined : orgs?.find(org => org.slug === slug) ?? orgs?.find(org => org.formerSlugs?.includes(slug))

/** The same address with another slug. */
export const withSlug = (slug: string, { pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): string =>
  `${pathname.replace(/^(\/(?:o|shared|answer)\/)[^/]+/, (_, start: string) => `${start}${encodeURIComponent(slug)}`)}${search}${hash}`

/** Where the address still has an older name of `org`, only the address changes: the page stays as it stands, with what is typed there. */
export function useSlugOfToday(slug: string, org: { slug: string } | undefined): void {
  const now = org && org.slug !== slug ? org.slug : null
  useEffect(() => {
    if (now !== null) navigateShell(withSlug(now, window.location), { replace: true, asked: true })
  }, [now])
}
