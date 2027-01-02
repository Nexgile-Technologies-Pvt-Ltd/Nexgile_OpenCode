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
 * - Somebody new, who is in no organisation (`newcomer`), accepts on their first page (`pages/first-run`) beside their name
 *   and their company, when they came to `/` or `/welcome`; any other address keeps this screen before its own page.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FileCheck2, FileText, LoaderCircle } from 'lucide-react'
import type { LegalRequired, LegalRequirement } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { codeOf, lastWords, wasMaybeDone } from '../shell/errors'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { useShellTitle } from '../shell/titles'
import { LEGAL_LINK_LABELS } from './links'
import { LegalAction } from './LegalAction'
import { formatLegalDate } from './dates'

type Load =
  | { status: 'loading' }
  | { status: 'ready'; required: LegalRequirement[] }
  | { status: 'newcomer'; required: LegalRequirement[]; person: NonNullable<LegalRequired['newcomer']> }
  | { status: 'failed' }

const FirstRunPage = lazy(() => import('../pages/first-run/FirstRunPage').then(m => ({ default: m.FirstRunPage })))

/** The addresses that lead nowhere in particular: `/`, and the welcome page. */
const startsHere = () => ['/', '/welcome'].includes(window.location.pathname)

export default function AcceptScreen() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [checked, setChecked] = useState(false)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<{ key: string; values?: Record<string, string | number> } | null>(null)
  // It stands in for another page: the tab would keep the name of that one, and at `/` "Loading" for as long as somebody fills in the form
  useShellTitle(load.status === 'loading' ? null : load.status === 'newcomer' ? 'web.titles.welcome' : 'web.legal.accept.title')

  const read = useCallback(async () => {
    try {
      const answer = await platform.call('legal.required', {})
      platform.setCsrfToken(answer.csrfToken)
      // Nothing left to accept (accepted in another tab): the session shows the page
      if (answer.required.length === 0) {
        await sessionStore.refresh()
        return
      }
      setLoad(answer.newcomer && startsHere() ? { status: 'newcomer', required: answer.required, person: answer.newcomer } : { status: 'ready', required: answer.required })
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
      if (codeOf(error) === 'legal_version_outdated') {
        setChecked(false)
        setProblem({ key: 'web.legal.accept.outdated' })
        await read()
        // nobody knows whether it was saved when no answer came
      } else setProblem(wasMaybeDone(error) ? lastWords(error) : { key: 'web.legal.accept.failed' })
      setSending(false)
    }
  }

  if (load.status === 'newcomer') {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <FirstRunPage person={load.person} documents={load.required} />
      </Suspense>
    )
  }
  return (
    <LegalAction className="legal-accept">
      <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 sm:gap-x-3 sm:gap-y-1" data-legal-accept="">
        <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-accent-tint text-accent sm:size-10">
          <FileCheck2 className="size-5" strokeWidth={1.75} />
        </span>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.legal.accept.title')}</h1>
        <p className="col-span-full text-label leading-relaxed text-secondary sm:col-start-2">{t('web.legal.accept.body')}</p>
      </header>
      {load.status === 'loading' && (
        <p role="status" className="flex min-h-20 items-center justify-center gap-2 rounded-xl border border-border bg-sunken px-4 text-center text-label-sm text-secondary">
          <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />
          {t('web.legal.accept.loading')}
        </p>
      )}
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
          <ul className="overflow-hidden rounded-xl border border-border bg-background text-label divide-y divide-border">
            {load.required.map((item) => (
              <li key={item.document} className="relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2.5 hover:bg-fill-hover focus-within:bg-fill-hover sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:px-4">
                <span aria-hidden="true" className="col-start-1 row-span-2 row-start-1 grid size-9 place-items-center rounded-lg bg-sunken text-accent sm:row-span-1">
                  <FileText className="size-4" strokeWidth={1.75} />
                </span>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-start-2 row-start-1 w-fit max-w-full font-semibold text-accent after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
                >
                  {t(LEGAL_LINK_LABELS[item.document])}
                </a>
                <span className="col-start-2 row-start-2 text-label-sm text-secondary sm:col-start-3 sm:row-start-1">
                  {t('web.legal.accept.version', { date: formatLegalDate(item.version, i18n.language) })}
                </span>
                <ExternalLink aria-hidden="true" className="col-start-3 row-span-2 row-start-1 size-4 text-tertiary sm:col-start-4 sm:row-span-1" />
              </li>
            ))}
          </ul>
          {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
          <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-sunken p-3 text-label-sm font-medium has-[:checked]:border-accent/40 has-[:checked]:bg-accent-tint sm:px-4">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className="size-4 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"
            />
            <span>{t('web.legal.accept.checkbox')}</span>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <PrimaryButton type="submit" className="rounded-lg font-semibold" disabled={!checked || sending}>{t('web.legal.accept.submit')}</PrimaryButton>
            <SecondaryButton className="rounded-lg" onClick={() => void sessionStore.signOut()}>{t('web.legal.accept.signOut')}</SecondaryButton>
          </div>
        </form>
      )}
      {load.status !== 'ready' && (
        <div>
          <SecondaryButton onClick={() => void sessionStore.signOut()}>{t('web.legal.accept.signOut')}</SecondaryButton>
        </div>
      )}
    </LegalAction>
  )
}
