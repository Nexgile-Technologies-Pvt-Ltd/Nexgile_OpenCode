/**
 * `/guest-invite#token=…` (SGN-2.2): the link of a guest's invitation. Four steps lead a new guest from the email to
 * the open document: the link, their address, the code, and the terms of the service. So this page adds none:
 *
 * - Signed out: it keeps the token (`invite-token.ts`) and goes on to the sign-in at once, which says whose address to
 *   use. Someone without an account gets one there.
 * - Back from that sign-in: it accepts, and the document opens. Signing in to answer the invitation is the yes.
 * - Signed in already when the link was opened: it says who invites, as what and until when, with the message, and
 *   waits for **Open**: a link alone accepts nothing.
 * - For another address it names the one signed in with and offers to change the account; it never accepts then.
 * - A link that was used once opens nothing again. Someone who comes back through the email, the only address a guest
 *   has of the document, is shown the way to what the organisations share with them (`SharedAlready`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestInvitationLookup } from '@nexgile/platform-client'
import { isHandledBySession } from '../shell/errors'
import { loadSignInMethods } from '../pages/email-sign-in'
import { lookupProblem, problemKey, acceptProblem, type InviteProblem } from '../pages/invite'
import { invitationSignInPath, otherAccountUrl } from '../pages/invitation-link'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { nameProps } from '../shell/display'
import { useFragmentLinks } from '../shell/fragment-link'
import { clearPendingInvitation, isInvitationToken, PENDING_GUEST_INVITATION_KEY, readInvitationToken, savePendingInvitation, tokenFromHash } from '../shell/invite-token'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore, useSession } from '../shell/session'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'
import { ShellLink } from '../specs/components/parts'
import { projectPath } from '../specs/paths'
import { useShellTitle } from '../shell/titles'
import { useTaken } from '../shell/use-taken'
import { GUEST_MAY_KEYS, guestInviteRefusal, guestInviteTitleKey, lastDay } from './model'
import { guestOrgs, useGuestOrgs, type GuestOrg } from './orgs'
import { GUEST_INVITE_PATH, guestDocumentPath, guestHomePath, guestQuestionsPath } from './paths'
import { setGuestWelcome } from './welcome'

/** The token of this page load, and whether it waited through a sign-in this page asked for. */
export function takeGuestToken(win: Pick<Window, 'location' | 'history'> = window): { token: string | null; back: boolean } {
  const fresh = tokenFromHash(win.location.hash) !== null
  return { token: readInvitationToken(win, undefined, undefined, PENDING_GUEST_INVITATION_KEY), back: !fresh }
}

type Problem = InviteProblem | { kind: 'notAllowed' }
type Look = { status: 'loading' } | { status: 'done'; invitation: GuestInvitationLookup } | { status: 'failed'; problem: Problem }

/** The sentence of a problem on this page: a guest is invited to documents, not to an organisation. */
export function guestProblemKey(problem: Problem): string {
  if (problem.kind === 'noLongerValid') return 'web.guest.invite.noLongerValid'
  if (problem.kind === 'notAllowed') return 'web.guest.invite.notAllowed'
  return problemKey(problem)
}

