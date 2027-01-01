/** MCH-12: who used a system of the company's network, from which workspace or for which database that chats ask (WIS-4), when and how much. What was asked or answered is kept nowhere. */
import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { NETWORK_LIMITS, type NetworkSystem, type NetworkSystemUse } from '@nexgile/platform-client'
import { dateTimeFormat, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTable, type SettingsColumn } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { formatBytes } from '../usage-format'
import { isWeb } from './private-network-model'

const keyOf = (use: NetworkSystemUse) => `${use.hour} ${(use.workspace ?? use.database)?.id ?? ''} ${use.person?.id ?? ''}`

const whereOf = ({ workspace, database }: NetworkSystemUse, t: TFunction): string => (database ? t('web.settings.systems.uses.database', { name: database.name }) : (workspace?.name ?? ''))

/** "31 Dec 2026, 14:05 – 14:52". */
export function whenOf({ firstAt, lastAt }: Pick<NetworkSystemUse, 'firstAt' | 'lastAt'>, locale: string, timeZone?: string): string {
  return dateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).formatRange(new Date(firstAt), new Date(lastAt))
}

export function SystemUsesDialog({ orgId, system, onClose }: { orgId: string; system: NetworkSystem; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [snapshot, list] = usePagedList<NetworkSystemUse>(
    `system-uses:${orgId}:${system.id}`,
    (cursor) => platform.call('network.systems.uses', { params: { orgId, systemId: system.id }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }),
    { keyOf },
  )
  const columns = useMemo<SettingsColumn<NetworkSystemUse>[]>(() => {
    const count = (n: number) => <span className="tabular-nums">{formatNumber(n, { locale })}</span>
    const who = (use: NetworkSystemUse) => (use.person ? <bdi className="wrap-anywhere">{use.person.name}</bdi> : t(use.database ? 'web.settings.systems.uses.chats' : 'web.settings.systems.uses.nobody'))
    const where = (use: NetworkSystemUse) => <bdi className="wrap-anywhere" data-use-of={use.database ? 'database' : 'workspace'}>{whereOf(use, t)}</bdi>
    return [
      { key: 'when', header: t('web.settings.systems.uses.when'), className: 'align-top', cell: (use) => <span className="tabular-nums">{whenOf(use, locale)}</span> },
      {
        key: 'who',
        header: t('web.settings.systems.uses.who'),
        className: 'align-top',
        cell: (use) => <span className="flex flex-col">{who(use)}<span className="text-secondary md:hidden">{where(use)}</span></span>,
      },
      { key: 'workspace', header: t('web.settings.systems.uses.workspace'), className: 'align-top', wideOnly: true, cell: where },
      { key: 'connections', header: t('web.settings.systems.uses.connections'), className: 'align-top', wideOnly: true, cell: (use) => count(use.connections) },
      ...(isWeb(system) ? [{ key: 'calls', header: t('web.settings.systems.uses.calls'), className: 'align-top', wideOnly: true, cell: (use: NetworkSystemUse) => count(use.requests) }] : []),
      { key: 'bytes', header: t('web.settings.systems.uses.data'), className: 'align-top', cell: (use) => <span className="tabular-nums">{formatBytes(use.bytesUp + use.bytesDown, locale)}</span> },
      { key: 'refused', header: t('web.settings.systems.uses.refused'), className: 'align-top', wideOnly: true, cell: (use) => count(use.refused) },
    ]
  }, [t, locale, system])
  return (
    <SettingsDialog
      name="system-uses"
      wide="xl"
      scrollBody
      title={t('web.settings.systems.uses.title', { name: system.name })}
      description={<p>{t('web.settings.systems.uses.description', { days: NETWORK_LIMITS.usesKeptDays })}</p>}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
      onClose={onClose}
    >
      <SettingsTable
        name="system-uses"
        caption={t('web.settings.systems.uses.title', { name: system.name })}
        columns={columns}
        snapshot={snapshot}
        rowKey={keyOf}
        rowLabel={(use) => `${whenOf(use, locale)}, ${use.person?.name ?? t(use.database ? 'web.settings.systems.uses.chats' : 'web.settings.systems.uses.nobody')}, ${whereOf(use, t)}`}
        emptyText={t('web.settings.systems.uses.none')}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
      />
    </SettingsDialog>
  )
}
