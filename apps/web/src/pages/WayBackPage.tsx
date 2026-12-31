/**
 * `/way-back#token=…` (CTL-4, docs/cloud/allowed-addresses.md): the link in the email to an Owner who is refused because of the list of allowed
 * addresses. Nothing happens before they press the button: a mail program that opens links by itself lets nobody in.
 *
 * - Signed out: the token is kept in this tab and the sign-in comes first. Only the Owner who got the email can use it.
 * - Signed in: the button lets this browser in for an hour, and the settings with the list open.
 * - Signed in with another account: it says so and offers to change the account.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ADDRESS_LIST_LIMITS } from '@nexgile/platform-client/schemas/address-list'
import { settingsPath } from '../settings/registry'
import { codeOf, isHandledBySession, reasonOf, retryAfterOf } from '../shell/errors'
import { useFragmentLinks } from '../shell/fragment-link'
import { clearPendingInvitation, isInvitationToken, PENDING_WAY_BACK_KEY, readInvitationToken, savePendingInvitation } from '../shell/invite-token'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore, useSession } from '../shell/session'
import { ShellLink } from '../shell/ShellLink'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'
import { useTaken } from '../shell/use-taken'
import { loadSignInMethods } from './email-sign-in'
import { invitationSignInPath, otherAccountUrl } from './invitation-link'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from './page-parts'

const WAY_BACK_PATH = '/way-back'

type Refused = { key: string; seconds?: number; isOther?: boolean; isOver?: boolean }

function refusedBecause(error: unknown): Refused {
  if (reasonOf(error) === 'way_back_over') return { key: 'web.wayBack.over', isOver: true }
  const code = codeOf(error)
  if (code === 'not_found' || code === 'forbidden') return { key: 'web.wayBack.notYours', isOther: true }
  if (code === 'rate_limited') return { key: 'web.common.rateLimited', seconds: retryAfterOf(error) }
  return { key: code === 'network' || code === 'timeout' ? 'cloud.common.offline' : 'web.common.unexpected' }
}

const takeToken = () => readInvitationToken(window, undefined, undefined, PENDING_WAY_BACK_KEY)

export default function WayBackPage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [token, setToken] = useState(useTaken('wayBack', takeToken))
  const { state, session, error, refresh } = useSession()
  const [refused, setRefused] = useState<Refused | null>(null)
  const [isBusy, setBusy] = useState(false)
  const isWellFormed = token !== null && isInvitationToken(token)

  useFragmentLinks(() => {
    setToken(takeToken())
    setRefused(null)
  })
  // a reload, and the way through the sign-in
  useEffect(() => {
    if (token && isWellFormed) savePendingInvitation(token, undefined, undefined, PENDING_WAY_BACK_KEY)
  }, [token, isWellFormed])

  const use = async () => {
    if (!token || isBusy) return
    setBusy(true)
    setRefused(null)
    try {
      const { org } = await platform.call('me.waysBack.use', { body: { token } })
      clearPendingInvitation(undefined, PENDING_WAY_BACK_KEY)
      navigateShell(settingsPath(org.slug, 'sign-in-data'), { replace: true })
      return
    } catch (failure) {
      if (isHandledBySession(failure)) return
      const why = refusedBecause(failure)
      if (why.isOver) clearPendingInvitation(undefined, PENDING_WAY_BACK_KEY)
      setRefused(why)
      setBusy(false)
    }
  }
  const switchAccount = async () => {
    setBusy(true)
    await sessionStore.signOut({ next: otherAccountUrl(WAY_BACK_PATH, await loadSignInMethods(platform)) })
  }

  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  if (state === 'loading') return <LoadingScreen />
  const email = session?.user.email
  const button = 'max-sm:min-h-11 pointer-coarse:min-h-11'
  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.wayBack.title')}</h1>
      {!isWellFormed ? (
        <>
          <Notice>{t('web.wayBack.broken')}</Notice>
          <ShellLink href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</ShellLink>
        </>
      ) : state === 'signed-out' ? (
        <>
          <p className="text-label">{t('web.wayBack.signIn')}</p>
          <div><PrimaryButton className={button} onClick={() => navigateShell(invitationSignInPath(WAY_BACK_PATH))} data-way-back-sign-in="">{t('web.invite.signIn')}</PrimaryButton></div>
        </>
      ) : (
        <>
          <p className="text-label">{t('web.wayBack.text', { count: ADDRESS_LIST_LIMITS.letInMinutes / 60 })}</p>
          {email && <p className="text-label-sm text-foreground/75 wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>}
          {refused && <div data-way-back-refused=""><Notice>{t(refused.key, { seconds: refused.seconds })}</Notice></div>}
          <div className="flex flex-wrap items-center gap-3">
            {refused?.isOver
              ? <PrimaryButton className={button} onClick={() => navigateShell('/')}>{t('web.shell.notFound.home')}</PrimaryButton>
              : <PrimaryButton className={button} disabled={isBusy} onClick={() => void use()} data-way-back-use="">{t(isBusy ? 'web.wayBack.busy' : 'web.wayBack.use')}</PrimaryButton>}
            {refused?.isOther && <SecondaryButton className={button} disabled={isBusy} onClick={() => void switchAccount()}>{t('web.invite.useAnotherAccount')}</SecondaryButton>}
          </div>
        </>
      )}
    </PageColumn>
  )
}
