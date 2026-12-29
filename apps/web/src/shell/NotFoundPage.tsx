/**
 * The not-found page (WEB-01): any path no route matches, and what a person may not open, such as a workspace they were
 * taken out of. The two say the same, so nobody learns from the page whether something is there. `wasOpen`: the page stood
 * here a moment ago, and the person is told why it closed.
 */
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from './page-heading'
import { useShellTitle } from './titles'

export default function NotFoundPage({ wasOpen = false }: { wasOpen?: boolean }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('web.titles.notFound')
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.shell.notFound.title')}</h1>
      <p className="max-w-md text-label-sm text-foreground/65" data-was-open={wasOpen ? '' : undefined}>{t(wasOpen ? 'web.shell.notFound.wasOpen' : 'web.shell.notFound.description')}</p>
      <a href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>
    </div>
  )
}
