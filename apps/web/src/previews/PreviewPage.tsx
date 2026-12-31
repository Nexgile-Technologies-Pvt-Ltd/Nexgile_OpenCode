/**
 * `/previews/<name>` (SHW-1, docs/cloud/previews.md): the way to an app that runs in somebody's workspace. Whoever opens its address without having
 * been there comes here first, on our own domain, which the app has no part in:
 *
 * - Signed out: the same words for every name, also one that no preview has. Whose it is, only somebody who may know it reads.
 * - The first visit: whose app it is, and what it learns about the visitor. An app can look like anything, also like our sign-in.
 * - Not shared with this person, who is in the organisation: whom to ask.
 * - Anything else, such as another organisation's: there is no preview here.
 * - Else straight on. The address of the app comes with a code that works once, for a minute, so it is never written into a link here.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PREVIEW_NAME, type OpenPreviewResponse } from '@nexgile/platform-client/schemas/previews'
import { RETURN_TO_MAX_LENGTH } from '@nexgile/platform-client/schemas/auth'
import { loadSignInMethods } from '../pages/email-sign-in'
import { otherAccountUrl } from '../pages/invitation-link'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { shortName } from '../shell/display'
import { codeOf, isHandledBySession } from '../shell/errors'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { safeReturnTo, signInPathFor } from '../shell/return-to'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { sessionStore, useSession } from '../shell/session'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'

type Asked = Exclude<OpenPreviewResponse, { state: 'open' }>
export type PreviewLook = { status: 'signedOut' } | { status: 'gone' } | { status: 'failed' } | ({ status: 'asked' } & Asked)

/** The path of the app that was asked for, as the door of the previews sends it along. */
export function pathAskedFor(search: string): string {
  const to = new URLSearchParams(search).get('to')
  return to !== null && to.length <= 4_000 && /^\/(?![/\\])/.test(to) ? to : '/'
}

/** This page after a sign-in. An address too long for that comes back to the preview's first page. */
export function wayBack(name: string, path: string): string {
  const page = `/previews/${encodeURIComponent(name)}`
  const whole = path === '/' ? page : `${page}?${new URLSearchParams({ to: path })}`
  return whole.length <= RETURN_TO_MAX_LENGTH && safeReturnTo(whole) === whole ? whole : page
}

export default function PreviewPage({ params }: ShellPageProps) {
  const name = params.name ?? ''
  const [path] = useState(() => pathAskedFor(window.location.search))
  const { state, session, error, refresh } = useSession()
  const [look, setLook] = useState<PreviewLook | null>(null)
  const [round, setRound] = useState(0)
  const [isBusy, setBusy] = useState(false)

  const open = useCallback(async (seen: boolean): Promise<PreviewLook | null> => {
    if (!PREVIEW_NAME.test(name)) return { status: 'gone' }
    try {
      const answer = await platform.call('previews.open', { body: { name, path, seen } })
      if (answer.state !== 'open') return { status: 'asked', ...answer }
      // "Back" in the app leads to where the person came from, not here, which would send them on again
      window.location.replace(answer.url)
      return null
    } catch (failure) {
      if (isHandledBySession(failure)) return null
      return { status: codeOf(failure) === 'not_found' ? 'gone' : 'failed' }
    }
  }, [name, path])

  useEffect(() => {
    if (state !== 'signed-in') return
    let isOver = false
    setLook(null)
    void open(false).then(next => { if (!isOver) setLook(next) })
    return () => { isOver = true }
  }, [open, round, state])

  // Back from the app by the browser's own store of pages: the button works again
  useEffect(() => {
    const again = (event: PageTransitionEvent) => { if (event.persisted) { setBusy(false); setRound(n => n + 1) } }
    window.addEventListener('pageshow', again)
    return () => window.removeEventListener('pageshow', again)
  }, [])

  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  if (state === 'signed-out') return <PreviewCard look={{ status: 'signedOut' }} onMain={() => navigateShell(signInPathFor(wayBack(name, path)))} />
  if (state !== 'signed-in' || look === null) return <LoadingScreen />
  return (
    <PreviewCard
      look={look} email={session?.user.email ?? undefined} visitor={session?.user.displayName ?? null} isBusy={isBusy}
      onMain={() => {
        if (look.status === 'failed') return setRound(n => n + 1)
        setBusy(true)
        void open(true).then(next => { if (next) { setLook(next); setBusy(false) } })
      }}
      onOtherAccount={() => {
        setBusy(true)
        void loadSignInMethods(platform).then(methods => sessionStore.signOut({ next: otherAccountUrl(wayBack(name, path), methods) }))
      }}
    />
  )
}

