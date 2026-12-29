/**
 * The page of an area that is made of agents (Cowork, Studio) in an organisation that uses no AI (docs/cloud/organisation-ai.md): a saved
 * link or a bookmark still comes here, and the reason is no fault and no pause, so it does not say "for now".
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { settingsPath } from '../settings/registry'
import { useCurrentOrg } from './OrgRoute'
import { usePageHeadingFocus } from './page-heading'
import { ShellLink } from './ShellLink'

export function UsesNoAiPage({ text, children }: { text: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center" data-uses-no-ai="">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.noAi.title')}</h1>
      <p className="max-w-md text-label-sm leading-relaxed text-secondary">{text}</p>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-label-sm">
        {children}
        <ShellLink href={settingsPath(org.slug, 'ai')} className="text-accent underline underline-offset-2">{t('web.noAi.settings')}</ShellLink>
      </div>
    </div>
  )
}
