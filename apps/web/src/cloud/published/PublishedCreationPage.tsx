/**
 * `/p/<name>` (SHW-3, docs/cloud/published-creations.md): a creation that somebody published, for whoever may open it. No workspace runs for it.
 *
 * - Signed out: a page that is for everybody with the link opens. For every other name, also one that no page has, there are the same words and the sign-in.
 * - In the organisation and not among those it is for: whom to ask. Anything else: there is no such page.
 * - Whoever looks after it has a way to its versions and to who opens it; that is another page (`OnePublished`), so this one is what the others see.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PUBLICATION_NAME, type PublishedPage } from '@nexgile/platform-client'
import { ContinueWithAccount } from '../../pages/ContinueWithAccount'
import { loadSignInMethods } from '../../pages/email-sign-in'
import { otherAccountUrl } from '../../pages/invitation-link'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { nameProps, shortName } from '../../shell/display'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { RefusedWords } from '../../shell/RefusedWords'
import { signInPathFor } from '../../shell/return-to'
import { navigateShell } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { sessionStore, useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { AcceptScreen, SessionErrorScreen } from '../../shell/SignedInRoute'
import { shellTitle, useWholeTitle } from '../../shell/titles'
import { publishedPath } from './paths'
import { PublishedFrame } from './PublishedFrame'
import { dayWords } from './published-model'
import { type PublishedLook, usePublished } from './use-published'
import type { VisitClient } from './visit'

export default function PublishedCreationPage({ params, client = platform }: ShellPageProps & { client?: VisitClient }) {
  const { t } = useTranslation()
  const name = params.name ?? ''
  const isName = PUBLICATION_NAME.test(name)
  const { state, session, error, refresh } = useSession()
  const hasAccount = state === 'signed-in'
  const isKnown = hasAccount || state === 'signed-out'
  const { visit, look, newer, again, onGone, onSeen } = usePublished(client, isName && isKnown ? name : null, hasAccount)
  useWholeTitle(look.status === 'open' ? shellTitle(shortName(look.page.title), t('web.shell.productName')) : null)
  // The address opens the page for whoever has it, so it belongs into no search engine
  useEffect(() => {
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex, nofollow'
    document.head.append(robots)
    return () => robots.remove()
  }, [])
  const [isBusy, setBusy] = useState(false)
  const path = `/p/${encodeURIComponent(name)}`
  const otherAccount = useCallback(() => {
    setBusy(true)
    void loadSignInMethods(platform).then((methods) => sessionStore.signOut({ next: otherAccountUrl(path, methods) }))
  }, [path])

  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  if (!isKnown || (isName && look.status === 'loading')) return <LoadingScreen />
  if (look.status === 'open' && visit) {
    const { manage } = look.page
    const slug = manage && session?.memberships.find((one) => one.orgId === manage.orgId)?.slug
    return (
      <Page key={look.page.version} page={look.page} manageHref={manage && slug ? publishedPath(slug, manage.publicationId) : null} newer={newer} onAgain={again}>
        <PublishedFrame visit={visit} page={look.page} html={look.html} onGone={onGone} onSeen={onSeen} className="min-h-0 flex-1" />
      </Page>
    )
  }
  const shown = !isName ? { status: 'gone' as const } : look
  return <NoPage look={shown as Exclude<PublishedLook, { status: 'open' | 'loading' }>} isSignedOut={!hasAccount} email={session?.user.email ?? ''} isBusy={isBusy} onSignIn={() => navigateShell(signInPathFor(path))} onAgain={again} onOtherAccount={otherAccount} />
}

function Page({ page, manageHref, newer, onAgain, children }: { page: PublishedPage; manageHref: string | null; newer: number | null; onAgain(): void; children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const isStranger = page.by === null
  const name = page.by ?? page.organization
  const date = dayWords(page.publishedAt, i18n.language || 'en')
  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-foreground" data-published={page.version}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2 sm:px-6">
        <h1 ref={heading} tabIndex={-1} className="min-w-0 max-w-full flex-1 basis-60 text-copy font-semibold wrap-anywhere outline-none" {...nameProps(page.title, 200)} />
        <p className="min-w-0 text-label-sm text-secondary wrap-anywhere">{name === null ? date : t('cloud.published.by', { name: shortName(name, 80), date })}</p>
        {manageHref && <ShellLink href={manageHref} className={`${SECONDARY_BUTTON_CLASS} min-h-9 max-sm:min-h-11`} data-published-manage="">{t('cloud.published.visit.manage')}</ShellLink>}
      </div>
      {isStranger && <p className="border-b border-border bg-foreground/[0.03] px-4 py-1.5 text-label-sm text-secondary wrap-anywhere sm:px-6" data-published-stranger="">{page.organization === null ? t('cloud.published.visit.strangerNobody') : t('cloud.published.visit.stranger', { org: shortName(page.organization, 80) })}</p>}
      <Newer newer={newer} onAgain={onAgain} />
      {children}
    </div>
  )
}

/** Another version is out than the one on the screen: the person decides when it changes under their hands. */
export function Newer({ newer, onAgain }: { newer: number | null; onAgain(): void }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="empty:hidden">
      {newer !== null && (
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-info-tint px-4 py-1.5 text-label-sm sm:px-6" data-published-newer={newer}>
          <span className="min-w-0 wrap-anywhere">{t('cloud.published.visit.newer')}</span>
          <SecondaryButton className="min-h-8 px-3 text-label-sm max-sm:min-h-11" onClick={onAgain}>{t('cloud.published.visit.show')}</SecondaryButton>
        </div>
      )}
    </div>
  )
}

