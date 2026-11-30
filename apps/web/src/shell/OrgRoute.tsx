/**
 * The guard of every `/o/:orgSlug/…` route (WEB-03 step 7), inside the sign-in guard:
 *
 * - a slug that is not one of the person's memberships shows the not-found page, the same page an
 *   organisation that does not exist gets, so nothing is revealed;
 * - when the slug's organisation is not the session's current one, `me.currentOrg.set` runs before
 *   the page shows (the switcher only navigates; this is where the switch happens);
 * - the pages below read their organisation with `useCurrentOrg()` (WEB-04, WEB-07, SPC pages);
 * - an organisation an operator suspended (OPS-13, the membership's `suspended`) shows the suspension page instead,
 *   without the switch (its routes answer 403 `org_suspended`).
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { OrgRole } from '@nexgile/platform-client'
import { isHandledBySession, statusOf } from './errors'
import { LoadingScreen } from './LoadingScreen'
import NotFoundPage from './NotFoundPage'
import { sessionStore, useSession, type SessionStore } from './session'
import { SessionErrorScreen } from './SignedInRoute'
import { SuspendedPage } from './SuspendedPage'

export interface CurrentOrg {
  orgId: string
  slug: string
  name: string
  role: OrgRole
}

const CurrentOrgContext = createContext<CurrentOrg | null>(null)

/** The organisation of the `/o/:orgSlug/…` page this is under, or null outside `OrgRoute`. */
export function useOptionalCurrentOrg(): CurrentOrg | null {
  return useContext(CurrentOrgContext)
}

/** The organisation of the `/o/:orgSlug/…` page this is under. Throws outside `OrgRoute`. */
export function useCurrentOrg(): CurrentOrg {
  const org = useContext(CurrentOrgContext)
  if (!org) throw new Error('useCurrentOrg() is used outside an /o/:orgSlug/… route')
  return org
}

type Switch = { orgId: string; round: number; status: 'switching' | 'done' } | { orgId: string; round: number; status: 'failed'; error: unknown }

export function OrgRoute({ slug, children, store = sessionStore }: { slug: string; children: ReactNode; store?: SessionStore }) {
  const { session } = useSession(store)
  const org = session?.memberships.find(m => m.slug === slug)
  const orgId = org?.orgId
  const current = !!orgId && session?.currentOrgId === orgId
  const suspended = org?.suspended === true
  const [round, setRound] = useState(0)
  const [state, setState] = useState<Switch | null>(null)
  // One switch per organisation and Retry: a platform that keeps naming another current
  // organisation never makes this loop
  const tried = useRef<string | null>(null)

  useEffect(() => {
    if (!orgId || current || suspended) return
    const key = `${orgId}:${round}`
    if (tried.current === key) return
    tried.current = key
    let cancelled = false
    setState({ orgId, round, status: 'switching' })
    store.setCurrentOrg(orgId).then(
      () => {
        if (!cancelled) setState({ orgId, round, status: 'done' })
      },
      async (error: unknown) => {
        if (cancelled || isHandledBySession(error)) return
        // No longer a member (404, 403): the session, read again, shows the not-found page
        if (statusOf(error) === 404 || statusOf(error) === 403) {
          await store.refresh()
          return
        }
        setState({ orgId, round, status: 'failed', error })
      },
    )
    return () => {
      cancelled = true
    }
  }, [orgId, current, suspended, round, store])

  // One value per organisation and role (the session's array is new after every refresh)
  const orgKey = org ? `${org.orgId}\n${org.slug}\n${org.role}\n${org.name}` : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the membership's fields above
  const value = useMemo<CurrentOrg | null>(() => (org ? { orgId: org.orgId, slug: org.slug, name: org.name, role: org.role } : null), [orgKey])

  if (!org || !value) return <NotFoundPage />
  if (suspended) return <SuspendedPage orgName={org.name} others={(session?.memberships ?? []).filter(m => m.orgId !== org.orgId && !m.suspended)} />
  const mine = state && state.orgId === org.orgId && state.round === round ? state : null
  // Shown once the session names it, or once the switch answered (a platform that still names
  // another organisation does not hold the page back)
  if (!current && mine?.status !== 'done') {
    if (mine?.status === 'failed') return <SessionErrorScreen error={mine.error} onRetry={() => setRound(n => n + 1)} />
    return <LoadingScreen />
  }
  return <CurrentOrgContext.Provider value={value}>{children}</CurrentOrgContext.Provider>
}
