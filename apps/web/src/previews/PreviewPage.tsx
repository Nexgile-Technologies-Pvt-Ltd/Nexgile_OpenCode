/**
 * `/previews/<name>` (SHW-1, docs/cloud/previews.md): the way to an app that runs in somebody's workspace. Whoever opens its address without having
 * been there comes here first, on our own domain, which the app has no part in:
 *
 * - Signed out: the same words for every name, also one that no preview has. Whose it is, only somebody who may know it reads.
 * - The first visit: whose app it is, and what it learns about the visitor. An app can look like anything, also like our sign-in.
 * - Not shared with this person, who is in the organisation: whom to ask.
 * - Shared, and the organisation is not reached from where they are (CTL-4): that, and whom to ask.
 * - Anything else, such as another organisation's: there is no preview here.
 * - With a password, where the organisation lets apps be shared that way: the question for it stands beside each of these answers, whatever the name, so
 *   it says nothing about one. Whoever comes in by it needs no account.
 * - Else straight on. The address of the app comes with a code that works once, for a minute, so it is never written into a link here.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PREVIEW_NAME, type OpenPreviewResponse } from '@nexgile/platform-client/schemas/previews'
import { RETURN_TO_MAX_LENGTH } from '@nexgile/platform-client/schemas/auth'
import { ContinueWithAccount } from '../pages/ContinueWithAccount'
import { loadSignInMethods } from '../pages/email-sign-in'
import { otherAccountUrl } from '../pages/invitation-link'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { shortName } from '../shell/display'
import { type Refusal, refusalOf } from '../shell/address-refusals'
import { codeOf, detailsOf, isHandledBySession, retryAfterOf } from '../shell/errors'
import { LoadingScreen } from '../shell/LoadingScreen'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { RefusedWords } from '../shell/RefusedWords'
import { safeReturnTo, signInPathFor } from '../shell/return-to'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { sessionStore, useSession } from '../shell/session'
import { AcceptScreen, SessionErrorScreen } from '../shell/SignedInRoute'

type Asked = Exclude<OpenPreviewResponse, { state: 'open' }>
export type PreviewLook = { status: 'signedOut' } | { status: 'refused'; refusal: Refusal } | { status: 'gone' } | { status: 'failed' } | ({ status: 'asked' } & Asked)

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
  const { t } = useTranslation()
  const name = params.name ?? ''
  const [path] = useState(() => pathAskedFor(window.location.search))
  const { state, session, error, refresh } = useSession()
  const [look, setLook] = useState<PreviewLook | null>(null)
  const [round, setRound] = useState(0)
  const [isBusy, setBusy] = useState(false)
  /** The password that let somebody in who reads now whose preview it is; kept here only, for the second request. */
  const [password, setPassword] = useState<string | null>(null)
  const [byPassword, setByPassword] = useState<PreviewLook | null>(null)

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
      if (codeOf(failure) === 'address_refused') return { status: 'refused', refusal: refusalOf(detailsOf(failure)) }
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

  const unlock = async (typed: string, seen: boolean): Promise<string | null> => {
    const wrong = t('web.preview.password.wrong')
    if (!PREVIEW_NAME.test(name)) return wrong
    try {
      const answer = await platform.call('previews.unlock', { body: { name, password: typed, path, seen } })
      if (answer.state === 'open') window.location.replace(answer.url)
      else {
        setPassword(typed)
        setByPassword({ status: 'asked', ...answer })
        setBusy(false)
      }
      return null
    } catch (failure) {
      const code = codeOf(failure)
      if (code === 'address_refused') {
        setPassword(typed)
        setByPassword({ status: 'refused', refusal: refusalOf(detailsOf(failure)) })
        setBusy(false)
        return null
      }
      if (code === 'rate_limited') return t('web.preview.password.tooOften', { count: Math.max(1, Math.ceil(retryAfterOf(failure) / 60)) })
      return code === 'forbidden' || code === 'validation_failed' ? wrong : t('web.preview.password.failed')
    }
  }
  if (byPassword && password !== null) {
    return (
      <PreviewCard
        look={byPassword} isBusy={isBusy} isGuest
        onMain={() => {
          setBusy(true)
          // The password was changed, or the preview ended, while they read: they type it again
          void unlock(password, byPassword.status === 'asked').then(why => { if (why) { setByPassword(null); setPassword(null); setBusy(false) } })
        }}
      />
    )
  }
  const withPassword = <PasswordEntry onOpen={typed => unlock(typed, false)} />

  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  if (state === 'signed-out') return <PreviewCard look={{ status: 'signedOut' }} onMain={() => navigateShell(signInPathFor(wayBack(name, path)))}>{withPassword}</PreviewCard>
  if (state !== 'signed-in' || look === null) return <LoadingScreen />
  return (
    <PreviewCard
      look={look} email={session?.user.email ?? undefined} visitor={session?.user.displayName ?? null} isBusy={isBusy}
      onMain={() => {
        if (look.status === 'failed' || look.status === 'refused') return setRound(n => n + 1)
        setBusy(true)
        void open(true).then(next => { if (next) { setLook(next); setBusy(false) } })
      }}
      onOtherAccount={() => {
        setBusy(true)
        void loadSignInMethods(platform).then(methods => sessionStore.signOut({ next: otherAccountUrl(wayBack(name, path), methods) }))
      }}
    >
      {(look.status === 'gone' || (look.status === 'asked' && look.state === 'ask')) && withPassword}
    </PreviewCard>
  )
}

