/** A reserved route that its issue has not built yet (WEB-01): names the route and the issue. */
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from './page-heading'
import type { ShellPageProps } from './routes'

export default function PlaceholderPage({ pattern, owner }: ShellPageProps & { pattern: string; owner: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.shell.placeholder.title')}</h1>
      <p className="text-label-sm text-foreground/60" data-route-pattern={pattern} data-route-owner={owner}>
        {t('web.shell.placeholder.description', { route: pattern.replace(/^\//, ''), issue: owner })}
      </p>
    </div>
  )
}
