/**
 * `/invite#token=…` (WEB-03 step 9). The token is read from the fragment and taken out of the
 * address bar at once (`invite-token.ts`).
 *
 * - Signed out: the token waits in `sessionStorage` while the person signs in on the sign-in page with
 *   `returnTo=/invite` (the token never goes into `returnTo`).
 * - Signed in: `invitations.lookup` shows the organisation, who invited, the role and the expiry.
 *   For another email address the page says so and offers "Use another account" (sign out, then
 *   the sign-in page or the account chooser, the token kept); Accept is never offered then.
 * - Someone without a name gives it first, with Accept as that form's button: once they have accepted they have a
 *   space, so `/welcome`, which asks for it, never shows.
 * - Accept (`invitations.accept`, one request at a time) refreshes the session and goes to the
 *   organisation's Agents home; each refusal has its own message (`invite.ts`).
 * - Names (organisation, inviter) are React text, cut to 80 characters, the whole value in `title`.
 */
import { dateTimeFormat } from '../format'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InvitableRole } from '@nexgile/platform-client'
import { nameProps } from '../shell/display'
import { useFragmentLinks } from '../shell/fragment-link'
import { clearPendingInvitation, isInvitationToken, readInvitationToken, savePendingInvitation } from '../shell/invite-token'
import { LoadingScreen } from '../shell/LoadingScreen'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore, useSession } from '../shell/session'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'
import { loadSignInMethods } from './email-sign-in'
import { invitationSignInPath, otherAccountUrl } from './invitation-link'
import { InvitationAccept, lookupProblem, problemKey, type InviteProblem } from './invite'
import { InvitedName } from './NameForm'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from './page-parts'

interface Lookup {
  orgName: string
  inviterName: string | null
  role: InvitableRole
  expiresAt: string
  emailMatches: boolean
}

type LookupState = { status: 'loading' } | { status: 'done'; invitation: Lookup } | { status: 'failed'; problem: InviteProblem }

/** The organisation's Agents home after joining it: its slug from the refreshed session, else `/`. */
async function goToOrg(orgId: string | undefined): Promise<void> {
  await sessionStore.refresh()
  const org = orgId ? sessionStore.snapshot().session?.memberships.find(m => m.orgId === orgId) : undefined
  navigateShell(org ? `/o/${encodeURIComponent(org.slug)}/agents` : '/', { replace: true })
}