export function PreviewCard({ look, email, visitor = null, isBusy = false, isGuest = false, onMain, onOtherAccount, children }: {
  look: PreviewLook
  email?: string
  visitor?: string | null
  isBusy?: boolean
  /** Came with the password: nobody knows their name, and Nexgile has no page for them. */
  isGuest?: boolean
  onMain(): void
  onOtherAccount?(): void
  children?: ReactNode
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
        {look.status === 'refused'
          ? <RefusedWords {...look.refusal} heading={(refused) => <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{refused}</h1>} />
          : (
              <>
                <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{title}</h1>
                <p className="max-w-md text-label text-foreground/65 wrap-anywhere">{text}</p>
              </>
            )}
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
            <dd className="wrap-anywhere">{asked.namesVisitors && !isGuest ? t('web.preview.first.yourName', { name: visitor ?? email ?? '' }) : t('web.preview.first.nothing')}</dd>
          </dl>
        )}
        {(look.status === 'signedOut' || look.status === 'failed' || look.status === 'refused' || asked?.state === 'first') && (
          <PrimaryButton onClick={onMain} disabled={isBusy}>
            {look.status === 'signedOut' ? <ContinueWithAccount /> : t(look.status === 'refused' ? 'web.addressRefused.again' : look.status === 'failed' ? 'web.shell.retry' : 'web.preview.first.open')}
          </PrimaryButton>
        )}
        {isOther && email && (
          <>
            <p className="max-w-md text-label-sm text-foreground/65 wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>
            <SecondaryButton onClick={onOtherAccount} disabled={isBusy}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </>
        )}
        {children}
        {look.status !== 'signedOut' && !isGuest && <a href="/" className="text-label-sm text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>}
      </div>
    </div>
  )
}

/** For whoever got a password with the address. Closed at first: most people sign in. `onOpen` answers why not, in words; null when it went on. */
export function PasswordEntry({ onOpen }: { onOpen(password: string): Promise<string | null> }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [isBusy, setBusy] = useState(false)
  const busy = useRef(false)
  const [problem, setProblem] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  if (!isOpen) return <button type="button" className="min-h-9 text-label-sm text-accent underline-offset-4 hover:underline max-sm:min-h-11" onClick={() => { setOpen(true); requestAnimationFrame(() => field.current?.focus()) }} data-preview-password-ask="">{t('web.preview.password.title')}</button>
  return (
    <form
      noValidate
      className="flex w-full max-w-md flex-col gap-2 border-t border-border pt-4 text-start"
      data-preview-password-form=""
      onSubmit={event => {
        event.preventDefault()
        if (busy.current || typed === '') return
        busy.current = true
        setBusy(true)
        setProblem(null)
        void onOpen(typed).then(why => {
          busy.current = false
          setBusy(false)
          setProblem(why)
          if (why) field.current?.select()
        })
      }}
    >
      <p id={`${id}-hint`} className="text-label-sm text-foreground/65 wrap-anywhere">{t('web.preview.password.text')}</p>
      <label htmlFor={`${id}-password`} className="text-label-sm font-medium">{t('web.preview.password.label')}</label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          ref={field} id={`${id}-password`} type="password" {...KEY_FIELD} maxLength={200} value={typed} readOnly={isBusy} onChange={event => setTyped(event.target.value)}
          aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`} aria-invalid={problem ? true : undefined}
          className="h-9 min-w-0 flex-1 basis-40 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11" data-preview-password=""
        />
        <PrimaryButton type="submit" disabled={isBusy || typed === ''}>{t(isBusy ? 'web.preview.password.opening' : 'web.preview.password.open')}</PrimaryButton>
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </form>
  )
}
