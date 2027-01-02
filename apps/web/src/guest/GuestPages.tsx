/**
 * The pages of a guest, `/shared/:orgSlug`, `/shared/:orgSlug/:documentId` (SGN-2.2),
 * `/shared/:orgSlug/changes/:requestId` (SCP-3) and `/shared/:orgSlug/questions/:setId` (SCP-6), and who gets them:
 *
 * - a guest of the organisation: the list, the document, the change request they are to decide, or their questions;
 * - a member of it (somebody who was a guest and joined since): the organisation's own pages, where their roles count,
 *   and their questions on the page that members answer on;
 * - anyone else, and an organisation that does not exist: one page that says that nothing is shared here, with the
 *   address they are signed in with. It is the same for all of them, so it tells nothing about the organisation.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { loadSignInMethods } from '../pages/email-sign-in'
import { otherAccountUrl } from '../pages/invitation-link'
import { Notice, PageColumn, SecondaryButton } from '../pages/page-parts'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { currentReturnTo } from '../shell/return-to'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { sessionStore, useSession } from '../shell/session'
import { SessionErrorScreen } from '../shell/SignedInRoute'
import { bySlug, useSlugOfToday } from '../shell/slug-of-today'
import { GuestOfOrg } from '../specs/personal-data/PersonalDataHint'
import { GuestChangePage } from './GuestChangePage'
import { GuestDocumentPage } from './GuestDocumentPage'
import { GuestHomePage } from './GuestHomePage'
import { GuestQuestionsPage } from './GuestQuestionsPage'
import { guestOrgs, useGuestOrgs } from './orgs'
import { isGuestDocumentId, memberQuestionsPath } from './paths'

export default function GuestPages({ params }: ShellPageProps) {
  const slug = params.orgSlug ?? ''
  const { documentId, requestId, setId } = params
  const { session } = useSession()
  const state = useGuestOrgs(true)
  const [asked, setAsked] = useState<string | null>(null)
  const org = guestOrgs.bySlug(slug)
  const member = bySlug(session?.memberships, slug)
  useSlugOfToday(slug, org)

  // what the tab knows may be older than the invitation: asked once more before the page says that nothing is here
  const missing = !org && !member && state.status === 'ready' && asked !== slug
  useEffect(() => {
    if (!missing) return
    let live = true
    void guestOrgs.refresh().then(() => live && setAsked(slug))
    return () => {
      live = false
    }
  }, [missing, slug])

  const memberSlug = !org && state.status !== 'unknown' ? member?.slug : undefined
  useEffect(() => {
    if (memberSlug !== undefined) navigateShell(setId !== undefined && isGuestDocumentId(setId) ? memberQuestionsPath(memberSlug, setId.toLowerCase()) : `/o/${encodeURIComponent(memberSlug)}/specs`, { replace: true })
  }, [memberSlug, setId])

  if (org) {
    if (requestId !== undefined && isGuestDocumentId(requestId)) return <GuestChangePage key={`${org.orgId}:${requestId}`} org={org} requestId={requestId.toLowerCase()} />
    if (setId !== undefined && isGuestDocumentId(setId)) return <GuestQuestionsPage key={`${org.orgId}:${setId}`} org={org} setId={setId.toLowerCase()} />
    if (requestId !== undefined || setId !== undefined) return <NothingShared email={session?.user.email ?? null} />
    if (documentId === undefined) return <GuestHomePage key={org.orgId} org={org} />
    // DSI-6: what they write about it is told apart by the organisation's rules for personal data, as a member's is
    const page = (id: string) => <GuestOfOrg.Provider value={org.orgId}><GuestDocumentPage key={`${org.orgId}:${id}`} org={org} documentId={id.toLowerCase()} /></GuestOfOrg.Provider>
    return isGuestDocumentId(documentId) ? page(documentId) : <NothingShared email={session?.user.email ?? null} />
  }
  if (state.status === 'error') return <SessionErrorScreen error={state.error} onRetry={() => void guestOrgs.refresh()} />
  if (state.status === 'unknown' || missing || member) return <LoadingScreen />
  return <NothingShared email={session?.user.email ?? null} />
}

export function NothingShared({ email }: { email: string | null }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [leaving, setLeaving] = useState(false)
  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.guest.nothing.title')}</h1>
      <Notice tone="info">
        {t('web.guest.nothing.description')}{' '}
        {email && t('web.invite.signedInAs', { email })}
      </Notice>
      <div data-guest-nothing="">
        <SecondaryButton
          disabled={leaving}
          onClick={async () => {
            setLeaving(true)
            await sessionStore.signOut({ next: otherAccountUrl(currentReturnTo(), await loadSignInMethods(platform)) })
          }}
        >
          {t('web.invite.useAnotherAccount')}
        </SecondaryButton>
      </div>
    </PageColumn>
  )
}
