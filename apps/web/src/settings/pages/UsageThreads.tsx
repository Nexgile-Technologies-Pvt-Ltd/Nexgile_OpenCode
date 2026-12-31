/** MCH-1: how long the machine of each thread ran in a period, and what that cost (`usage.threads`), on the page of the usage. Shown while the organisation has them. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Cpu } from 'lucide-react'
import type { UsageThreads } from '@nexgile/platform-client'
import { SIZE_NAME_KEYS } from '../../cloud/agents/workspace-settings'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { formatShortDateTime } from '../format'
import { formatDay, formatDuration, formatMicroUsd } from '../usage-format'

export function UsageThreadsCard({ period }: { period: 'current' | 'previous' }) {
  const org = useCurrentOrg()
  return useSetFlag('cloud.thread_machines', org.orgId) ? <Loaded orgId={org.orgId} period={period} /> : null
}

function Loaded({ orgId, period }: { orgId: string; period: 'current' | 'previous' }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reload } = useLoaded(`usage-threads:${orgId}:${period}`, () => platform.call('usage.threads', { params: { orgId }, query: { period } }))
  return (
    <SettingsCard icon={Cpu} id={`${id}-threads`} title={t('web.settings.usage.threads.title')}>
      <p className="text-label-sm text-secondary">{t('web.settings.usage.threads.hint')}</p>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="usage-threads" />}
      {state.status === 'ready' && <ThreadsTable usage={state.data} />}
    </SettingsCard>
  )
}

const HEAD = 'px-3 py-2 font-medium'

export function ThreadsTable({ usage }: { usage: UsageThreads }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  if (usage.items.length === 0) return <p className="text-label-sm text-secondary" data-usage-threads-empty="">{t('web.settings.usage.threads.empty')}</p>
  const cost = (micro: number | null) => (micro === null ? t('web.settings.usage.threads.noPrice') : formatMicroUsd(micro, locale))
  return (
    <>
      <div className="relative max-h-[28rem] overflow-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
        <table className="w-full border-collapse text-left text-label-sm" data-usage-threads={usage.total.threads}>
          <caption id={`${id}-caption`} className="sr-only">{t('web.settings.usage.threads.caption', { from: formatDay(usage.period.start, locale), to: formatDay(usage.period.end, locale) })}</caption>
          <thead className="sticky top-0 bg-sunken text-secondary">
            <tr>
              <th scope="col" className={HEAD}>{t('web.settings.usage.threads.thread')}</th>
              <th scope="col" className={HEAD}>{t('web.settings.usage.threads.startedBy')}</th>
              <th scope="col" className={HEAD}>{t('web.settings.usage.threads.created')}</th>
              <th scope="col" className={HEAD}>{t('web.settings.usage.threads.size')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.threads.time')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.settings.usage.threads.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {usage.items.map((m) => (
              <tr key={m.machineId} className="border-t border-border" data-usage-thread={m.machineId}>
                <th scope="row" className="min-w-32 max-w-64 px-3 py-2 font-normal wrap-anywhere">
                  <span {...nameProps(m.workspaceName)} />
                  {m.isGone && <span className="ml-2 whitespace-nowrap text-tertiary">{t('web.settings.usage.threads.gone')}</span>}
                </th>
                <td className="max-w-48 px-3 py-2 wrap-anywhere">{m.startedBy?.displayName ? <span {...nameProps(m.startedBy.displayName)} /> : t('web.settings.usage.threads.somebody')}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatShortDateTime(m.createdAt, locale)}</td>
                <td className="px-3 py-2">{t(SIZE_NAME_KEYS[m.resourceClass])}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatDuration(m.seconds, locale)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{cost(m.costMicroUsd)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-sunken font-medium">
            <tr className="border-t border-border" data-usage-threads-total="">
              <th scope="row" colSpan={4} className={HEAD}>{t('web.settings.usage.threads.total', { number: formatNumber(usage.total.threads, { locale }) })}</th>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatDuration(usage.total.seconds, locale)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{cost(usage.total.costMicroUsd)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {usage.more > 0 && <p className="text-label-sm text-secondary" data-usage-threads-more="">{t('web.settings.usage.threads.more', { count: usage.more, number: formatNumber(usage.more, { locale }) })}</p>}
    </>
  )
}
