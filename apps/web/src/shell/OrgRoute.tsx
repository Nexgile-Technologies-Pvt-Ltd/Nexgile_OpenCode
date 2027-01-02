/**
 * The guard of every `/o/:orgSlug/…` route (WEB-03 step 7), inside the sign-in guard:
 *
 * - a slug that an organisation of the person's had before leads to the same page under its slug of today (`useSlugOfToday`): links that
 *   were sent before the change, and the tabs that were open;
 * - a slug that is not one of the person's memberships shows the not-found page, the same page an
 *   organisation that does not exist gets, so nothing is revealed; a guest of the organisation (SGN-2.2), who
 *   followed a member's link, goes to what it shared with them; with a role on a project (SGN-10) that project's pages
 *   (`/o/<slug>/specs/<KEY>…`) open for them as for a member, with the least role in the organisation; the settings
 *   page of a step of the setup opens for whoever it was handed to (docs/cloud/setup.md);
 * - when the slug's organisation is not the session's current one, `me.currentOrg.set` runs before
 *   the page shows (the switcher only navigates; this is where the switch happens); when nobody answers it, the error
 *   screen offers Retry and asks again by itself (`ask-again.ts`); a service that answers and cannot write it down keeps no page back (`setCurrentOrg`);
 * - the pages below read their organisation with `useCurrentOrg()` (WEB-04, WEB-07, SPC pages), and in a person's
 *   personal space they read the personal wording of every sentence that has one (`space-wording.tsx`, ADR 0014);
 * - somebody who is taken out of the organisation while a page of it is open reads that they are no member any more, with what they had typed
 *   (`event: me` of the notification stream reads the session again, `notifications/runtime.ts`);
 * - an organisation an operator suspended (OPS-13, the membership's `suspended`) shows the suspension page instead,
 *   without the switch (its routes answer 403 `org_suspended`);
 * - a deleted organisation is no longer a membership: its owners' email links to
 *   `/o/<slug>/settings/data#restore=<orgId>`, where the restore page shows instead of the not-found page (OPS-07,
 *   `privacy/restore-target.ts`); it asks nothing before its button is pressed, so it reveals nothing either.
 */
import { createContext, lazy, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MySetupHandover, OrgRole } from '@nexgile/platform-client'
import { useGuestOrgs, guestOrgs } from '../guest/orgs'
import { guestHomePath } from '../guest/paths'
import { restoreTargetOf } from '../privacy/restore-target'
import { handoverOf, useSetupHandovers } from '../setup-step/handovers'
import { STEP_ROLES, stepOfPath } from '../setup-step/steps'
import { askUntilItWorks } from './ask-again'
import { isHandledBySession, statusOf } from './errors'
import { LoadingScreen } from './LoadingScreen'
import { wordsOfGone } from './kept-typing'
import NotFoundPage from './NotFoundPage'
import { navigateShell, useShellHash, useShellPath } from './router'
import { sessionStore, useSession, type Membership, type SessionStore } from './session'
import { SessionErrorScreen } from './SignedInRoute'
import { bySlug, useSlugOfToday } from './slug-of-today'
import { SpaceWording, WordingOfOrg } from './space-wording'
import { SuspendedPage } from './SuspendedPage'

export interface CurrentOrg {
  orgId: string
  slug: string
  name: string
  role: OrgRole
  /** An administrator lets them approve in Studio, whatever their role: ask `memberAllows(org, …)` for what is approved there. */
  studioApprover?: boolean
  /** An administrator lets them read the audit log, whatever their role (`memberAllows`). */
  auditor?: boolean
  /** What the organisation's own roles let them do on top of `role` (`memberAllows`, never the name of a role). */
  rights?: readonly string[]
  /** The person's personal space (ADR 0014): theirs alone. Pages show `spaceName()` for it, not `name`. */
  personal: boolean
  /** SGN-10: they are no member but a guest with a role on some of its projects, whose pages are all of it that is theirs. */
  guest?: true
  /**
   * A step of its setup was handed to them (docs/cloud/setup.md), and this is that step's page: `role` is the one whose
   * controls the page shows, and the page leaves out what stays with the organisation's own people.
   */
  handedStep?: MySetupHandover
}

