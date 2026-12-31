/**
 * `/setup-step#token=…` (docs/cloud/setup.md): the link in the email to a colleague who was handed one step of an
 * organisation's setup. It works as a guest's invitation does (`guest/GuestInvitePage.tsx`):
 *
 * - Signed out: the token is kept and the sign-in follows at once; back from it, the step opens by itself.
 * - Signed in already: the page says who asks and for what, and waits for **Open this step**.
 * - Signed in with another address: it says so and offers to change the account.
 *
 * The step is the ordinary settings page at its ordinary address, without the rest of the settings (`HandedStep.tsx`). The
 * link opens it again for as long as the step is theirs. Who says there that they are done comes back here without a link and
 * is thanked.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SetupHandoverLookup } from '@nexgile/platform-client'
import type { z } from 'zod'
import { formatDate } from '../format'
import { loadSignInMethods } from '../pages/email-sign-in'
import { acceptProblem, lookupProblem, problemKey, type InviteProblem } from '../pages/invite'
import { invitationSignInPath, otherAccountUrl } from '../pages/invitation-link'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { settingsPath } from '../settings/registry'
import { isHandledBySession } from '../shell/errors'
import { useFragmentLinks } from '../shell/fragment-link'
import { clearPendingInvitation, isInvitationToken, PENDING_SETUP_STEP_KEY, readInvitationToken, savePendingInvitation, tokenFromHash } from '../shell/invite-token'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { shortName } from '../shell/display'
import { sessionStore, useSession } from '../shell/session'
import { ShellLink } from '../shell/ShellLink'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'
import { useTaken } from '../shell/use-taken'
import { finishedStep, rememberFinished } from './finished'
import { setupHandovers } from './handovers'
import { SETUP_STEP_PATH, STEP_PAGES } from './steps'
import { ASK_KEYS } from './words'

type Lookup = z.output<typeof SetupHandoverLookup>
type Look = { status: 'loading' } | { status: 'done'; step: Lookup } | { status: 'failed'; problem: InviteProblem }

/** The token of this page load, and whether it waited through a sign-in this page asked for. */
function takeToken(): { token: string | null; back: boolean } {
  const fresh = tokenFromHash(window.location.hash) !== null
  return { token: readInvitationToken(window, undefined, undefined, PENDING_SETUP_STEP_KEY), back: !fresh }
}

const wordsOf = (problem: InviteProblem): string => (problem.kind === 'noLongerValid' ? 'web.setupStep.noLongerValid' : problem.kind === 'malformed' ? 'web.setupStep.malformed' : problemKey(problem))

