/**
 * The not-found page (WEB-01): any path no route matches, and what a person may not open, such as a workspace they were
 * taken out of. The two say the same, so nobody learns from the page whether something is there.
 *
 * A page that stood here a moment ago says why it closed. One of a project that is still open to the person says so by its name (`was-here.ts`);
 * whoever is out of the whole project reads no name of it any more. What was typed and not sent stands there to copy (QAL).
 * Somebody who was taken out of the organisation while a page of it was open reads that they are no member any more (`left`).
 */
import { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { wordsOfGone } from './kept-typing'
import { WordsToCopy } from './KeptTyping'
import { usePageHeadingFocus } from './page-heading'
import { PageHomeContext } from './page-home'
import { useShellPath } from './router'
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
  const name = nameOfShown(path)
  const was = home && name
  // The page that is gone is still drawn while this one renders for the first time
  const [gone] = useState(() => ({ path, typed: left || wasOpen || name !== null ? wordsOfGone(path) : [] }))
  const typed = gone.path === path ? gone.typed : []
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
      <a href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>
    </div>
  )
}
