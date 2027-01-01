/** The systems that are no database and can be asked like one (ACR-8, docs/cloud/data-apps.md): a press on one begins the form for it. */
import { useTranslation } from 'react-i18next'
import { Blocks } from 'lucide-react'
import { DATA_APPS, DATA_SYSTEM_TITLES, type DataApp } from '@nexgile/platform-client'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { FOCUS } from '../looks'

export function AppsCard({ onConnect }: { onConnect(system: DataApp): void }) {
  const { t } = useTranslation()
  return (
    <SettingsCard id="data-apps" title={t('web.data.apps.title')} subtitle={t('web.data.apps.about')} icon={Blocks}>
      <ul className="flex min-w-0 flex-wrap gap-2">
        {DATA_APPS.map((system) => (
          <li key={system}>
            <button
              type="button" aria-haspopup="dialog" aria-label={t('web.data.apps.connect', { system: DATA_SYSTEM_TITLES[system] })} onClick={() => onConnect(system)} data-connect-app={system}
              className={`min-h-8 rounded-full bg-accent-tint px-3.5 text-label text-accent hover:bg-fill-hover pointer-coarse:min-h-11 ${FOCUS}`}
            >
              {DATA_SYSTEM_TITLES[system]}
            </button>
          </li>
        ))}
      </ul>
    </SettingsCard>
  )
}
