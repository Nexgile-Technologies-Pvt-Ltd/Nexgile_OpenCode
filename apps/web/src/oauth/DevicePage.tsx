/**
 * `/oauth/device` (CLI-1, RFC 8628 §3.3): a program without a browser, such as `nexgile` in a terminal, shows a code, and the person types it here on
 * whatever computer they have. The shell signs them in first (`signIn: true`). Then the consent page asks, as for any other app
 * (`/oauth/consent`), and comes back with `?done=allowed` or `?done=refused`.
 *
 * A code that came with the address (`?code=`) is only written into the field: the person looks at it and goes on by themselves, so that a link
 * from somebody else does nothing alone.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { deviceUserCode, shownDeviceUserCode, TERMINAL_PROGRAM_FLAG } from '@nexgile/platform-client'
import { Notice, PageColumn, PrimaryButton, TextField } from '../pages/page-parts'
import { useFlagInAny } from '../shell/flags'
import { LoadingScreen } from '../shell/LoadingScreen'
import NotFoundPage from '../shell/NotFoundPage'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { useKnownSession } from '../shell/session'
import { deviceProblem, DEVICE_PROBLEM_KEYS, type DeviceProblem } from './consent'

/** `?code=` as the field shows it, and how the sign-in ended (`?done=`). */
export function deviceAddress(search: string): { code: string; done: 'allowed' | 'refused' | null } {
  const query = new URLSearchParams(search)
  const code = deviceUserCode(query.get('code') ?? '')
  const done = query.get('done')
  return { code: code ? shownDeviceUserCode(code) : '', done: done === 'allowed' || done === 'refused' ? done : null }
}

export default function DevicePage(_props: ShellPageProps) {
  const { session } = useKnownSession()
  const state = useFlagInAny(TERMINAL_PROGRAM_FLAG, session?.memberships.filter((m) => !m.suspended).map((m) => m.orgId) ?? [])
  if (state === 'wait') return <LoadingScreen />
  return state === 'on' ? <Device /> : <NotForYou />
}

/** Where nobody here has the program there is no such page; where only others have it, the page says so. */
function NotForYou() {
  const { t } = useTranslation()
  const [isOffered, setIsOffered] = useState<boolean | null>(null)
  const heading = usePageHeadingFocus()
  useEffect(() => {
    let isHere = true
    platform.call('oauth.serverMetadata', {}).then((server) => server.device_authorization_endpoint !== undefined, () => false).then((is) => { if (isHere) setIsOffered(is) })
    return () => { isHere = false }
  }, [])
  if (isOffered === null) return <LoadingScreen />
  if (!isOffered) return <NotFoundPage />
  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.device.title')}</h1>
      <Notice tone="info">{t('web.oauth.device.off')}</Notice>
    </PageColumn>
  )
}

function Device() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const given = useMemo(() => deviceAddress(window.location.search), [])
  const [typed, setTyped] = useState(given.code)
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<DeviceProblem | null>(null)

  if (given.done) {
    return (
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(given.done === 'allowed' ? 'web.oauth.device.allowedTitle' : 'web.oauth.device.refusedTitle')}</h1>
        <p role="status" className="text-label-sm text-foreground/80" data-oauth-device-done={given.done}>{t(given.done === 'allowed' ? 'web.oauth.device.allowed' : 'web.oauth.device.refused')}</p>
      </PageColumn>
    )
  }

  async function open(event: FormEvent) {
    event.preventDefault()
    if (isBusy) return
    const userCode = deviceUserCode(typed)
    if (!userCode) return setProblem({ kind: 'noCode' })
    setIsBusy(true)
    setProblem(null)
    try {
      const { requestId } = await platform.call('oauth.device.open', { body: { userCode } })
      navigateShell(`/oauth/consent?request=${requestId}`)
    } catch (error) {
      setProblem(deviceProblem(error))
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.device.title')}</h1>
      <form onSubmit={(event) => void open(event)} className="flex flex-col gap-4" data-oauth-device="">
        <p className="text-label-sm text-foreground/80">{t(given.code ? 'web.oauth.device.compare' : 'web.oauth.device.text')}</p>
        <TextField
          id="oauth-device-code"
          label={t('web.oauth.device.label')}
          value={typed}
          onChange={(event) => { setTyped(event.target.value); setProblem(null) }}
          error={problem && t(DEVICE_PROBLEM_KEYS[problem.kind], problem.kind === 'rateLimited' ? { seconds: problem.seconds } : problem.kind === 'unexpected' ? { requestId: problem.requestId ?? '' } : undefined)}
          tellsError
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          dir="ltr"
          maxLength={40}
          className="font-mono text-label tracking-widest uppercase"
        />
        <Notice tone="info">{t('web.oauth.device.warning')}</Notice>
        <PrimaryButton type="submit" disabled={isBusy || !typed.trim()} data-oauth-device-continue="">{t('web.oauth.device.continue')}</PrimaryButton>
      </form>
    </PageColumn>
  )
}
