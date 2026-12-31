/**
 * **Look into alerts** on the page Automations (AUT-6, docs/cloud/alerts-and-incidents.md): the ready agent for alarms, how many there are, and the way to set one
 * up. It is set up and shown on a page of its own. **Pause all automations** above holds for it too.
 */
import { Siren } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { IncidentAgents } from '@nexgile/platform-client'
import { incidentsPath, setUpPath } from '../../cloud/incident-paths'
import { formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useLoaded } from '../../settings/components/use-loaded'
import { ShellLink } from '../../shell/ShellLink'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

export function LookIntoAlertsView({ agents, orgSlug }: { agents: IncidentAgents; orgSlug: string }) {
  const { t } = useTranslation()
  const [all, on] = [agents.items.length, agents.items.filter(({ isOn }) => isOn).length]
  const isFirst = all === 0 && agents.mayManage
  return (
    <SettingsCard
      id="settings-look-into-alerts" icon={Siren} title={t('specs.automations.org.alerts.title')}
      action={
        <ShellLink href={isFirst ? setUpPath(orgSlug) : incidentsPath(orgSlug)} className={`${isFirst ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} min-h-9 max-sm:min-h-11 max-sm:w-full`} data-look-into-alerts={isFirst ? 'set-up' : 'open'}>
          {t(isFirst ? 'specs.automations.org.alerts.setUp' : 'specs.automations.org.alerts.open')}
        </ShellLink>
      }
    >
      <p className="text-label-sm leading-relaxed text-secondary">{t('specs.automations.org.alerts.intro')}</p>
      <p className="text-label-sm" data-incident-agents={all}>
        {all === 0 ? t(agents.mayManage ? 'specs.automations.org.alerts.none' : 'specs.automations.org.alerts.adminsOnly') : t('specs.automations.org.alerts.agents', { count: all, n: formatNumber(all), on: formatNumber(on) })}
      </p>
    </SettingsCard>
  )
}

export function LookIntoAlerts({ orgId, orgSlug, client }: { orgId: string; orgSlug: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { state, reload } = useLoaded(orgId, () => client.call('incidents.agents.list', { params: { orgId } }))
  if (state.status === 'loading') return <SkeletonRows rows={1} label={t('specs.automations.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />
  return <LookIntoAlertsView agents={state.data} orgSlug={orgSlug} />
}
