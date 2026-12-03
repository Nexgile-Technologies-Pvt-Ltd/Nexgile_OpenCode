/**
 * The acceptance screen (OPS-14): what a signed-in person sees instead of any page that needs the session while the
 * platform answers 403 `legal_not_accepted` (session state `legal`): at their first sign-in, and after a new version of
 * the terms, acceptable use policy or privacy notice that asks for a new acceptance.
 *
 * - `legal.required` lists the documents to accept, each linked to its page (opened in a new tab, so the screen keeps the
 *   checkbox), and gives the session's CSRF token, which `me.get` cannot while it answers 403.
 * - Focus starts on the heading. The checkbox has its label; "Accept and continue" stays disabled until it is checked.
 * - `legal.accept` sends each document's version as listed; then the session is read again and the page the person asked
 *   for shows. A 409 `legal_version_outdated` (a version published while the screen was open) lists the documents again
 *   and asks for the checkbox again.
 * - Sign out works without accepting.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegalRequirement } from '@nexgile/platform-client'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { LEGAL_LINK_LABELS } from './links'
import { LegalLinks } from './LegalLinks'
import { formatLegalDate } from './dates'

type Load = { status: 'loading' } | { status: 'ready'; required: LegalRequirement[] } | { status: 'failed' }

export default function AcceptScreen() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const checkboxId = useId()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [checked, setChecked] = useState(false)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<'failed' | 'outdated' | null>(null)

  const read = useCallback(async () => {
    try {
      const answer = await platform.call('legal.required', {})
      platform.setCsrfToken(answer.csrfToken)
      // Nothing left to accept (accepted in another tab): the session shows the page
      if (answer.required.length === 0) {
        await sessionStore.refresh()
        return
      }
      setLoad({ status: 'ready', required: answer.required })
    } catch {
      setLoad({ status: 'failed' })
    }
  }, [])

  useEffect(() => {
    void read()
  }, [read])

  async function accept() {
    if (load.status !== 'ready' || !checked || sending) return
    setSending(true)
    setProblem(null)
    try {
      await platform.call('legal.accept', { body: load.required.map(({ document, version }) => ({ document, version })) })
      await sessionStore.refresh()
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'legal_version_outdated') {
        setChecked(false)
        setProblem('outdated')
        await read()
      } else setProblem('failed')
      setSending(false)
    }
  }

  return (
    <PageColumn className="min-h-full justify-center">
      <div className="flex flex-col gap-2" data-legal-accept="">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.legal.accept.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.legal.accept.body')}</p>
      </div>
      {load.status === 'loading' && <p role="status" className="text-label-sm text-foreground/70">{t('web.legal.accept.loading')}</p>}
      {load.status === 'failed' && (
        <>
          <Notice>{t('web.legal.accept.loadFailed')}</Notice>
          <div>
            <SecondaryButton onClick={() => { setLoad({ status: 'loading' }); void read() }}>{t('web.legal.accept.retry')}</SecondaryButton>
          </div>
        </>
      )}
      {load.status === 'ready' && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void accept()
          }}
        >
          <ul className="flex flex-col gap-2 rounded-md border border-border p-3 text-label-sm">
            {load.required.map((item) => (
              <li key={item.document} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-4">
                  {t(LEGAL_LINK_LABELS[item.document])}
                </a>
                <span className="text-foreground/70">{t('web.legal.accept.version', { date: formatLegalDate(item.version, i18n.language) })}</span>
              </li>
            ))}
          </ul>
          {problem && <Notice>{t(problem === 'outdated' ? 'web.legal.accept.outdated' : 'web.legal.accept.failed')}</Notice>}
          <div className="flex items-start gap-2">
            <input
              id={checkboxId}
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <label htmlFor={checkboxId} className="text-label-sm">{t('web.legal.accept.checkbox')}</label>
          </div>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={!checked || sending}>{t('web.legal.accept.submit')}</PrimaryButton>
            <SecondaryButton onClick={() => void sessionStore.signOut()}>{t('web.legal.accept.signOut')}</SecondaryButton>
          </div>
        </form>
      )}
      {load.status !== 'ready' && (
        <div>
          <SecondaryButton onClick={() => void sessionStore.signOut()}>{t('web.legal.accept.signOut')}</SecondaryButton>
        </div>
      )}
      <footer className="mt-auto pt-6">
        <LegalLinks />
      </footer>
    </PageColumn>
  )
}
