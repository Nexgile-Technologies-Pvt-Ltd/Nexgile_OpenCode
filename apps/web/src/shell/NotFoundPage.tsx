/**
 * The not-found page (WEB-01): any path no route matches, and what a person may not open, such as a workspace they were
 * taken out of. The two say the same, so nobody learns from the page whether something is there.
 *
 * A page that stood here a moment ago says why it closed. One of a project that is still open to the person says so by its name (`was-here.ts`);
 * whoever is out of the whole project reads no name of it any more. What was typed and not sent stands there to copy (QAL).
 * Somebody who was taken out of the organisation while a page of it was open reads that they are no member any more (`left`).
 *
 * Many come here with a link that a colleague sent (QAL). Who has two accounts reads with which one they are signed in and can take the other,
 * and comes back to the same address. An address with a project's key in small letters is looked for in capitals before the page says no.
 */
import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../pages/page-parts'
import { wordsOfGone } from './kept-typing'
import { WordsToCopy } from './WordsToCopy'
import { usePageHeadingFocus } from './page-heading'
import { PageHomeContext } from './page-home'
import { platform } from './platform'
import { currentReturnTo, signInPathFor } from './return-to'
import { navigateShell, useShellPath } from './router'
import { inCapitals } from './sent-link'
import { sessionStore, useSession } from './session'
import { ShellLink } from './ShellLink'
import { useShellTitle } from './titles'
import { nameOfShown } from './was-here'

/**
 * `wasOpen`: the page stood here a moment ago, as far as whoever draws this one knows. `left`: the name of the organisation that it is of,
 * which this tab showed until the person was no member any more.
 */
export default function NotFoundPage({ wasOpen = false, left }: { wasOpen?: boolean; left?: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle(left ? 'web.titles.notMember' : 'web.titles.notFound')
  const path = useShellPath()
  const project = useContext(PageHomeContext)
  const home = left ? null : project
  useEffect(() => project?.lookAgain?.(), [project])
  const name = nameOfShown(path)
  const was = home && name
  // The page that is gone is still drawn while this one renders for the first time
  const [gone] = useState(() => ({ path, typed: left || wasOpen || name !== null ? wordsOfGone(path) : [] }))
  const typed = gone.path === path ? gone.typed : []
  const meant = left ? null : inCapitals(path)
  useEffect(() => {
    if (meant !== null) navigateShell(`${meant}${window.location.search}${window.location.hash}`, { replace: true })
  }, [meant])
  if (meant !== null) return null
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-3 px-4 py-8 text-center" data-page-gone={was ?? undefined} data-not-member={left ? '' : undefined}>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{left ? t('web.shell.notMember.title', { name: left }) : t('web.shell.notFound.title')}</h1>
      <p className="max-w-md text-label-sm text-foreground/65 wrap-anywhere" data-was-open={wasOpen ? '' : undefined}>
        {left ? t('web.shell.notMember.description') : was ? t('web.shell.notFound.gone', { name: was }) : t(wasOpen ? 'web.shell.notFound.wasOpen' : 'web.shell.notFound.description')}
      </p>
      {typed.length > 0 && (
        <section aria-labelledby="typed-on-it" className="flex w-full max-w-lg flex-col gap-3 rounded-lg border border-border bg-background px-4 py-3 text-start" data-typed-on-it="">
          <h2 id="typed-on-it" className="text-label font-semibold">{t('web.keptTyping.title')}</h2>
          <p className="text-label-sm text-foreground/80">{t('web.keptTyping.gone')}</p>
          <ul className="flex flex-col gap-3">{typed.map((field, at) => <WordsToCopy key={`${at}-${field.dialog}-${field.label}`} field={field} />)}</ul>
        </section>
      )}
      {home && <ShellLink href={home.href} className="max-w-md text-label text-accent underline-offset-4 wrap-anywhere hover:underline" data-page-home="">{t('web.shell.notFound.back', { name: home.name })}</ShellLink>}
      <a href="/" className="inline-flex items-center text-label text-accent underline-offset-4 hover:underline pointer-coarse:min-h-11">{t('web.shell.notFound.home')}</a>
      {!left && !wasOpen && name === null && !home && <OtherAccount path={path} />}
    </div>
  )
}

/** Who is signed in, for whoever has an account at work and one of their own: the link may be for the other one. */
function OtherAccount({ path }: { path: string }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [isLeaving, setLeaving] = useState(false)
  const email = session?.user.email
  if (!email || !/^\/(?:o|shared)\//.test(path)) return null
  const signInAgain = async () => {
    setLeaving(true)
    const returnTo = currentReturnTo()
    // The place behind `#` waits as in every sign-in (`SignedInRoute`). The ways to sign in are no part of the page that everybody loads
    const next = await Promise.all([import('../pages/invitation-link'), import('../pages/email-sign-in')])
      .then(async ([link, ways]) => link.otherAccountUrl(returnTo, await ways.loadSignInMethods(platform)))
      .catch(() => signInPathFor(returnTo))
    await sessionStore.signOut({ next })
  }
  return (
    <div className="mt-3 flex max-w-md flex-col items-center gap-2 border-t border-border pt-4 text-label-sm text-foreground/80" data-other-account="">
      <p className="wrap-anywhere">{t('web.invite.signedInAs', { email })}</p>
      <SecondaryButton disabled={isLeaving} onClick={() => void signInAgain()}>{t('web.invite.useAnotherAccount')}</SecondaryButton>
    </div>
  )
}
