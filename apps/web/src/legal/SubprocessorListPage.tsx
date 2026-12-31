/**
 * `/legal/subprocessors/confirm#t=<token>` and `/legal/subprocessors/unsubscribe#t=<token>` (OPS-14, #475), public: the
 * pages the emails of the subprocessor-change list link to. The token leaves the address bar before the first paint;
 * the page asks first and sends the token only when the button is pressed (once, however often it is pressed). A bad
 * or expired token says so; nothing changes on load. Any other `/legal/subprocessors/<x>` is the not-found page.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PrimaryButton } from '../pages/page-parts'
import { LegalAction } from './LegalAction'
import NotFoundPage from '../shell/NotFoundPage'
import { usePageHeadingFocus } from '../shell/page-heading'
import { useShellTitle } from '../shell/titles'
import { platform } from '../shell/platform'
import type { ShellPageProps } from '../shell/routes'
import { useFragmentLinks } from '../shell/fragment-link'
import { useTaken } from '../shell/use-taken'
import { isListAction, sendListToken, SUBPROCESSOR_NOTICE_DAYS, takeListToken, type ListAction, type ListPageState } from './subprocessor-list'

export default function SubprocessorListPage({ params }: ShellPageProps) {
  const action = params.action
  if (!isListAction(action)) return <NotFoundPage />
  return <ListLinkPage key={action} action={action} />
}

function pageToken(action: ListAction): string | null {
  if (typeof window === 'undefined') return null
  return takeListToken(action, { hash: window.location.hash, replace: path => window.history.replaceState(window.history.state, '', path) })
}

function ListLinkPage({ action }: { action: ListAction }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle(action === 'confirm' ? 'web.legal.subprocessorList.confirm.title' : 'web.legal.subprocessorList.unsubscribe.title')
  // Read during the first render, so the address bar never keeps it past the first paint
  const token = useRef(useTaken(`subprocessorList:${action}`, () => pageToken(action)))
  const [state, setState] = useState<ListPageState>(token.current ? { step: 'ask' } : { step: 'expired' })
  const sending = useRef(false)
  // Another email's link opened in this tab: that one from here on
  useFragmentLinks(() => {
    token.current = pageToken(action)
    sending.current = false
    setState(token.current ? { step: 'ask' } : { step: 'expired' })
  })

  async function press() {
    if (sending.current || (state.step !== 'ask' && state.step !== 'failed') || !token.current) return
    sending.current = true
    setState({ step: 'sending' })
    const next = await sendListToken(platform, action, token.current)
    // A failure (not a refused token) may be tried again
    if (next.step === 'failed') sending.current = false
    setState(next)
  }

  const confirm = action === 'confirm'
  const back = (
    <a href="/legal/subprocessors" className="text-label-sm text-accent underline underline-offset-2" data-subprocessor-list-back="">
      {t('web.legal.subprocessorList.back')}
    </a>
  )
  let body
  if (state.step === 'ask' || state.step === 'sending') {
    body = (
      <>
        <p className="text-label text-foreground" data-subprocessor-list-question="">
          {confirm ? t('web.legal.subprocessorList.confirm.question', { days: SUBPROCESSOR_NOTICE_DAYS }) : t('web.legal.subprocessorList.unsubscribe.question')}
        </p>
        <div className="flex gap-2">
          <PrimaryButton onClick={() => void press()} disabled={state.step === 'sending'} aria-busy={state.step === 'sending'} data-subprocessor-list-action={action}>
            {confirm ? t('web.legal.subprocessorList.confirm.action') : t('web.legal.subprocessorList.unsubscribe.action')}
          </PrimaryButton>
        </div>
      </>
    )
  } else if (state.step === 'done') {
    body = (
      <div role="status" className="flex flex-col gap-2" data-subprocessor-list-done="">
        <p className="text-label text-foreground">{confirm ? t('web.legal.subprocessorList.confirm.done') : t('web.legal.subprocessorList.unsubscribe.done')}</p>
        {back}
      </div>
    )
  } else if (state.step === 'expired') {
    body = (
      <div role="alert" className="flex flex-col gap-2" data-subprocessor-list-expired="">
        <p className="text-label text-foreground">{confirm ? t('web.legal.subprocessorList.confirm.expired') : t('web.legal.subprocessorList.unsubscribe.expired')}</p>
        {back}
      </div>
    )
  } else {
    body = (
      <div role="alert" className="flex flex-col gap-2" data-subprocessor-list-failed="">
        <p className="text-label text-foreground">{t('web.legal.subprocessorList.failed')}</p>
        <div className="flex gap-2">
          <PrimaryButton onClick={() => void press()} data-subprocessor-list-retry="">
            {t('web.legal.subprocessorList.retry')}
          </PrimaryButton>
        </div>
        {back}
      </div>
    )
  }

  return (
    <LegalAction>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
        {confirm ? t('web.legal.subprocessorList.confirm.title') : t('web.legal.subprocessorList.unsubscribe.title')}
      </h1>
      {body}
    </LegalAction>
  )
}