export default function InvitePage() {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const heading = usePageHeadingFocus()
  const [token, setToken] = useState(() => readInvitationToken())
  const { state, session, error, refresh } = useSession()
  const [lookup, setLookup] = useState<LookupState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [accepting, setAccepting] = useState(false)
  const [refusal, setRefusal] = useState<InviteProblem | null>(null)
  const [leaving, setLeaving] = useState(false)
  const accept = useRef(new InvitationAccept(platform)).current
  const wellFormed = !!token && isInvitationToken(token)

  // Another invitation's link opened in this tab: that one from here on
  useFragmentLinks(() => {
    setToken(readInvitationToken())
    setRefusal(null)
    setRound(n => n + 1)
  })

  // Signed out: keep the token for the round trip through the sign-in
  useEffect(() => {
    if (state === 'signed-out' && token && wellFormed) savePendingInvitation(token)
  }, [state, token, wellFormed])

  useEffect(() => {
    if (state !== 'signed-in' || !token || !wellFormed) return
    let cancelled = false
    setLookup({ status: 'loading' })
    platform.call('invitations.lookup', { body: { token } }).then(
      invitation => {
        if (!cancelled) setLookup({ status: 'done', invitation })
      },
      (failure: unknown) => {
        if (cancelled) return
        const problem = lookupProblem(failure)
        if (problem.kind === 'noLongerValid') clearPendingInvitation()
        setLookup({ status: 'failed', problem })
      },
    )
    return () => {
      cancelled = true
    }
  }, [state, token, wellFormed, round])

  const expires = useMemo(() => {
    if (lookup.status !== 'done') return ''
    try {
      return dateTimeFormat(i18n.language || 'en', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(lookup.invitation.expiresAt))
    } catch {
      return lookup.invitation.expiresAt
    }
  }, [lookup, i18n.language])

  async function onAccept() {
    if (!token || accept.inFlight) return
    setAccepting(true)
    setRefusal(null)
    const outcome = await accept.accept(token)
    if (outcome.kind === 'accepted') {
      clearPendingInvitation()
      await goToOrg(outcome.orgId)
      return
    }
    if (outcome.kind === 'refused') {
      const problem = outcome.problem
      if (problem.kind === 'alreadyMember') {
        clearPendingInvitation()
        await goToOrg(problem.orgId)
        return
      }
      if (problem.kind !== 'handled') setRefusal(problem)
    }
    setAccepting(false)
  }

  async function switchAccount() {
    if (!token || leaving) return
    setLeaving(true)
    savePendingInvitation(token)
    await sessionStore.signOut({ next: otherAccountUrl('/invite', await loadSignInMethods(platform)) })
  }

  const title = <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.invite.title')}</h1>

  if (!token) {
    return (
      <PageColumn>
        {title}
        <p className="text-label-sm text-foreground/70">{t('web.invite.missing')}</p>
      </PageColumn>
    )
  }
  if (!wellFormed) {
    return (
      <PageColumn>
        {title}
        <Notice>{t('web.invite.malformed')}</Notice>
      </PageColumn>
    )
  }
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'loading') return <LoadingScreen />
  // OPS-14: someone new accepts the legal documents first; the invitation is looked up once they have
  if (state === 'legal') return <AcceptScreen />
  if (state === 'signed-out') {
    return (
      <PageColumn>
        {title}
        <p className="text-label-sm text-foreground/70">{t('web.invite.signInToAccept')}</p>
        <div>
          <PrimaryButton onClick={() => navigateShell(invitationSignInPath('/invite'))}>{t('web.invite.signIn')}</PrimaryButton>
        </div>
      </PageColumn>
    )
  }
  if (lookup.status === 'loading') return <LoadingScreen />
  if (lookup.status === 'failed') {
    const problem = lookup.problem
    if (problem.kind === 'handled') return <LoadingScreen />
    return (
      <PageColumn>
        {title}
        <Notice>{t(problemKey(problem), problem.kind === 'rateLimited' ? { seconds: problem.seconds } : problem.kind === 'unexpected' ? { requestId: problem.requestId } : undefined)}</Notice>
        {problem.kind !== 'noLongerValid' && problem.kind !== 'malformed' && (
          <div>
            <SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.shell.retry')}</SecondaryButton>
          </div>
        )}
      </PageColumn>
    )
  }

  const invitation = lookup.invitation
  const wrongEmail = !invitation.emailMatches || refusal?.kind === 'wrongEmail'
  const gone = refusal?.kind === 'noLongerValid'
  return (
    <PageColumn>
      {title}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 rounded-md border border-border p-4 text-label-sm" data-invitation="">
        <dt className="text-foreground/65">{t('web.invite.organisation')}</dt>
        <dd className="min-w-0 truncate font-medium" data-invitation-org="" {...nameProps(invitation.orgName)} />
        <dt className="text-foreground/65">{t('web.invite.invitedBy')}</dt>
        <dd className="min-w-0 truncate" data-invitation-inviter="" {...nameProps(invitation.inviterName ?? t('web.invite.someone'))} />
        <dt className="text-foreground/65">{t('web.invite.role')}</dt>
        <dd>{roleLabel(invitation.role)}</dd>
        <dt className="text-foreground/65">{t('web.invite.expires')}</dt>
        <dd><time dateTime={invitation.expiresAt}>{expires}</time></dd>
      </dl>
      {wrongEmail ? (
        <>
          <Notice>
            {t('web.invite.wrongEmail')}{' '}
            {session?.user.email && t('web.invite.signedInAs', { email: session.user.email })}
          </Notice>
          <div>
            <SecondaryButton onClick={() => void switchAccount()} disabled={leaving}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </div>
        </>
      ) : (
        <>
          {refusal && refusal.kind !== 'handled' && (
            <Notice>{t(problemKey(refusal), refusal.kind === 'rateLimited' ? { seconds: refusal.seconds } : refusal.kind === 'unexpected' ? { requestId: refusal.requestId } : undefined)}</Notice>
          )}
          {!gone && !session?.user.displayName && !accepting && <InvitedName submitLabel={t('web.invite.accept')} onSaved={() => void onAccept()} />}
          {!gone && (session?.user.displayName || accepting) && (
            <div>
              <PrimaryButton onClick={() => void onAccept()} disabled={accepting} aria-disabled={accepting}>
                {accepting ? t('web.invite.accepting') : t('web.invite.accept')}
              </PrimaryButton>
            </div>
          )}
        </>
      )}
    </PageColumn>
  )
}