const CurrentOrgContext = createContext<CurrentOrg | null>(null)

const RestoreOrgPage = lazy(() => import('../privacy/RestoreOrgPage'))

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

/** The project whose page is at `path` (`/o/<slug>/specs/<KEY>…`): its key in capitals; null for a page of the organisation. */
export const projectKeyOfPath = (path: string): string | null => /^\/o\/[^/]+\/specs\/([A-Za-z][A-Za-z0-9]{1,9})(?:\/|$)/.exec(path)?.[1]?.toUpperCase() ?? null

/**
 * SGN-10: whether a guest with a role on `projects` may stay at `path`: a page of one of them, or the page that searches
 * them. The search box of a project leads there ("See all results"), and the server answers from those projects alone.
 */
export function isGuestsPage(path: string, projects: readonly { key: string }[] | undefined): boolean {
  if (!projects?.length) return false
  if (/^\/o\/[^/]+\/specs\/search\/?$/.test(path)) return true
  const key = projectKeyOfPath(path)
  return key !== null && projects.some(project => project.key === key)
}

/** No organisation of the person's: the restore page at the address of the deletion email's link, also one opened in this tab. */
function NotMine({ slug, left, children }: { slug: string; left?: string; children: ReactNode }) {
  useShellHash()
  const restore = typeof window === 'undefined' ? null : restoreTargetOf(window.location)
  return restore && restore.slug === slug ? <RestoreOrgPage target={restore} /> : <NotAMember slug={slug} left={left}>{children}</NotAMember>
}

/** The organisation as the page of a step sees it that was handed to the person, who may be no member (`HandedStep.tsx`). */
export function HandedOrg({ handover, children }: { handover: MySetupHandover; children: ReactNode }) {
  const value = useMemo<CurrentOrg>(() => ({ orgId: handover.orgId, slug: handover.slug, name: handover.orgName, role: STEP_ROLES[handover.step], personal: false, handedStep: handover }), [handover])
  return <CurrentOrgContext.Provider value={value}>{children}</CurrentOrgContext.Provider>
}

/** An organisation the person does not belong to: the page of a step of its setup that was handed to them, else what a guest has. */
function NotAMember({ slug, left, children }: { slug: string; left?: string; children: ReactNode }) {
  const step = stepOfPath(useShellPath())
  const { status, items } = useSetupHandovers(step !== null)
  if (step === null) return <GuestOrNobody slug={slug} left={left}>{children}</GuestOrNobody>
  if (status === 'unknown') return <LoadingScreen />
  const handover = handoverOf(items, slug, step)
  return handover ? <HandedOrg handover={handover}>{children}</HandedOrg> : <GuestOrNobody slug={slug} left={left}>{children}</GuestOrNobody>
}

/** Its guest goes to the guest's page, their project's or its search, anyone else finds nothing. */
function GuestOrNobody({ slug, left, children }: { slug: string; left?: string; children: ReactNode }) {
  const { status } = useGuestOrgs(true)
  const path = useShellPath()
  const guest = guestOrgs.bySlug(slug)
  useSlugOfToday(slug, guest)
  const theirs = isGuestsPage(path, guest?.projects)
  const [orgId, name, slugNow] = [guest?.orgId, guest?.name, guest?.slug ?? slug]
  const value = useMemo<CurrentOrg | null>(() => (orgId && name !== undefined ? { orgId, slug: slugNow, name, role: 'viewer', personal: false, guest: true } : null), [orgId, slugNow, name])
  useEffect(() => {
    if (guest && !theirs) navigateShell(guestHomePath(slugNow), { replace: true })
  }, [guest, theirs, slugNow])
  if (value && theirs) return <CurrentOrgContext.Provider value={value}>{children}</CurrentOrgContext.Provider>
  return guest || status === 'unknown' ? <LoadingScreen /> : <NotFoundPage left={left} />
}

