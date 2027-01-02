/** MCH-10: the pools of own machines, each with how many machines it has and what it is used for (`PoolDialog.tsx` makes and changes one). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers } from 'lucide-react'
import type { MachinePool } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty, ListSearch } from '../components/SettingsList'
import { SEARCH_FROM } from './machines-model'
import { matchesPool, sameWhenFull, usedForText, WHEN_FULL_KEYS } from './pools-model'

const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'

export function PoolsCard({ pools, onNew, onOpen }: { pools: readonly MachinePool[]; onNew(): void; onOpen(pool: MachinePool): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const same = sameWhenFull(pools)
  const [text, setText] = useState('')
  const hasSearch = pools.length >= SEARCH_FROM
  const shown = hasSearch ? pools.filter((pool) => matchesPool(pool, text)) : pools
  return (
    <SettingsCard
      id="settings-machine-pools"
      icon={Layers}
      title={t('web.settings.machines.pools.title')}
      toolbar={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {hasSearch && <ListSearch label={t('web.settings.machines.pools.search')} value={text} onChange={setText} />}
          <SecondaryButton className={SMALL} aria-haspopup="dialog" onClick={onNew} data-pool-new="">{t('web.settings.machines.pools.new')}</SecondaryButton>
        </div>
      }
    >
      {pools.length === 0 ? <ListEmpty icon={Layers} title={t('web.settings.machines.pools.empty')}>{t('web.settings.machines.pools.emptyHelp')}</ListEmpty> : (
        <div className="max-h-96 min-w-0 overflow-y-auto">
          <table className="w-full table-fixed text-left text-label-sm @max-[19rem]:block [&_:is(thead,tbody)]:@max-[19rem]:block [&_tr]:@max-[19rem]:flex [&_tr]:@max-[19rem]:flex-wrap" data-machine-pools={pools.length}>
            <caption className="sr-only">{t('web.settings.machines.pools.title')}</caption>
            <thead className="sticky top-0 z-10 bg-raised text-caption text-secondary">
              <tr>
                <th scope="col" className="w-2/5 py-2 pe-3 font-medium @max-[19rem]:w-full @max-[19rem]:pb-0">{t('web.settings.machines.pools.columnPool')}</th>
                <th scope="col" className="w-20 py-2 pe-3 font-medium @max-[19rem]:w-full @max-[19rem]:pb-0">{t('web.settings.machines.list')}</th>
                <th scope="col" className="py-2 font-medium @max-[19rem]:w-full">{t('web.settings.machines.pools.columnFor')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {shown.map((pool) => (
                <tr key={pool.id} data-machine-pool={pool.id}>
                  <th scope="row" className="py-2.5 pe-3 align-top font-normal @max-[19rem]:w-full @max-[19rem]:pb-0">
                    <button type="button" aria-haspopup="dialog" className="max-w-full rounded-sm text-left font-semibold wrap-anywhere hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onOpen(pool)} data-pool-open={pool.id} {...nameProps(pool.name)} />
                  </th>
                  <td className="py-2.5 pe-3 align-top tabular-nums @max-[19rem]:w-full @max-[19rem]:pb-0">{pool.machines === 0 ? <span className="text-destructive">{t('web.settings.machines.pools.noMachine')}</span> : pool.machines}</td>
                  <td className="py-2.5 align-top wrap-anywhere @max-[19rem]:w-full">
                    {usedForText(pool, t, locale)}
                    {pool.waiting > 0 && <span className="block text-caption text-info" data-pool-waiting={pool.waiting}>{t('web.settings.machines.pools.waiting', { count: pool.waiting })}</span>}
                    {!same && <span className="block text-caption text-secondary">{t('web.settings.machines.pools.full.one', { what: t(WHEN_FULL_KEYS[pool.whenFull]) })}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p role="status" className="py-3 text-label-sm text-secondary">{t('web.settings.table.noMatch')}</p>}
        </div>
      )}
      {same && <p className="text-label-sm" data-pools-full={same.whenFull}>{t(same.noCloud ? 'web.settings.machines.pools.full.allNoCloud' : 'web.settings.machines.pools.full.all', { what: t(WHEN_FULL_KEYS[same.whenFull]) })}</p>}
    </SettingsCard>
  )
}
