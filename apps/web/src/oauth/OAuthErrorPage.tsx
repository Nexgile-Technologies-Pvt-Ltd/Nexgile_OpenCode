/**
 * `/oauth/error?code=<code>` (HND-06 step 6): where authorize sends the browser when the app or the address it wants
 * the answer at cannot be trusted with it, instead of sending the answer there. No session needed; nothing was shared.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, PageColumn } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { errorPageCode, OAUTH_ERROR_PAGE_KEYS } from './consent'

export default function OAuthErrorPage(_props: ShellPageProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const code = useMemo(() => errorPageCode(window.location.search), [])
  return (
    <PageColumn>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.oauth.error.title')}</h1>
      <div data-oauth-error={code}>
        <Notice>{t(OAUTH_ERROR_PAGE_KEYS[code])}</Notice>
      </div>
      <p className="text-label-sm text-foreground/70">{t('web.oauth.error.nothingShared')}</p>
    </PageColumn>
  )
}
