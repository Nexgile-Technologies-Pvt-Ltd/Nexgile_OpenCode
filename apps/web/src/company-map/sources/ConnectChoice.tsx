/** "Connect a source" (CMP-3): the two ways on which a system gets into the list. Each is set where it has always been. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_SYSTEM_TITLES, DATA_SYSTEMS } from '@nexgile/platform-client'
import { connectDataPath } from '../../cloud/data/paths'
import { formatList } from '../../format'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { studioRuntimesPath } from '../../studio/paths'

export function ConnectChoice({ onClose }: { onClose(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const hasCowork = useFlag('cloud.data_agent', orgId)
  const hasStudio = useSetFlag('studio.enabled', orgId)
  return (
    <SettingsDialog name="connect-source" wide title={t('companyMap.sources.connect')} onClose={onClose} description={<p>{t('companyMap.sources.connectBy.about')}</p>} actions={<SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>}>
      <div className="flex min-w-0 flex-col gap-3">
        <Choice name="cowork" title={t('companyMap.sources.connectBy.cowork')} text={t('companyMap.sources.connectBy.coworkText', { systems: formatList(DATA_SYSTEMS.map((system) => DATA_SYSTEM_TITLES[system])) })}>
          {hasCowork
            ? <ShellLink href={connectDataPath(slug)} className={`${PRIMARY_BUTTON_CLASS} self-start`} data-connect-by="cowork">{t('companyMap.sources.connectBy.coworkGo')}</ShellLink>
            : <p className="text-label-sm text-secondary" data-connect-off="cowork">{t('companyMap.sources.connectBy.coworkOff')}</p>}
        </Choice>
        <Choice name="runtime" title={t('companyMap.sources.connectBy.runtime')} text={t('companyMap.sources.connectBy.runtimeText')}>
          {hasStudio
            ? <ShellLink href={studioRuntimesPath(slug)} className={`${SECONDARY_BUTTON_CLASS} self-start`} data-connect-by="runtime">{t('companyMap.sources.connectBy.runtimeGo')}</ShellLink>
            : <p className="text-label-sm text-secondary" data-connect-off="runtime">{t('companyMap.sources.connectBy.runtimeOff')}</p>}
        </Choice>
      </div>
    </SettingsDialog>
  )
}

function Choice({ name, title, text, children }: { name: string; title: string; text: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-connect-choice={name}>
      <h3 className="text-label font-semibold">{title}</h3>
      <p className="text-label-sm text-secondary">{text}</p>
      {children}
    </section>
  )
}
