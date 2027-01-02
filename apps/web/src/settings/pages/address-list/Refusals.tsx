/** Whom the list refused, or would have refused while it only watches (CTL-4): who, with what, from where, how often and when last. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AddressList, AddressRefusal, CallerGroup } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { platform } from '../../../shell/platform'
import { ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { usePagedList, useSaidBeside } from '../../components/use-paged-list'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import { useSettled } from '../../components/use-settled'
import { formatShortDateTime } from '../../format'
import { callerWords, deviceWords, entryFor, rangeFor, whenWords } from './model'
import { useDrawnEachMinute } from '../../../shell/use-now'

const SEARCH_MS = 300
/** Somebody who turns the list on looks here for the first refusals. */
const REFRESH_MS = 30_000
const DAYS = [1, 7, 30] as const
type Days = (typeof DAYS)[number]

const TITLE_KEYS: Record<'watch' | 'on', Record<Days, string>> = {
  watch: { 1: 'web.settings.addresses.would.day', 7: 'web.settings.addresses.would.week', 30: 'web.settings.addresses.would.month' },
  on: { 1: 'web.settings.addresses.refused.day', 7: 'web.settings.addresses.refused.week', 30: 'web.settings.addresses.refused.month' },
}
const DAYS_KEYS: Record<Days, string> = { 1: 'web.settings.addresses.days.day', 7: 'web.settings.addresses.days.week', 30: 'web.settings.addresses.days.month' }

type Page = { items: AddressRefusal[]; nextCursor: string | null; total: number }

export function Refusals({ orgId, list, onAdd }: { orgId: string; list: AddressList; onAdd(range: string, groups: readonly CallerGroup[]): void }) {
  // a list that nobody ever used refused nobody
  return list.version === 0 ? null : <RefusalList orgId={orgId} list={list} onAdd={onAdd} />
}

function RefusalList({ orgId, list, onAdd }: { orgId: string; list: AddressList; onAdd(range: string, groups: readonly CallerGroup[]): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [days, setDays] = useState<Days>(1)
  const [text, setText] = useState('')
  const q = useSettled(text.trim(), SEARCH_MS)
  const [found, paged] = usePagedList<AddressRefusal, Page>(`address-refusals:${orgId}:${days}:${q}`, (cursor) =>
    platform.call('addressList.refusals', { params: { orgId }, query: { days, ...(q && { q: q.slice(0, 200) }), ...(cursor && { cursor }) } }), { quiet: true, keyOf: (one) => one.id })
  usePeriodicRefresh(() => void paged.refresh(), REFRESH_MS)
  const seen = useRef(list.version)
  useEffect(() => {
    if (seen.current === list.version) return
    seen.current = list.version
    void paged.refresh()
  }, [list.version, paged])
  const total = useSaidBeside(found)?.total ?? null
  const mode = list.mode === 'on' ? 'on' : 'watch'
  const act = useRef(onAdd)
  act.current = onAdd

  const columns = useMemo<SettingsColumn<AddressRefusal>[]>(() => [
    {
      key: 'who',
      header: t('web.settings.addresses.who'),
      className: 'align-top',
      cell: (one) => {
        const device = deviceWords(one.userAgent, t)
        // while the list only watches nobody is refused; a row that says something else than the heading says so itself
        const other = one.refused !== (mode === 'on')
        return (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="wrap-anywhere"><bdi className="font-medium">{callerWords(one, t)}</bdi>{device && <span title={one.userAgent ?? undefined}>{`, ${device}`}</span>}</span>
            {one.address === null
              ? <span className="text-secondary">{t('web.settings.addresses.noAddress')}</span>
              : <span dir="ltr" className="font-mono text-secondary wrap-anywhere rtl:text-end">{one.address}</span>}
            {other && <span className="text-secondary" data-refused={one.refused}>{t(one.refused ? 'web.settings.addresses.wasRefused' : 'web.settings.addresses.wasLetIn')}</span>}
          </span>
        )
      },
    },
    {
      key: 'when',
      header: t('web.settings.addresses.when'),
      className: 'align-top text-end',
      cell: (one) => (
        <span className="flex flex-col gap-0.5">
          <time dateTime={one.lastAt} title={formatShortDateTime(one.lastAt, locale) ?? undefined}>{whenWords(one.lastAt, serverNow(), locale)}</time>
          {one.times > 1 && <span className="text-secondary" title={t('web.settings.addresses.firstAt', { at: formatShortDateTime(one.firstAt, locale) ?? '' })}>{t('web.settings.addresses.times', { count: one.times, number: formatNumber(one.times) })}</span>}
        </span>
      ),
    },
    {
      key: 'do',
      header: <span className="sr-only">{t('web.settings.addresses.actions')}</span>,
      className: 'align-top text-end',
      cell: (one) => {
        const { address } = one
        if (address === null) return null
        if (entryFor(list.entries, one.group, address)) return <span className="text-secondary" data-refusal-listed={address}>{t('web.settings.addresses.isListed')}</span>
        return <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" aria-label={t('web.settings.addresses.addOf', { address })} onClick={() => act.current(rangeFor(address), [one.group])} data-refusal-add={address}>{t('web.settings.addresses.addToList')}</SecondaryButton>
      },
    },
  ], [list.entries, locale, mode, t])

  // off, and nobody was ever refused: nothing to say
  if (list.mode === 'off' && days === 1 && q === '' && (total ?? 0) === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-address-refusals={total ?? undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label font-semibold">{t(TITLE_KEYS[mode][days], { number: total === null ? '…' : formatNumber(total) })}</h3>
        <label className="flex items-center gap-2 text-label-sm">
          <span className="sr-only">{t('web.settings.addresses.days.label')}</span>
          <select value={days} onChange={(event) => setDays(Number(event.target.value) as Days)} className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm max-sm:h-11 pointer-coarse:h-11" data-refusal-days="">
            {DAYS.map((one) => <option key={one} value={one}>{t(DAYS_KEYS[one])}</option>)}
          </select>
        </label>
      </div>
      {((total ?? 0) > 5 || text !== '') && <ListSearch label={t('web.settings.addresses.searchRefusals')} value={text} onChange={setText} />}
      <SettingsTable
        name="address-refusals"
        caption={t(mode === 'on' ? 'web.settings.addresses.refused.caption' : 'web.settings.addresses.would.caption')}
        columns={columns}
        snapshot={found}
        rowKey={(one: AddressRefusal) => one.id}
        rowLabel={(one) => [callerWords(one, t), one.address].filter(Boolean).join(', ')}
        emptyText={q ? t('web.settings.table.noMatch') : t(mode === 'on' ? 'web.settings.addresses.refused.none' : 'web.settings.addresses.would.none')}
        onLoadMore={() => void paged.loadMore()}
        onRetry={() => void (found.status === 'error' ? paged.load() : paged.loadMore())}
      />
    </section>
  )
}