export default function SetupStepPage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [{ token, back }, setTaken] = useState(useTaken('setupStep', takeToken))
  const { state, session, error, refresh } = useSession()
  const [look, setLook] = useState<Look>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [opening, setOpening] = useState(false)
  const [refusal, setRefusal] = useState<InviteProblem | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [finished, setFinished] = useState(finishedStep)
  const running = useRef(false)
  const wellFormed = token !== null && isInvitationToken(token)

  // Another link opened in this tab: that one from here on
  useFragmentLinks(() => {
    setTaken(takeToken())
    setFinished(null)
    setRefusal(null)
    setRound(n => n + 1)
  })

  // once: another visit to this address is not about that step
  useEffect(() => rememberFinished(null), [])

  // Signed out: straight on to the sign-in, with the token kept here
  useEffect(() => {
    if (state !== 'signed-out' || !token || !wellFormed) return
    savePendingInvitation(token, undefined, undefined, PENDING_SETUP_STEP_KEY)
    navigateShell(invitationSignInPath(SETUP_STEP_PATH), { replace: true })
  }, [state, token, wellFormed])

  const open = useCallback(async () => {
    if (!token || running.current) return
    running.current = true
    setOpening(true)
    setRefusal(null)
    try {
      const mine = await platform.call('setupHandovers.accept', { body: { token } })
      clearPendingInvitation(undefined, PENDING_SETUP_STEP_KEY)
      // twice: a read that began before the answer does not have the step yet
      await setupHandovers.refresh()
      if (!setupHandovers.snapshot().items.some(item => item.id === mine.id)) await setupHandovers.refresh()
      navigateShell(settingsPath(mine.slug, STEP_PAGES[mine.step]), { replace: true })
      return
    } catch (failure) {
      const problem = acceptProblem(failure)
      if (problem.kind !== 'handled') setRefusal(problem)
    }
    running.current = false
    setOpening(false)
  }, [token])

  useEffect(() => {
    if (state !== 'signed-in' || !token || !wellFormed) return
    let cancelled = false
    setLook({ status: 'loading' })
    platform.call('setupHandovers.lookup', { body: { token } }).then(
      step => {
        if (cancelled) return
        setLook({ status: 'done', step })
        if (back && step.emailMatches) void open()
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
    savePendingInvitation(token, undefined, undefined, PENDING_SETUP_STEP_KEY)
    await sessionStore.signOut({ next: otherAccountUrl(SETUP_STEP_PATH, await loadSignInMethods(platform)) })
  }

  const step = look.status === 'done' ? look.step : null
  const ask = step && ASK_KEYS[step.step]
  const title = (
    <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">
      {step && ask ? t(step.askedBy ? ask.named : ask.anonymous, { name: step.askedBy, orgName: step.orgName }) : t('web.setupStep.title')}
    </h1>
  )
  const words = (problem: InviteProblem) => t(wordsOf(problem), problem.kind === 'rateLimited' ? { seconds: problem.seconds } : problem.kind === 'unexpected' ? { requestId: problem.requestId } : undefined)

  if (!token && finished) {
    const { askedBy, orgName } = finished
    return (
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none" data-step-finished="">{t('web.setupStep.finished.title')}</h1>
        <p className="break-words text-label">{t(askedBy ? 'web.setupStep.finished.named' : 'web.setupStep.finished.anonymous', { name: shortName(askedBy ?? '', 80), org: shortName(orgName, 80) })}</p>
        <p className="text-label-sm text-secondary">{t('web.setupStep.finished.again')}</p>
        <ShellLink href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</ShellLink>
      </PageColumn>
    )
  }
  if (!wellFormed) {
    return (
      <PageColumn>
        {title}
        <Notice tone={token ? 'error' : 'info'}>{t(token ? 'web.setupStep.malformed' : 'web.setupStep.missing')}</Notice>
      </PageColumn>
    )
  }
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  if (state !== 'signed-in' || look.status === 'loading') return <LoadingScreen />
  if (look.status === 'failed') {
    return (
      <PageColumn>
        {title}
        <Notice>{words(look.problem)}</Notice>
        {look.problem.kind !== 'noLongerValid' && look.problem.kind !== 'malformed' && (
          <div>
            <SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.shell.retry')}</SecondaryButton>
          </div>
        )}
      </PageColumn>
    )
  }

  const { expiresAt, emailMatches } = look.step
  const wrongEmail = !emailMatches || refusal?.kind === 'wrongEmail'
  // on the way through the sign-in the step is what shows next, not this page
  if (back && !wrongEmail && !refusal) return <LoadingScreen />
  return (
    <PageColumn>
      {title}
      {wrongEmail ? (
        <>
          <Notice>
            {t('web.setupStep.wrongEmail')}{' '}
            {session?.user.email && t('web.invite.signedInAs', { email: session.user.email })}
          </Notice>
          <div>
            <SecondaryButton onClick={() => void switchAccount()} disabled={leaving}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </div>
        </>
      ) : (
        <>
          <p className="text-label" data-setup-step={look.step.step}>{t(ASK_KEYS[look.step.step].body, { orgName: look.step.orgName })}</p>
          <p className="text-label-sm text-secondary">{t('web.setupStep.only', { org: look.step.orgName, date: formatDate(expiresAt, { locale: i18n.language }) })}</p>
          {refusal && <Notice>{words(refusal)}</Notice>}
          {refusal?.kind !== 'noLongerValid' && (
            <div>
              <PrimaryButton onClick={() => void open()} disabled={opening} aria-disabled={opening} data-setup-step-open="">
                {t(opening ? 'web.setupStep.opening' : 'web.setupStep.open')}
              </PrimaryButton>
            </div>
          )}
        </>
      )}
    </PageColumn>
  )
}
