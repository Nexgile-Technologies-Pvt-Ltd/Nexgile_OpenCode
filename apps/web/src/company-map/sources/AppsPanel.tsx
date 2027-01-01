/** The systems that are no database (ACR-8), beside the list of the sources: a press on one opens the form for it, where the databases are connected too. */
import { useTranslation } from 'react-i18next'
import { DATA_APPS, DATA_SYSTEM_TITLES } from '@nexgile/platform-client'
import { connectDataPath } from '../../cloud/data/paths'
import { FOCUS } from '../../cloud/looks'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'

export function AppsPanel() {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  if (!useFlag('cloud.data_agent', orgId)) return null
  return (
    <section aria-labelledby="sources-apps" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4" data-sources-apps="">
      <h3 id="sources-apps" className="text-label-lg font-semibold">{t('web.data.apps.title')}</h3>
      <ul className="flex min-w-0 flex-wrap gap-2">
        {DATA_APPS.map((system) => (
          <li key={system}>
            <ShellLink
              href={connectDataPath(slug, system)} aria-label={t('web.data.apps.connect', { system: DATA_SYSTEM_TITLES[system] })} data-connect-app={system}
              className={`inline-flex min-h-8 items-center !rounded-full bg-accent-tint px-3.5 text-label text-accent no-underline hover:bg-fill-hover pointer-coarse:min-h-11 ${FOCUS}`}
            >
              {DATA_SYSTEM_TITLES[system]}
            </ShellLink>
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-secondary">{t('web.data.apps.about')}</p>
    </section>
  )
}
