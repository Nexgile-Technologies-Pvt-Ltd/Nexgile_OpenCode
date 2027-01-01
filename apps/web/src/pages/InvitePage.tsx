/**
 * `/invite#token=…` (WEB-03 step 9). The token is read from the fragment and taken out of the
 * address bar at once (`invite-token.ts`).
 *
 * - Signed out: the page says who invites to what (`invitations.sender`), or that the link can no longer be used. The token waits in
 *   `sessionStorage` while the person signs in on the sign-in page with `returnTo=/invite` (the token never goes into `returnTo`).
 * - Signed in: `invitations.lookup` shows the organisation, who invited, the role and the expiry.
 *   For another email address the page says so and offers "Use another account" (sign out, then
 *   the sign-in page or the account chooser, the token kept); Accept is never offered then.
 * - Someone without a name gives it first, and may say what they mostly do, with Accept as that form's button: once
 *   they have accepted they have a space, so `/welcome`, which asks for it, never shows.
 * - Accept (`invitations.accept`, one request at a time) refreshes the session and goes to the
 *   organisation's Agents home; each refusal has its own message (`invite.ts`).
 * - It looks like the sign-in and the first page (`first-run/FirstRunPage.tsx`): the form, and beside it the products or,
 *   once it is known, where the person is about to go.
 * - The link of the first owner of an installation for one customer (CTL-10) opens this page too, in words of its own:
 *   accepting it makes the organisation.
 * - Names (organisation, inviter) are React text, cut to 80 characters, the whole value in `title`.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFragmentLinks } from '../shell/fragment-link'
import { clearPendingInvitation, isInvitationToken, readInvitationToken, savePendingInvitation } from '../shell/invite-token'
import { LoadingScreen } from '../shell/LoadingScreen'
import { installationWords } from '../shell/own-installation'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore, useSession } from '../shell/session'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'
import { useTaken } from '../shell/use-taken'
import { AuthCard } from './AuthCard'
import { loadSignInMethods } from './email-sign-in'
import { InvitationAside, type ShownInvitation } from './first-run/InvitationAside'
import { invitationSignInPath, otherAccountUrl } from './invitation-link'
import { senderWords, useLinkSender } from './link-sender'
import { InvitationAccept, lookupProblem, problemKey, type InviteProblem } from './invite'
import { NameForm } from './NameForm'
import { Notice, PrimaryButton, SecondaryButton } from './page-parts'

interface Lookup extends ShownInvitation {
  emailMatches: boolean
}

type LookupState = { status: 'loading' } | { status: 'done'; invitation: Lookup } | { status: 'failed'; problem: InviteProblem }

/** A team invitation opens the team's product entry. Document invitations keep their own routes. */
async function goToOrg(orgId: string | undefined): Promise<void> {
  await sessionStore.refresh()
  const org = orgId ? sessionStore.snapshot().session?.memberships.find(m => m.orgId === orgId) : undefined
  navigateShell(org ? `/o/${encodeURIComponent(org.slug)}` : '/', { replace: true })
}