/** The name of the organisation whose pages this tab showed until the person was no member any more. What they typed is read while its page stands. */
function useLeftOrg(slug: string, org: CurrentOrg | null): string | undefined {
  const path = useShellPath()
  const shown = useRef<{ slug: string; name: string } | null>(null)
  if (org) {
    shown.current = { slug, name: org.name }
    return undefined
  }
  if (shown.current?.slug !== slug) return undefined
  wordsOfGone(path)
  return shown.current.name
}

type Switch = { orgId: string; round: number; status: 'switching' | 'done' } | { orgId: string; round: number; status: 'failed'; error: unknown }

const currentOrgOf = (org: Membership): CurrentOrg => ({ orgId: org.orgId, slug: org.slug, name: org.name, role: org.role, studioApprover: org.studioApprover === true, auditor: org.auditor === true, ...(org.rights ? { rights: org.rights } : {}), personal: org.personal === true })

/** The organisation for a part of its settings that opens in a chat of Cowork: that page is drawn by the shared app, outside `OrgRoute`. Nothing for anybody else. */
export function WithinOrg({ slug, children }: { slug: string; children: ReactNode }) {
  const org = bySlug(useSession().session?.memberships, slug)
  if (!org) return null
  return (
    <CurrentOrgContext.Provider value={currentOrgOf(org)}>
      <WordingOfOrg orgId={org.orgId} personal={org.personal === true}>{children}</WordingOfOrg>
    </CurrentOrgContext.Provider>
  )
}

export function OrgRoute({ slug, children, store = sessionStore }: { slug: string; children: ReactNode; store?: SessionStore }) {
  const { session } = useSession(store)
  const org = bySlug(session?.memberships, slug)
  useSlugOfToday(slug, org)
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

  const isFailed = !current && !suspended && state?.status === 'failed' && state.orgId === orgId && state.round === round
  useEffect(() => {
    if (!isFailed || !orgId) return
    const again = async (): Promise<boolean> => {
      try {
        await store.setCurrentOrg(orgId)
        return true
      } catch (error) {
        if (statusOf(error) === 404 || statusOf(error) === 403) await store.refresh()
        return false
      }
    }
    return askUntilItWorks(again, () => setState({ orgId, round, status: 'done' }))
  }, [isFailed, orgId, round, store])

  // One value per organisation and role (the session's array is new after every refresh)
  const orgKey = org ? `${org.orgId}\n${org.slug}\n${org.role}\n${org.name}\n${org.personal === true}\n${org.studioApprover === true}\n${org.auditor === true}\n${org.rights?.join() ?? '-'}` : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the membership's fields above
  const value = useMemo<CurrentOrg | null>(() => (org ? currentOrgOf(org) : null), [orgKey])

  const left = useLeftOrg(slug, value)
  if (!org || !value) {
    return <NotMine slug={slug} left={left}>{children}</NotMine>
  }
  if (suspended) {
    return (
      <SpaceWording personal={org.personal === true}>
        <SuspendedPage orgName={org.name} others={(session?.memberships ?? []).filter(m => m.orgId !== org.orgId && !m.suspended)} />
      </SpaceWording>
    )
  }
  const mine = state && state.orgId === org.orgId && state.round === round ? state : null
  // Shown once the session names it, or once the switch answered (a platform that still names
  // another organisation does not hold the page back)
  if (!current && mine?.status !== 'done') {
    if (mine?.status === 'failed') return <SessionErrorScreen error={mine.error} onRetry={() => setRound(n => n + 1)} />
    return <LoadingScreen />
  }
  // A personal space's pages read their own wording of every sentence that names the space (ADR 0014)
  return (
    <CurrentOrgContext.Provider value={value}>
      <WordingOfOrg orgId={value.orgId} personal={value.personal}>{children}</WordingOfOrg>
    </CurrentOrgContext.Provider>
  )
}
