/** MCH-5: what Docker and system packages used in each workspace in a period (`usage.containers`), on the page of the usage. Shown while the organisation has them. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Container } from 'lucide-react'
import type { UsageContainers } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { formatBytes, formatDay, formatDuration } from '../usage-format'

export function UsageContainersCard({ period }: { period: 'current' | 'previous' }) {
  const org = useCurrentOrg()
  return useSetFlag('cloud.containers', org.orgId) ? <Loaded orgId={org.orgId} period={period} /> : null
}

function Loaded({ orgId, period }: { orgId: string; period: 'current' | 'previous' }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reload } = useLoaded(`usage-containers:${orgId}:${period}`, () => platform.call('usage.containers', { params: { orgId }, query: { period } }))
  return (
    <SettingsCard icon={Container} id={`${id}-containers`} title={t('web.settings.usage.containers.title')}>
      <p className="text-label-sm text-secondary">{t('web.settings.usage.containers.hint')}</p>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="usage-containers" />}
      {state.status === 'ready' && <ContainersTable usage={state.data} />}
    </SettingsCard>
  )
}

const HEAD = 'px-3 py-2 font-medium'
const NUMBER = 'whitespace-nowrap px-3 py-2 text-right tabular-nums'

export function ContainersTable({ usage }: { usage: UsageContainers }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  if (usage.items.length === 0) return <p className="text-label-sm text-secondary" data-usage-containers-empty="">{t('web.settings.usage.containers.empty')}</p>
  const bytes = (value: number) => (value === 0 ? '–' : formatBytes(value, locale))
  return (
    <>
      <div className="relative max-h-[28rem] overflow-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
        <table className="w-full border-collapse text-left text-label-sm" data-usage-containers={usage.total.workspaces}>
          <caption id={`${id}-caption`} className="sr-only">{t('web.settings.usage.containers.caption', { from: formatDay(usage.period.start, locale), to: formatDay(usage.period.end, locale) })}</caption>
          <thead className="sticky top-0 bg-sunken text-secondary">
            <tr>
              <th scope="col" className={HEAD}>{t('web.settings.usage.containers.workspace')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.containers.time')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.containers.memory')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.containers.disk')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.containers.packages')}</th>
            </tr>
          </thead>
          <tbody>
            {usage.items.map((one) => (
              <tr key={one.workspaceId} className="border-t border-border" data-usage-container={one.workspaceId}>
                <th scope="row" className="min-w-32 max-w-64 px-3 py-2 font-normal wrap-anywhere">
                  <span {...nameProps(one.workspaceName)} />
                  {one.isGone && <span className="ml-2 whitespace-nowrap text-tertiary">{t('web.settings.usage.containers.gone')}</span>}
                </th>
                <td className={NUMBER}>{formatDuration(one.seconds, locale)}</td>
                <td className={NUMBER}>{bytes(one.memoryBytes)}</td>
                <td className={NUMBER}>{bytes(one.diskBytes)}</td>
                <td className={NUMBER}>{one.packages === 0 ? '–' : t('web.settings.usage.containers.packagesOf', { number: formatNumber(one.packages, { locale }), size: formatBytes(one.packagesBytes, locale) })}</td>
              </tr>
            ))}
          </tbody>
          {usage.total.workspaces > 1 && (
            <tfoot className="sticky bottom-0 bg-sunken font-medium">
              <tr className="border-t border-border" data-usage-containers-total="">
                <th scope="row" className={HEAD}>{t('web.settings.usage.containers.total', { number: formatNumber(usage.total.workspaces, { locale }) })}</th>
                <td className={NUMBER}>{formatDuration(usage.total.seconds, locale)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {usage.more > 0 && <p className="text-label-sm text-secondary" data-usage-containers-more="">{t('web.settings.usage.containers.more', { count: usage.more, number: formatNumber(usage.more, { locale }) })}</p>}
    </>
  )
}