function NoPage({ look, isSignedOut, email, isBusy, onSignIn, onAgain, onOtherAccount }: {
  look: Exclude<PublishedLook, { status: 'open' | 'loading' }>
  isSignedOut: boolean
  email: string
  isBusy: boolean
  onSignIn(): void
  onAgain(): void
  onOtherAccount(): void
}) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const words = (): { title: string; text: string } => {
    if (look.status === 'failed') return { title: t('cloud.published.failed.title'), text: t('cloud.published.failed.text') }
    if (look.status === 'ask') {
      const org = shortName(look.organization ?? '', 80)
      if (look.person === null) return { title: t('cloud.published.ask.titleNobody'), text: t('cloud.published.ask.textNobody', { org }) }
      return { title: t('cloud.published.ask.title', { name: shortName(look.person, 80) }), text: t('cloud.published.ask.text', { name: shortName(look.person, 80), org }) }
    }
    return isSignedOut ? { title: t('cloud.published.signIn.title'), text: t('cloud.published.signIn.text') } : { title: t('cloud.published.gone.title'), text: t('cloud.published.gone.text') }
  }
  const { title, text } = words()
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 py-10 font-sans text-foreground">
      <div className="flex w-full max-w-lg flex-col items-center gap-3 rounded-lg border border-border bg-foreground/[0.02] px-6 py-8 text-center" data-published-none={isSignedOut && look.status === 'gone' ? 'signedOut' : look.status}>
        {look.status === 'refused'
          ? <RefusedWords {...look.refusal} heading={(refused) => <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{refused}</h1>} />
          : (
              <>
                <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{title}</h1>
                <p className="max-w-md text-label text-foreground/65 wrap-anywhere">{text}</p>
              </>
            )}
        {(look.status === 'failed' || look.status === 'refused') && <PrimaryButton onClick={onAgain}>{t('web.shell.retry')}</PrimaryButton>}
        {isSignedOut && look.status === 'gone' && <PrimaryButton onClick={onSignIn}><ContinueWithAccount /></PrimaryButton>}
        {!isSignedOut && look.status !== 'failed' && (
          <>
            <p className="max-w-md text-label-sm text-foreground/65 wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>
            <SecondaryButton onClick={onOtherAccount} disabled={isBusy}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
          </>
        )}
        {!isSignedOut && <a href="/" className="text-label-sm text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>}
      </div>
    </div>
  )
}
