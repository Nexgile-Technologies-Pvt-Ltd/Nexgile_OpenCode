/**
 * Workspaces that run an older version, which does not hold what the page is about: they are named, because nobody else says it, and a page that shows a rule
 * would make people believe that it holds everywhere. Nobody stops them: whoever manages the workspaces is led to where that is done.
 */
import { memberAllows, type OlderWorkspaces as Older } from '@nexgile/platform-client'
import { useTranslation } from 'react-i18next'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { settingsPath } from '../registry'

export function OlderWorkspaces({ older, says }: { older: Older | undefined; /** The sentence, where a page says more exactly what does not hold. */ says?: (about: { count: number; number: string; names: string }) => string }) {
  const { t, i18n } = useTranslation()
  if (!older || older.count === 0) return null
  const locale = i18n.language || 'en'
  const names = older.first.map(({ name }) => shortName(name, 60))
  const more = older.count - names.length
  const about = {
    count: older.count,
    number: formatNumber(older.count),
    names: formatList(more > 0 ? [...names, t('web.settings.messages.notHeldMore', { count: more, number: formatNumber(more) })] : names, { locale }),
  }
  return (
    <Notice tone="info">
      <span className="wrap-anywhere" data-older-workspaces={older.count}>
        {says ? says(about) : t('web.settings.olderWorkspaces.says', about)} <ToWorkspaces />
      </span>
    </Notice>
  )
}

/** Where they are stopped and started; nothing for whoever may not do that. */
export function ToWorkspaces() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  if (!memberAllows(org, 'workspace.manage')) return null
  return <ShellLink href={settingsPath(org.slug, 'workspaces')} className="font-medium text-accent underline underline-offset-2">{t('web.settings.olderWorkspaces.open')}</ShellLink>
}
