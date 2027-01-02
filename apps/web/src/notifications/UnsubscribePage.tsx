/**
 * `/unsubscribe#t=<token>` (WEB-15 step 10), public: the page an email's unsubscribe link opens.
 * It takes the token out of the address bar before anything else, says what will stop ("Stop
 * emails about … from …?"), and unsubscribes only when "Unsubscribe" is pressed (once, however
 * often it is pressed). An expired or changed token says so; nothing changes on load. What did not work can be tried again here: the
 * token is out of the address bar, so a reload would not find it. A second link
 * opened in the same tab (only the fragment changes, so the page does not load again) is read the same way. The page
 * loads nothing from another site (WEB-10's policy and `Referrer-Policy: no-referrer`).
 */
import { LoadingStatus } from '../shell/LoadingState'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { spaceWording } from '../shell/space-wording'
import { aboutOf, describeToken, questionOf, takeUnsubscribeToken, unsubscribeWithToken, type Description, type UnsubscribeState } from './unsubscribe'

const SETTINGS_PATH = '/account/notifications'

/** The token this page load took from the address bar (a second render finds the fragment gone). */
let taken: string | null = null

function pageToken(): string | null {
  if (typeof window === 'undefined') return null
  // A fragment is this load's link (a garbage one included); none means a second render of the same load
  if (window.location.hash) taken = takeUnsubscribeToken({ hash: window.location.hash, replace: path => window.history.replaceState(window.history.state, '', path) })
  return taken
}

export default function UnsubscribePage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  // Read during the first render, so the address bar never keeps it past the first paint
  const token = useRef<string | null | undefined>(undefined)
  if (token.current === undefined) token.current = pageToken()
  const [state, setState] = useState<UnsubscribeState>({ step: 'loading' })
  const sending = useRef(false)

  useEffect(() => {
    let current = 0
    const describe = () => {
      const run = ++current
      void describeToken(platform, token.current ?? null).then(next => {
        if (run === current) setState(next)
      })
    }
    describe()
    // Another link opened in this tab changes only the fragment (no new page load): take its token and ask again
    const onHashChange = () => {
      if (!window.location.hash) return
      token.current = pageToken()
      sending.current = false
      setState({ step: 'loading' })
      describe()
    }
    window.addEventListener('hashchange', onHashChange)
    return () => {
      current = -1
      window.removeEventListener('hashchange', onHashChange)
    }
  }, [])

  async function confirm(description: Description) {
    if (sending.current || !token.current) return
    sending.current = true
    setState({ step: 'sending', description })
    const of = token.current
    const next = await unsubscribeWithToken(platform, of, description)
    // another link was opened in this tab meanwhile
    if (of !== token.current) return
    sending.current = false
    setState(next)
  }

  async function again() {
    if (state.step !== 'failed') return
    if (state.description) return confirm(state.description)
    const of = token.current ?? null
    setState({ step: 'loading' })
    const next = await describeToken(platform, of)
    if (of === (token.current ?? null)) setState(next)
  }

  const settingsLink = (
    <a href={SETTINGS_PATH} className="text-label-sm text-accent underline underline-offset-2" data-unsubscribe-settings="">
      {t('web.notifications.unsubscribe.settingsLink')}
    </a>
  )

  let body
  if (state.step === 'loading') {
    body = <LoadingStatus>{t('web.notifications.loading')}</LoadingStatus>
  } else if (state.step === 'confirm' || state.step === 'sending') {
    // The type's title reads as it does in that space too (ADR 0014)
    const question = questionOf(state.description, key => t(key, spaceWording(state.description)))
    body = (
      <>
        <p className="text-label text-foreground" data-unsubscribe-question="">{t(question.key, question.values)}</p>
        <div className="flex gap-2">
          <PrimaryButton onClick={() => void confirm(state.description)} disabled={state.step === 'sending'} aria-busy={state.step === 'sending'} data-unsubscribe-confirm="">
            {t(state.description.scope === 'feedback' ? 'web.notifications.unsubscribe.confirmFeedback' : 'web.notifications.unsubscribe.confirm')}
          </PrimaryButton>
          <SecondaryButton onClick={() => setState({ step: 'cancelled', ...aboutOf(state.description) })} disabled={state.step === 'sending'} data-unsubscribe-cancel="">
            {t('web.notifications.unsubscribe.cancel')}
          </SecondaryButton>
        </div>
      </>
    )
  } else if (state.step === 'done') {
    body = (
      <div role="status" className="flex flex-col gap-2" data-unsubscribe-done="">
        <p className="text-label text-foreground">{t(state.isFeedback ? 'web.notifications.unsubscribe.doneFeedback' : 'web.notifications.unsubscribe.done')}</p>
        {!state.isFeedback && settingsLink}
      </div>
    )
  } else if (state.step === 'cancelled') {
    body = (
      <div role="status" className="flex flex-col gap-2" data-unsubscribe-cancelled="">
        <p className="text-label text-foreground">{t('web.notifications.unsubscribe.cancelled')}</p>
        {!state.isFeedback && settingsLink}
      </div>
    )
  } else if (state.step === 'expired') {
    body = (
      <div role="alert" className="flex flex-col gap-2" data-unsubscribe-expired="">
        <p className="text-label text-foreground">{t(state.isFeedback ? 'web.notifications.unsubscribe.expiredFeedback' : 'web.notifications.unsubscribe.expired')}</p>
        {!state.isFeedback && settingsLink}
      </div>
    )
  } else {
    body = (
      <div role="alert" className="flex flex-col gap-2" data-unsubscribe-failed="">
        <p className="text-label text-foreground">{t(state.words ?? (state.isFeedback ? 'web.notifications.unsubscribe.failedFeedback' : 'web.notifications.unsubscribe.failed'))}</p>
        <SecondaryButton className="self-start" onClick={() => void again()} data-unsubscribe-again="">{t('web.notifications.retry')}</SecondaryButton>
        {!state.isFeedback && settingsLink}
      </div>
    )
  }

  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.notifications.unsubscribe.title')}</h1>
      {body}
    </PageColumn>
  )
}