export default function GuestInvitePage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [{ token, back }, setTaken] = useState(useTaken('guestInvitation', () => takeGuestToken()))
  const { state, session, error, refresh } = useSession()
  const [look, setLook] = useState<Look>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [opening, setOpening] = useState(false)
  const [refusal, setRefusal] = useState<Problem | null>(null)
  const [leaving, setLeaving] = useState(false)
  const running = useRef(false)
  const wellFormed = token !== null && isInvitationToken(token)
  // a used link: what it gave is still theirs
  const usedLink = (look.status === 'failed' && look.problem.kind === 'noLongerValid') || refusal?.kind === 'noLongerValid'
  const shared = useGuestOrgs(state === 'signed-in' && usedLink)

  // Another invitation's link opened in this tab: that one from here on
  useFragmentLinks(() => {
    setTaken(takeGuestToken())
    setRefusal(null)
    setRound(n => n + 1)
  })

  // Signed out: straight on to the sign-in, with the token kept here
  useEffect(() => {
    if (state !== 'signed-out' || !token || !wellFormed) return
    savePendingInvitation(token, undefined, undefined, PENDING_GUEST_INVITATION_KEY)
    navigateShell(invitationSignInPath(GUEST_INVITE_PATH), { replace: true })
  }, [state, token, wellFormed])

  /** Someone who belongs to the organisation has its pages: their Specs home. */
  const toOwnPages = useCallback(async (orgId: string | undefined) => {
    clearPendingInvitation(undefined, PENDING_GUEST_INVITATION_KEY)
    await sessionStore.refresh()
    const org = sessionStore.snapshot().session?.memberships.find(m => m.orgId === orgId)
    navigateShell(org ? `/o/${encodeURIComponent(org.slug)}/specs` : '/', { replace: true })
  }, [])

  const open = useCallback(async (invitation: GuestInvitationLookup) => {
    if (!token || running.current) return
    running.current = true
    setOpening(true)
    setRefusal(null)
    try {
      const accepted = await platform.call('guest.invitations.accept', { body: { token } })
      clearPendingInvitation(undefined, PENDING_GUEST_INVITATION_KEY)
      if (!accepted.questionSetId) setGuestWelcome({ orgId: accepted.orgId, orgName: invitation.orgName, inviterName: invitation.inviterName, message: invitation.message })
      await guestOrgs.refresh()
      // SGN-10: which projects are theirs now is not what the tab knew
      if (accepted.projectKey) await guestOrgs.refresh()
      const { orgSlug, documentId, questionSetId } = accepted
      navigateShell(accepted.projectKey ? projectPath(accepted.orgSlug, accepted.projectKey) : questionSetId ? guestQuestionsPath(orgSlug, questionSetId) : documentId ? guestDocumentPath(orgSlug, documentId) : guestHomePath(orgSlug), { replace: true })
      return
    } catch (failure) {
      const own = guestInviteRefusal(failure)
      if (own?.kind === 'member') {
        await toOwnPages(own.orgId)
        return
      }
      const problem: Problem = own?.kind === 'notAllowed' ? { kind: 'notAllowed' } : acceptProblem(failure)
      if (problem.kind !== 'handled') setRefusal(problem)
    }
    running.current = false
    setOpening(false)
  }, [toOwnPages, token])

  useEffect(() => {
    if (state !== 'signed-in' || !token || !wellFormed) return
    let cancelled = false
    setLook({ status: 'loading' })
    platform.call('guest.invitations.lookup', { body: { token } }).then(
      invitation => {
        if (cancelled) return
        setLook({ status: 'done', invitation })
        if (back && invitation.emailMatches) void open(invitation)
      },
      (failure: unknown) => {
        if (cancelled || isHandledBySession(failure)) return
        setLook({ status: 'failed', problem: lookupProblem(failure) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [back, open, round, state, token, wellFormed])

  async function switchAccount() {
    if (!token || leaving) return
    setLeaving(true)
    savePendingInvitation(token, undefined, undefined, PENDING_GUEST_INVITATION_KEY)
    await sessionStore.signOut({ next: otherAccountUrl(GUEST_INVITE_PATH, await loadSignInMethods(platform)) })
  }

  const asks = look.status === 'done' && look.invitation.questions !== null
  useShellTitle(asks ? 'web.titles.questions' : null)
  const title = <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(asks ? 'web.guest.invite.questionsTitle' : guestInviteTitleKey(look.status === 'done' ? look.invitation : null))}</h1>
  const words = (problem: Problem) => t(guestProblemKey(problem), problem.kind === 'rateLimited' ? { seconds: problem.seconds } : problem.kind === 'unexpected' ? { requestId: problem.requestId } : undefined)

  if (!wellFormed) {
    return (
      <PageColumn>
        {title}
        <Notice tone={token ? 'error' : 'info'}>{t(token ? 'web.invite.malformed' : 'web.guest.invite.missing')}</Notice>
      </PageColumn>
    )
  }
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  // OPS-14: someone new accepts the legal documents first; the invitation is looked up once they have
  if (state === 'legal') return <AcceptScreen />
  if (state !== 'signed-in' || look.status === 'loading') return <LoadingScreen />
  if (look.status === 'failed') {
    return (
      <PageColumn>
        {title}
        <Notice>{words(look.problem)}</Notice>
        {usedLink && <SharedAlready orgs={shared.items} />}
        {look.problem.kind !== 'noLongerValid' && look.problem.kind !== 'malformed' && (
          <div>
            <SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.shell.retry')}</SecondaryButton>
          </div>
        )}
      </PageColumn>
    )
  }

  const { invitation } = look
  const wrongEmail = !invitation.emailMatches || refusal?.kind === 'wrongEmail'
  // on the way through the sign-in the document is what shows next, not this page
  if (back && !wrongEmail && !refusal) return <LoadingScreen />
  const over = refusal?.kind === 'noLongerValid' || refusal?.kind === 'notAllowed'
  return (
    <PageColumn>
      {title}
      {wrongEmail ? (
        <>
          <Notice>
            {t('web.guest.invite.wrongEmail')}{' '}
            {session?.user.email && t('web.invite.signedInAs', { email: session.user.email })}
          </Notice>
          <div>
            <SecondaryButton onClick={() => void switchAccount()} disabled={leaving}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </div>
        </>
      ) : (
        <>
          <p className="text-label" data-guest-invitation="">
            {invitation.inviterName ? t(asks ? 'web.guest.invite.askedBy' : 'web.guest.invite.by', { name: invitation.inviterName, org: invitation.orgName }) : t(asks ? 'web.guest.invite.askedBySomeone' : 'web.guest.invite.bySomeone', { org: invitation.orgName })}{' '}
            {invitation.questions === null ? t(GUEST_MAY_KEYS[invitation.role]) : t('web.guest.may.questions', { count: invitation.questions })} {t('web.guest.until', { date: lastDay(invitation.endsOn, i18n.language || 'en') })}
          </p>
          {invitation.titles.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-md border border-border p-3 text-label-sm" data-guest-invitation-titles={invitation.titles.length}>
              {invitation.titles.map((name, index) => (
                <li key={index} className="min-w-0 break-words">
                  <span className="font-medium" {...nameProps(name, 200)} />
                  {invitation.withArea && <span className="text-foreground/70"> {t('web.guest.invite.withArea')}</span>}
                </li>
              ))}
            </ul>
          )}
          {invitation.message && <InvitationMessage from={invitation.inviterName} message={invitation.message} />}
          {refusal && <Notice>{words(refusal)}</Notice>}
          {usedLink && <SharedAlready orgs={shared.items} />}
          {!over && (
            <div>
              <PrimaryButton onClick={() => void open(invitation)} disabled={opening} aria-disabled={opening} data-guest-open="">
                {opening ? t('web.guest.invite.opening') : t('web.guest.invite.open')}
              </PrimaryButton>
            </div>
          )}
        </>
      )}
    </PageColumn>
  )
}

/**
 * Under a link that no longer works: where the signed-in person finds what is shared with them. The email is the only
 * address a guest has, so they open its link again, and it was good for one use. Nothing for someone who is no guest.
 */
export function SharedAlready({ orgs }: { orgs: readonly GuestOrg[] }) {
  const { t } = useTranslation()
  if (orgs.length === 0) return null
  return (
    <div className="flex flex-col gap-2 text-label" data-guest-shared-already={orgs.length}>
      <p>{t('web.guest.invite.sharedAlready')}</p>
      <ul className="flex flex-col gap-1">
        {orgs.map(org => (
          <li key={org.orgId} className="min-w-0 break-words">
            <ShellLink href={guestHomePath(org.slug)} className="font-medium underline underline-offset-2" data-guest-home-link="">
              {t('web.guest.home.link', { org: org.name })}
            </ShellLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The words of the person who invited, as they wrote them. */
export function InvitationMessage({ from, message }: { from: string | null; message: string }) {
  const { t } = useTranslation()
  return (
    <figure className="flex flex-col gap-1 border-s-2 border-border ps-3 text-label-sm" data-guest-message="">
      <figcaption className="text-foreground/70">{from ? t('web.guest.messageFrom', { name: from }) : t('web.guest.message')}</figcaption>
      <blockquote className="whitespace-pre-wrap break-words">{message}</blockquote>
    </figure>
  )
}
