/**
 * `/oauth/consent?request=<id>` (HND-06 step 7): an app asks to act for the signed-in person. The shell signs the
 * person in first (`signIn: true`, back to this address).
 *
 * The page shows, before the buttons and in this order: the app's name; "Verified by Nexgile" for Nexgile's own app,
 * otherwise "This app registered itself…"; the host the app comes from (when known) and the host the answer goes to
 * (the MCP specification asks the page to show it); for an app whose redirect URIs are all on this computer the
 * warning to allow only a sign-in you started; the person's email; what each scope lets the app do. Then Cancel,
 * **Allow read only** (when the app asks to read and change) and Allow, in that Tab order.
 *
 * A tool that asks to work with threads of Cowork (DOR-3) is asked about on a card of its own (`ToolConsent.tsx`), which has all of this too.
 *
 * A program that shows a code (CLI-1, `/oauth/device`) is asked about on this page too, with what is known of whoever began it, and always: it is
 * never allowed without asking.
 *
 * A decision sends the tab to the app's redirect URI with the code (or `access_denied`), `state` and `iss`. Nexgile's
 * own app with a grant that already covers the request is allowed without asking. An expired, decided or another
 * person's request is "gone".
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OAuthConsentRequest, OAuthScope } from '@nexgile/platform-client'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { nameProps } from '../shell/display'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { useSession } from '../shell/session'
import { useEverySpaceWording } from '../shell/space-wording'
import { consentProblem, consentRequestId, CONSENT_PROBLEM_KEYS, OAUTH_SCOPE_KEYS, orderedScopes, readOnlyScopes, type ConsentProblem } from './consent'
import { AboutApp, ToolConsent } from './ToolConsent'

type State =
  | { status: 'loading' }
  | { status: 'asking'; request: OAuthConsentRequest }
  | { status: 'leaving'; allowed: boolean }
  | { status: 'failed'; problem: ConsentProblem }

export default function ConsentPage(_props: ShellPageProps) {
  const { t } = useTranslation()
  const every = useEverySpaceWording()
  const heading = usePageHeadingFocus()
  const { session } = useSession()
  const requestId = useMemo(() => consentRequestId(window.location.search), [])
  const [state, setState] = useState<State>(() => (requestId ? { status: 'loading' } : { status: 'failed', problem: { kind: 'gone' } }))
  const [busy, setBusy] = useState(false)

  const decide = useCallback(
    async (allow: boolean, scopes?: OAuthScope[], isDevice = false) => {
      if (!requestId) return
      setBusy(true)
      try {
        const { redirectTo } = await platform.call('oauth.requests.decide', { params: { requestId }, body: scopes ? { allow, scopes } : { allow } })
        if (isDevice) {
          const to = new URL(redirectTo, window.location.href)
          return navigateShell(`${to.pathname}${to.search}`)
        }
        setState({ status: 'leaving', allowed: allow })
        window.location.assign(redirectTo)
      } catch (error) {
        setState({ status: 'failed', problem: consentProblem(error) })
      } finally {
        setBusy(false)
      }
    },
    [requestId],
  )

  useEffect(() => {
    if (!requestId) return
    let cancelled = false
    platform.call('oauth.requests.get', { params: { requestId } }).then(
      (request) => {
        if (cancelled) return
        // Nexgile's own app, already allowed all of this: no question to ask
        if (request.covered) void decide(true)
        else setState({ status: 'asking', request })
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: 'failed', problem: consentProblem(error) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [requestId, decide])

  if (state.status === 'loading') return <LoadingScreen />
  if (state.status === 'leaving') {
    return (
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.consent.leavingTitle')}</h1>
        <p role="status" className="text-label-sm text-foreground/80" data-oauth-consent-leaving={state.allowed ? 'allowed' : 'cancelled'}>
          {t(state.allowed ? 'web.oauth.consent.allowed' : 'web.oauth.consent.cancelled')}
        </p>
      </PageColumn>
    )
  }
  if (state.status === 'failed') {
    const p = state.problem
    return (
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.consent.failedTitle')}</h1>
        <Notice>{t(CONSENT_PROBLEM_KEYS[p.kind], p.kind === 'rateLimited' ? { seconds: p.seconds } : p.kind === 'unexpected' ? { requestId: p.requestId ?? '' } : undefined)}</Notice>
      </PageColumn>
    )
  }

  const r = state.request
  if (r.coworkIn) return <ToolConsent request={r} coworkIn={r.coworkIn} email={session?.user.email} busy={busy} heading={heading} onDecide={(allow, some) => void decide(allow, some)} />
  const scopes = orderedScopes(r.scopes)
  const readOnly = readOnlyScopes(scopes.map((s) => s.scope))
  const name = nameProps(r.client.name)
  const isDevice = r.device !== undefined
  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none" data-oauth-client-name="">
        {isDevice ? t('web.oauth.device.consentTitle') : t('web.oauth.consent.title', { client: name.children })}
      </h1>
      <section aria-labelledby="oauth-consent-app" className="flex flex-col gap-2 rounded-md border border-border p-4 text-label-sm" data-oauth-consent="">
        <h2 id="oauth-consent-app" className="sr-only">{t('web.oauth.consent.aboutApp')}</h2>
        <AboutApp request={r} email={session?.user.email} />
      </section>
      <section aria-labelledby="oauth-consent-scopes" className="flex flex-col gap-2 text-label-sm">
        <h2 id="oauth-consent-scopes" className="font-medium">{t('web.oauth.consent.scopesHeading')}</h2>
        <ul className="list-disc pl-5" data-oauth-scopes="">
          {scopes.map((s) => (
            <li key={s.scope} data-oauth-scope={s.scope}>
              {t(OAUTH_SCOPE_KEYS[s.scope], every)}
              {s.granted && <span className="text-foreground/65"> {t('web.oauth.consent.alreadyAllowed')}</span>}
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap justify-end gap-2" data-oauth-actions="">
        <SecondaryButton onClick={() => void decide(false, undefined, isDevice)} disabled={busy} data-oauth-cancel="">
          {t('web.oauth.consent.cancel')}
        </SecondaryButton>
        {readOnly && (
          <SecondaryButton onClick={() => void decide(true, readOnly, isDevice)} disabled={busy} data-oauth-allow-read-only="">
            {t('web.oauth.consent.allowReadOnly')}
          </SecondaryButton>
        )}
        <PrimaryButton onClick={() => void decide(true, undefined, isDevice)} disabled={busy} data-oauth-allow="">
          {t('web.oauth.consent.allow')}
        </PrimaryButton>
      </div>
    </PageColumn>
  )
}