export function PreviewCard({ look, email, visitor = null, isBusy = false, onMain, onOtherAccount }: {
  look: PreviewLook
  email?: string
  visitor?: string | null
  isBusy?: boolean
  onMain(): void
  onOtherAccount?(): void
}) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const asked = look.status === 'asked' ? look : null
  const person = asked?.person ? shortName(asked.person, 80) : null
  const org = asked ? shortName(asked.organization, 80) : ''
  const words = (): { title: string; text: ReactNode } => {
    if (look.status === 'signedOut') return { title: t('web.preview.signIn.title'), text: t('web.preview.signIn.text') }
    if (look.status === 'failed') return { title: t('web.preview.failed.title'), text: t('web.preview.failed.text') }
    if (asked?.state === 'first') return { title: person ? t('web.preview.first.title', { name: person, org }) : t('web.preview.first.titleNobody', { org }), text: t('web.preview.first.text') }
    if (asked?.state === 'ask') return { title: person ? t('web.preview.ask.title', { name: person }) : t('web.preview.ask.titleNobody'), text: person ? t('web.preview.ask.text', { name: person, org }) : t('web.preview.ask.textNobody', { org }) }
    return { title: t('web.preview.gone.title'), text: t('web.preview.gone.text') }
  }
  const { title, text } = words()
  const isOther = look.status === 'gone' || asked?.state === 'ask'
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 py-10 font-sans text-foreground">
      <div className="flex w-full max-w-lg flex-col items-center gap-3 rounded-lg border border-border bg-foreground/[0.02] px-6 py-8 text-center" data-preview={asked?.state ?? look.status}>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{title}</h1>
        <p className="max-w-md text-label text-foreground/65 wrap-anywhere">{text}</p>
        {asked?.state === 'first' && (
          <dl className="grid w-full max-w-md grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-md border border-border bg-background px-4 py-3 text-start text-label-sm">
            <dt className="text-foreground/65">{t('web.preview.first.address')}</dt>
            <dd className="wrap-anywhere" data-preview-address="">{asked.address}</dd>
            {asked.title && (
              <>
                <dt className="text-foreground/65">{t('web.preview.first.chat')}</dt>
                <dd className="wrap-anywhere">{asked.title}</dd>
              </>
            )}
            <dt className="text-foreground/65">{t('web.preview.first.learns')}</dt>
            <dd className="wrap-anywhere">{asked.namesVisitors ? t('web.preview.first.yourName', { name: visitor ?? email ?? '' }) : t('web.preview.first.nothing')}</dd>
          </dl>
        )}
        {(look.status === 'signedOut' || look.status === 'failed' || asked?.state === 'first') && (
          <PrimaryButton onClick={onMain} disabled={isBusy}>
            {t(look.status === 'signedOut' ? 'web.signIn.continue' : look.status === 'failed' ? 'web.shell.retry' : 'web.preview.first.open')}
          </PrimaryButton>
        )}
        {isOther && email && (
          <>
            <p className="max-w-md text-label-sm text-foreground/65 wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>
            <SecondaryButton onClick={onOtherAccount} disabled={isBusy}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </>
        )}
        {look.status !== 'signedOut' && <a href="/" className="text-label-sm text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>}
      </div>
    </div>
  )
}
