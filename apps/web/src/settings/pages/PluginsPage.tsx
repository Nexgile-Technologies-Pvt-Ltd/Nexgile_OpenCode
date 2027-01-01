/**
 * `/o/<slug>/settings/plugins` (CTL-14, docs/cloud/plugin-rules.md): which plugins may be used, the list with their versions and what each may do, and the
 * marketplaces. For whoever may set rules (`rules.manage`). What others do meanwhile shows within half a minute.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { Notice } from '../../pages/page-parts'
import { PLUGIN_RULES_FLAG } from '../../rule-sets/model'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { MarketplacesCard } from './plugins/MarketplacesCard'
import { PluginsCard } from './plugins/PluginsCard'
import { usePluginRules } from './plugins/use-plugins'

export default function PluginsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const isOn = useSetFlag(PLUGIN_RULES_FLAG, org.orgId)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.plugins.title')}>{t('web.settings.plugins.description')}</SettingsPageHeading>
      {isOn ? <Loaded key={org.orgId} orgId={org.orgId} orgSlug={org.slug} /> : <Notice tone="info">{t('web.settings.plugins.switchedOff')}</Notice>}
    </SettingsColumn>
  )
}

function Loaded({ orgId, orgSlug }: { orgId: string; orgSlug: string }) {
  const here = usePluginRules(orgId)
  const [market, setMarket] = useState<{ id: string; name: string } | null>(null)
  const [adding, setAdding] = useState<'marketplace' | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const { state, rules, reload } = here
  // one that somebody removed meanwhile is no filter any more
  const shown = market && rules?.marketplaces.some(({ id }) => id === market.id) ? market : null
  return (
    <>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="plugins" />}
      {rules && (
        <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div ref={list} tabIndex={-1} className="min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <PluginsCard orgId={orgId} orgSlug={orgSlug} rules={rules} here={here} market={shown} onAllMarkets={() => setMarket(null)} adding={adding} onAddingEnds={() => setAdding(null)} />
          </div>
          <MarketplacesCard
            orgId={orgId} marketplaces={rules.marketplaces} here={here} onAdd={() => setAdding('marketplace')}
            onShow={({ id, name }) => {
              setMarket({ id, name })
              list.current?.scrollIntoView({ block: 'nearest' })
              list.current?.focus({ preventScroll: true })
            }}
          />
        </div>
      )}
    </>
  )
}
