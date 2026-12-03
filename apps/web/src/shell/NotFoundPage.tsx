/** The not-found page (WEB-01): any path no route matches. */
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from './page-heading'
import { useShellTitle } from './titles'

export default function NotFoundPage() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('web.titles.notFound')
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.shell.notFound.title')}</h1>
      <p className="text-label-sm text-foreground/60">{t('web.shell.notFound.description')}</p>
      <a href="/" className="text-label text-accent underline-offset-4 hover:underline">{t('web.shell.notFound.home')}</a>
    </div>
  )
}
