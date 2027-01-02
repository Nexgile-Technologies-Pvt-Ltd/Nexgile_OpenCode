/** The sign-ins of an organisation (MCH-13): for what each one is, and when it was used last. A row opens its steps. */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks, Pencil, Trash2 } from 'lucide-react'
import type { CloudSignIn, CloudSignInList } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsCard } from '../../components/SettingsCard'
import { ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { useSettled } from '../../components/use-settled'
import { formatDate } from '../../format'
import { CLOUD_KEYS, lackOf, matching, placesOf } from './model'

const ICON_BUTTON = 'inline-grid size-9 place-items-center rounded-md text-secondary outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11'
const SEARCH_MS = 150
/** From so many on there is a search. */
const SEARCH_FROM = 8
const ROWS_SHOWN = 50
/** So many repositories and sets of rules stand in a row; the rest is counted. */
const PLACES_SHOWN = 2

export interface SignInsCardProps {
  list: CloudSignInList
  /** Whose steps the page shows. */
  shownId: string | null
  isFull: boolean
  mayChange: boolean
  onShow(id: string): void
  onAdd(): void
  onChange(id: string): void
  onDelete(id: string): void
}

export function SignInsCard({ list, shownId, isFull, mayChange, onShow, onAdd, onChange, onDelete }: SignInsCardProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [shown, setShown] = useMoreLines(ROWS_SHOWN)
  const search = useSettled(text, SEARCH_MS)
  const found = useMemo(() => matching(list.items, search, t), [list.items, search, t])
  const items = useMemo(() => found.slice(0, shown), [found, shown])
  const count = list.items.length
  const act = useRef({ onShow, onChange, onDelete })
  act.current = { onShow, onChange, onDelete }

  const columns = useMemo<SettingsColumn<CloudSignIn>[]>(() => [
    {
      key: 'name',
      header: t('web.settings.cloudSignIn.column.name'),
      className: 'align-top',
      cell: (one) => (
        <span className="flex min-w-0 flex-col gap-0.5" data-sign-in={one.name}>
          <span dir="ltr" className="font-mono font-medium wrap-anywhere">{one.name}</span>
          <span className="text-secondary">{t(CLOUD_KEYS[one.settings.cloud])}</span>
          <span className="text-secondary @lg:hidden"><Used one={one} /></span>
        </span>
      ),
    },
    { key: 'for', header: t('web.settings.cloudSignIn.column.for'), className: 'align-top', cell: (one) => <For one={one} /> },
    { key: 'used', header: t('web.settings.cloudSignIn.column.used'), wideOnly: 'small-table', className: 'align-top', cell: (one) => <Used one={one} /> },
    {
      key: 'do',
      header: <span className="sr-only">{t('web.settings.cloudSignIn.column.actions')}</span>,
      className: 'py-1 text-end align-top sm:whitespace-nowrap',
      cell: ({ id, name }) => (
        <>
          <button type="button" className={`${ICON_BUTTON} aria-pressed:bg-accent-tint aria-pressed:text-accent`} aria-pressed={id === shownId} aria-label={t('web.settings.cloudSignIn.showOf', { name })} title={t('web.settings.cloudSignIn.show')} onClick={() => act.current.onShow(id)} data-sign-in-show={name}>
            <ListChecks aria-hidden="true" className="size-4" />
          </button>
          {mayChange && (
            <>
              <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.cloudSignIn.changeOf', { name })} title={t('web.settings.cloudSignIn.change')} onClick={() => act.current.onChange(id)} data-sign-in-change={name}>
                <Pencil aria-hidden="true" className="size-4" />
              </button>
              <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.cloudSignIn.deleteOf', { name })} title={t('web.settings.cloudSignIn.delete')} onClick={() => act.current.onDelete(id)} data-sign-in-delete={name}>
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </>
          )}
        </>
      ),
    },
  ], [t, shownId, mayChange])

  return (
    <SettingsCard
      id="settings-cloud-sign-ins" icon={ListChecks} title={t('web.settings.cloudSignIn.listTitle')} subtitle={t('web.settings.cloudSignIn.listHint')}
      toolbar={mayChange ? <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isFull} onClick={onAdd} data-sign-in-add="">{t('web.settings.cloudSignIn.add')}</SecondaryButton> : undefined}
    >
      {count >= SEARCH_FROM && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ListSearch label={t('web.settings.cloudSignIn.search')} value={text} onChange={(next) => { setText(next); setShown(ROWS_SHOWN) }} />
          <span role="status" className="text-label-sm text-secondary" data-sign-ins-found={found.length}>
            {search.trim() ? t('web.settings.cloudSignIn.found', { count, number: formatNumber(found.length), all: formatNumber(count) }) : t('web.settings.cloudSignIn.count', { count, number: formatNumber(count) })}
          </span>
        </div>
      )}
      <SettingsTable
        name="cloud-sign-ins"
        className="@container"
        caption={t('web.settings.cloudSignIn.listTitle')}
        columns={columns}
        snapshot={{ items, status: 'ready', error: null, hasMore: found.length > items.length, loadingMore: false }}
        rowKey={(one: CloudSignIn) => one.id}
        rowLabel={(one) => one.name}
        emptyText={t('web.settings.table.noMatch')}
        onLoadMore={() => setShown((n) => n + ROWS_SHOWN)}
        onRetry={() => {}}
      />
      {isFull && <p className="text-label-sm text-secondary">{t('web.settings.cloudSignIn.problem.tooMany', { max: formatNumber(list.limit) })}</p>}
    </SettingsCard>
  )
}

function For({ one }: { one: CloudSignIn }) {
  const { t } = useTranslation()
  const places = placesOf(one)
  const lack = lackOf(one)
  const more = places.length - PLACES_SHOWN
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-sign-in-for={places.length}>
      {places.slice(0, PLACES_SHOWN).map((place) => <span key={place.id} className="wrap-anywhere">{place.kind === 'repository' ? <bdi>{place.name}</bdi> : t('web.settings.cloudSignIn.underRules', { name: place.name })}</span>)}
      {more > 0 && <span className="text-secondary">{t('web.settings.cloudSignIn.morePlaces', { count: more, number: formatNumber(more) })}</span>}
      {one.outside && <span className="text-secondary">{t('web.settings.cloudSignIn.alsoOutside')}</span>}
      {lack && <span className="text-destructive" data-sign-in-lack={lack}>{t(lack === 'nowhere' ? 'web.settings.cloudSignIn.lack.nowhere' : 'web.settings.cloudSignIn.lack.names')}</span>}
    </span>
  )
}

function Used({ one }: { one: CloudSignIn }) {
  const { t, i18n } = useTranslation()
  if (!one.lastUsedAt) return <span className="text-secondary" data-sign-in-used="never">{t('web.settings.cloudSignIn.used.never')}</span>
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-sign-in-used="">
      <span>{formatDate(one.lastUsedAt, i18n.language || 'en')}</span>
      <span className="text-secondary">{t('web.settings.cloudSignIn.used.threads', { count: one.threads, number: formatNumber(one.threads) })}</span>
    </span>
  )
}