export default function InvitePage() {
  const { t } = useTranslation()
  const [token, setToken] = useState(useTaken('invitation', () => readInvitationToken()))
  const { state, session, error, refresh } = useSession()
  const [lookup, setLookup] = useState<LookupState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [accepting, setAccepting] = useState(false)
  const [refusal, setRefusal] = useState<InviteProblem | null>(null)
  const [leaving, setLeaving] = useState(false)
  const accept = useRef(new InvitationAccept(platform)).current
  const wellFormed = !!token && isInvitationToken(token)

  const from = useLinkSender(state === 'signed-out' && wellFormed ? token : null)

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

  const title = t('web.invite.title')

  if (!token) return <AuthCard title={title} step="next" description={t('web.invite.missing')}>{null}</AuthCard>
  if (!wellFormed) return <AuthCard title={title} step="next"><Notice>{t('web.invite.malformed')}</Notice></AuthCard>
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'loading') return <LoadingScreen />
  // OPS-14: someone new accepts the legal documents first; the invitation is looked up once they have
  if (state === 'legal') return <AcceptScreen />
  if (state === 'signed-out') {
    if (from.status === 'loading') return <LoadingScreen />
    if (from.status === 'gone') {
      const signIn = () => {
        clearPendingInvitation()
        navigateShell('/sign-in')
      }
      return (
        <AuthCard title={title} step="next">
          <Notice>{t('web.invite.noLongerValid')} {t('web.invite.goneSignIn')}</Notice>
          <PrimaryButton className="auth-button" onClick={signIn}>{t('web.invite.signIn')}</PrimaryButton>
        </AuthCard>
      )
    }
    const words = from.status === 'known' ? senderWords('invite', from.sender) : null
    const isForFirst = from.status === 'known' && from.sender.isFirstOwner === true
    return (
      <AuthCard title={words ? t(words.key, words.values) : title} step="next" description={t(isForFirst ? 'web.invite.first.signIn' : 'web.invite.signInToAccept')}>
        <PrimaryButton className="auth-button" onClick={() => navigateShell(invitationSignInPath('/invite'))}>{t('web.invite.signIn')}</PrimaryButton>
      </AuthCard>
    )
  }
  if (lookup.status === 'loading') return <LoadingScreen />
  if (lookup.status === 'failed') {
    const problem = lookup.problem
    if (problem.kind === 'handled') return <LoadingScreen />
    return (
      <AuthCard title={title} step="next">
        <Notice>{t(installationWords(problemKey(problem), session?.isSingleOrg), problem.kind === 'rateLimited' ? { seconds: problem.seconds } : problem.kind === 'unexpected' ? { requestId: problem.requestId } : undefined)}</Notice>
        {problem.kind !== 'noLongerValid' && problem.kind !== 'malformed' && (
          <SecondaryButton className="auth-button" onClick={() => setRound(n => n + 1)}>{t('web.shell.retry')}</SecondaryButton>
        )}
      </AuthCard>
    )
  }

  const invitation = lookup.invitation
  const isFirst = invitation.role === 'owner'
  const acceptWords = t(isFirst ? 'web.invite.first.accept' : 'web.invite.accept')
  const wrongEmail = !invitation.emailMatches || refusal?.kind === 'wrongEmail'
  const gone = refusal?.kind === 'noLongerValid'
  const email = session?.user.email
  return (
    <AuthCard
      title={wrongEmail || gone ? title : t(isFirst ? 'web.invite.first.heading' : 'web.firstRun.join.heading', { name: invitation.orgName })}
      step="next"
      description={!wrongEmail && (
        <>
          {email && <>{t('web.firstRun.signedInAs')} <strong>{email}</strong> </>}
          <button type="button" className="text-accent underline underline-offset-2" onClick={() => void switchAccount()} disabled={leaving}>{t('web.firstRun.notYou')}</button>
        </>
      )}
      aside={<InvitationAside invitation={invitation} isSingleOrg={session?.isSingleOrg} />}
    >
      {wrongEmail ? (
        <div className="flex flex-col gap-5">
          <Notice>
            {t('web.invite.wrongEmail')}{' '}
            {email && t('web.invite.signedInAs', { email })}
          </Notice>
          <SecondaryButton className="auth-button" onClick={() => void switchAccount()} disabled={leaving}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {refusal && refusal.kind !== 'handled' && (
            <Notice>{t(installationWords(problemKey(refusal), session?.isSingleOrg), refusal.kind === 'rateLimited' ? { seconds: refusal.seconds } : refusal.kind === 'unexpected' ? { requestId: refusal.requestId } : undefined)}</Notice>
          )}
          {!gone && !session?.user.displayName && !accepting && (
            <NameForm initial="" label={t('web.welcome.name.label')} hint={t('web.welcome.name.hint')} submitLabel={acceptWords} asksArea onSaved={() => void onAccept()} />
          )}
          {!gone && (session?.user.displayName || accepting) && (
            <PrimaryButton className="auth-button" onClick={() => void onAccept()} disabled={accepting} aria-disabled={accepting}>
              {accepting ? t(isFirst ? 'web.invite.first.accepting' : 'web.invite.accepting') : acceptWords}
            </PrimaryButton>
          )}
        </div>
      )}
    </AuthCard>
  )
}
