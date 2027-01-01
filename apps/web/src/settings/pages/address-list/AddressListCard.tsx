/**
 * **Only from these addresses** on Settings, Sign-in and data (CTL-4, docs/cloud/allowed-addresses.md): off, only watching, or on; the ranges with
 * their names and for whom they are; where whoever reads this is, so that they do not lock themselves out; who may come from anywhere; and
 * whom the list refused, or would have.
 *
 * Each step is saved at once, as a whole list with the version that it changes. What somebody else saved meanwhile is shown first, and nothing
 * goes over it.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, MapPin, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { ADDRESS_LIST_LIMITS, ADDRESS_LIST_MODES, type AddressEntry, type AddressList, type AddressListMode, type CallerGroup } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList, formatNumber } from '../../../format'
import { guidePath } from '../../../guides/guides'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { shortName } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { useSettled } from '../../components/use-settled'
import { formatDate, formatShortDateTime } from '../../format'
import type { SettingsProblem } from '../../settings-errors'
import { EntryDialog, GroupBoxes } from './EntryDialog'
import { type Change, groupName, groupNames, groupsWithout, isInside, matching, rangeFor, shownRange, withAnywhere, without, withMode, youIn } from './model'
import { isChangedMeanwhile, listProblem } from './problems'
import { Refusals } from './Refusals'

const LINK = 'font-medium text-accent underline underline-offset-4'
const ICON_BUTTON = 'inline-grid size-9 place-items-center rounded-md text-secondary outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11'
/** So many rows at first and with each "Load more": a thousand at once would make each letter of the search slow. */
export const ROWS_SHOWN = 50
const SEARCH_MS = 150
/** Every IPv4 range and the usual networks of IPv6; a longer one breaks its line */
const RANGE_IN_ONE_LINE = 24
/** From so many on there is a search. */
const SEARCH_FROM = 8

type Open =
  | { kind: 'add'; start?: { range: string; for: readonly CallerGroup[] } }
  | { kind: 'change' | 'remove'; entry: AddressEntry }
  | { kind: 'mode'; mode: AddressListMode }

const MODE_KEYS: Record<AddressListMode, string> = { off: 'web.settings.addresses.mode.off', watch: 'web.settings.addresses.mode.watch', on: 'web.settings.addresses.mode.on' }

/** What of the list the page may do: read it again, and save one change of it. */
export interface ListActions {
  list: AddressList
  save(change: Change): Promise<void>
}

/** Saves a change on the list as this page has it; after a change of somebody else, the page has theirs, and the change can be sent again. */
export function useSaveList(orgId: string, list: AddressList, set: (list: AddressList) => void): (change: Change) => Promise<void> {
  const latest = useRef(list)
  latest.current = list
  return useCallback(async (change) => {
    try {
      set(await platform.call('addressList.set', { params: { orgId }, body: change(latest.current) }))
    } catch (error) {
      if (isChangedMeanwhile(error)) set(await platform.call('addressList.get', { params: { orgId } }))
      throw error
    }
  }, [orgId, set])
}

export function AddressListCard({ orgId, list, save }: { orgId: string } & ListActions) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [isBusy, setBusy] = useState(false)
  const count = list.entries.length

  /** A change that asks nothing first. */
  const now = async (change: Change, done: string) => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    setSaid(null)
    try {
      await save(change)
      setSaid(done)
    } catch (error) {
      setProblem(listProblem(error, t))
    } finally {
      setBusy(false)
    }
  }
  const pickMode = (mode: AddressListMode) => {
    if (mode === list.mode || isBusy) return
    setSaid(null)
    setProblem(null)
    // to refuse, and to stop refusing, is said before it is done
    if (mode === 'on' || list.mode === 'on') setOpen({ kind: 'mode', mode })
    else void now(withMode(mode), t(mode === 'watch' ? 'web.settings.addresses.said.watch' : 'web.settings.addresses.said.off'))
  }
  const openDialog = (next: Open) => {
    setSaid(null)
    setProblem(null)
    setOpen(next)
  }
  const add = (range: string, groups: readonly CallerGroup[]) => openDialog({ kind: 'add', start: { range, for: groups } })
  const missing = list.mode === 'off' && count === 0 ? [] : groupsWithout(list)

  return (
    <SettingsCard
      id="settings-addresses"
      icon={MapPin}
      title={t('web.settings.addresses.title')}
      subtitle={<ModeSentence list={list} locale={locale} />}
      toolbar={(
        <div role="group" aria-labelledby="settings-addresses" className="inline-flex max-w-full rounded-lg border border-border bg-background p-0.5" data-address-mode={list.mode}>
          {ADDRESS_LIST_MODES.map((mode) => (
            <button
              key={mode} type="button" aria-pressed={list.mode === mode} aria-disabled={isBusy || undefined} onClick={() => pickMode(mode)} data-mode={mode}
              className="min-h-8 rounded-md px-3 text-label-sm font-medium text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-accent-tint aria-pressed:text-accent max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              {t(MODE_KEYS[mode])}
            </button>
          ))}
        </div>
      )}
    >
      <span role="status" className={said || isBusy ? 'text-label-sm text-secondary' : 'sr-only'} data-address-said="">{isBusy ? t('web.settings.network.saving') : said ?? ''}</span>
      <ProblemNotice problem={problem} inline />
      <Entries list={list} locale={locale} onOpen={openDialog} />
      <YouAre list={list} onAdd={add} />
      {missing.length > 0 && (
        <Notice tone="info">
          <span data-address-missing={missing.join()}>
            {t(list.mode === 'watch' ? 'web.settings.addresses.missingWatch' : 'web.settings.addresses.missing', { groups: formatList(missing.map((group) => groupName(group, t)), { locale }) })}
          </span>
        </Notice>
      )}
      <Refusals orgId={orgId} list={list} onAdd={add} />
      <GroupBoxes
        legend={t('web.settings.addresses.anywhere')} hint={t('web.settings.addresses.anywhereHint')} chosen={list.anywhere} disabled={isBusy} name="anywhere"
        onToggle={(group, isOn) => void now(withAnywhere(group, isOn), t('web.settings.addresses.said.saved'))}
      />
      <p className="text-label-sm">
        <a href={guidePath('allowed-addresses')} target="_blank" rel="noreferrer noopener" className={LINK} data-address-guide="">{t('web.settings.addresses.guide')}</a>
      </p>
      {(open?.kind === 'add' || open?.kind === 'change') && (
        <EntryDialog
          list={list}
          entry={open.kind === 'change' ? open.entry : undefined}
          start={open.kind === 'add' ? open.start : undefined}
          onSave={save}
          onClose={() => setOpen(null)}
          onSaved={({ now: added, before }) => {
            setOpen(null)
            const more = t('web.settings.addresses.said.added', { count: added, number: formatNumber(added) })
            setSaid(open.kind === 'change' ? t('web.settings.addresses.said.saved') : before === 0 ? more : `${more} ${t('web.settings.addresses.said.wereThere', { count: before, number: formatNumber(before) })}`)
          }}
        />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          name="address-remove"
          danger
          title={t('web.settings.addresses.removeTitle', { name: shortName(open.entry.name, 60) })}
          description={(
            <>
              <p dir="ltr" className="font-mono wrap-anywhere">{shownRange(open.entry.range)}</p>
              <p>{t(list.mode === 'on' ? 'web.settings.addresses.removeOn' : 'web.settings.addresses.removeText')}</p>
            </>
          )}
          confirmLabel={t('web.settings.addresses.remove')}
          busyLabel={t('web.settings.addresses.removing')}
          describe={(error) => listProblem(error, t)}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await save(without(open.entry.range))
            setOpen(null)
            setSaid(t('web.settings.addresses.said.removed'))
          }}
        />
      )}
      {open?.kind === 'mode' && <ModeDialog list={list} mode={open.mode} save={save} onClose={() => setOpen(null)} onSaved={(done) => { setOpen(null); setSaid(done) }} />}
    </SettingsCard>
  )
}

function ModeSentence({ list, locale }: { list: AddressList; locale: string }) {
  const { t } = useTranslation()
  const since = list.since ? formatDate(list.since, locale) : null
  const state = list.mode === 'off'
    ? t('web.settings.addresses.state.off')
    : t(list.mode === 'on' ? 'web.settings.addresses.state.on' : 'web.settings.addresses.state.watch', { since: since ?? '' })
  const at = list.changed && formatShortDateTime(list.changed.at, locale)
  return (
    <span className="wrap-anywhere">
      {state}
      {at && <> <span data-address-changed="">{list.changed?.by?.name ? t('web.settings.addresses.changedBy', { name: shortName(list.changed.by.name, 60), at }) : t('web.settings.addresses.changedAt', { at })}</span></>}
    </span>
  )
}

function Entries({ list, locale, onOpen }: { list: AddressList; locale: string; onOpen(open: Open): void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const search = useSettled(text, SEARCH_MS)
  const [shown, setShown] = useMoreLines(ROWS_SHOWN)
  const found = useMemo(() => matching(list.entries, search, t, locale), [list.entries, search, t, locale])
  const items = useMemo(() => found.slice(0, shown), [found, shown])
  const count = list.entries.length
  const latest = useRef(onOpen)
  latest.current = onOpen
  const columns = useMemo<SettingsColumn<AddressEntry>[]>(() => [
    {
      key: 'range',
      header: t('web.settings.addresses.range'),
      cell: (one) => {
        const range = shownRange(one.range)
        return (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span dir="ltr" className={`font-mono rtl:text-end ${range.length <= RANGE_IN_ONE_LINE ? 'whitespace-nowrap' : 'wrap-anywhere'}`}>{range}</span>
            {isInside(one.range) && <span className="text-secondary" data-address-inside="">{t('web.settings.addresses.inside')}</span>}
            {/* a phone has room for one column */}
            <bdi className="wrap-anywhere @lg:hidden">{one.name}</bdi>
            <span className="text-secondary @lg:hidden">{groupNames(one.for, t, locale)}</span>
          </span>
        )
      },
    },
    {
      key: 'name',
      header: t('web.settings.addresses.name'),
      wideOnly: 'small-table',
      cell: (one) => <bdi className="wrap-anywhere">{one.name}</bdi>,
    },
    { key: 'for', header: t('web.settings.addresses.for'), wideOnly: 'small-table', cell: (one) => groupNames(one.for, t, locale) },
    {
      key: 'do',
      header: <span className="sr-only">{t('web.settings.addresses.actions')}</span>,
      className: 'whitespace-nowrap py-1 text-end',
      cell: (one) => (
        <>
          <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.addresses.changeOf', { name: one.name, range: shownRange(one.range) })} title={t('web.settings.addresses.change')} onClick={() => latest.current({ kind: 'change', entry: one })} data-address-change={one.range}>
            <Pencil aria-hidden="true" className="size-4" />
          </button>
          <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.addresses.removeOf', { name: one.name, range: shownRange(one.range) })} title={t('web.settings.addresses.remove')} onClick={() => latest.current({ kind: 'remove', entry: one })} data-address-remove={one.range}>
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        </>
      ),
    },
  ], [locale, t])
  const adding = <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => onOpen({ kind: 'add' })} disabled={count >= ADDRESS_LIST_LIMITS.ranges} data-address-add="">{t('web.settings.addresses.addButton')}</SecondaryButton>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-address-entries={count}>
      {count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {count >= SEARCH_FROM
            ? <ListSearch label={t('web.settings.addresses.search')} value={text} onChange={(next) => { setText(next); setShown(ROWS_SHOWN) }} />
            : <span className="text-label-sm text-secondary">{t('web.settings.addresses.count', { count, number: formatNumber(count) })}</span>}
          {adding}
        </div>
      )}
      {count >= SEARCH_FROM && (
        <span role="status" className="text-label-sm text-secondary" data-address-found={found.length}>
          {search.trim() ? t('web.settings.addresses.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(count) }) : t('web.settings.addresses.count', { count, number: formatNumber(count) })}
        </span>
      )}
      <SettingsTable
        name="addresses"
        className="@container"
        caption={t('web.settings.addresses.caption')}
        columns={columns}
        snapshot={{ items, status: 'ready', error: null, hasMore: found.length > items.length, loadingMore: false }}
        rowKey={(one: AddressEntry) => one.range}
        rowLabel={(one) => `${one.name}, ${shownRange(one.range)}`}
        emptyText={count > 0 ? t('web.settings.table.noMatch') : <ListEmpty icon={MapPin} title={t('web.settings.addresses.empty')}><span className="flex flex-col items-center gap-3"><span>{t('web.settings.addresses.emptyHint')}</span>{adding}</span></ListEmpty>}
        onLoadMore={() => setShown((n) => n + ROWS_SHOWN)}
        onRetry={() => {}}
      />
    </div>
  )
}

/** Where whoever reads the page is, and whether the list lets them in from there. */
export function YouAre({ list, onAdd }: { list: AddressList; onAdd?(range: string, groups: readonly CallerGroup[]): void }) {
  const { t } = useTranslation()
  const you = useMemo(() => youIn(list), [list])
  const isGood = you.kind === 'inside' || you.kind === 'anywhere'
  const Icon = isGood ? Check : you.kind === 'outside' && list.entries.length === 0 && list.mode === 'off' ? MapPin : TriangleAlert
  const words = (): ReactNode => {
    if (you.kind === 'unknown') return t('web.settings.addresses.you.unknown')
    const at = <span dir="ltr" className="font-mono" data-you-at="">{you.at}</span>
    const text = you.kind === 'inside'
      ? t('web.settings.addresses.you.inside', { at: '\u0000', name: shortName(you.name, 60) })
      : t(you.kind === 'anywhere' ? 'web.settings.addresses.you.anywhere' : list.entries.length === 0 ? 'web.settings.addresses.you.noList' : 'web.settings.addresses.you.outside', { at: '\u0000' })
    const [before = '', after = ''] = text.split('\u0000')
    return <>{before}{at}{after}</>
  }
  return (
    <div className={`flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2.5 text-label-sm ${isGood ? 'border-border' : 'border-border bg-info-tint'}`} data-you={you.kind}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${isGood ? 'text-success' : 'text-info'}`} />
      <div className="flex min-w-0 flex-col items-start gap-2">
        <p className="wrap-anywhere">{words()}</p>
        {you.kind === 'outside' && onAdd && <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => onAdd(rangeFor(you.at), ['people', 'tokens'])} data-you-add="">{t('web.settings.addresses.addThis')}</SecondaryButton>}
      </div>
    </div>
  )
}

function ModeDialog({ list, mode, save, onClose, onSaved }: { list: AddressList; mode: AddressListMode; save(change: Change): Promise<void>; onClose(): void; onSaved(said: string): void }) {
  const { t, i18n } = useTranslation()
  const isOn = mode === 'on'
  const count = list.entries.length
  const names = list.anywhere.map((group) => groupName(group, t))
  return (
    <ConfirmDialog
      name="address-mode"
      title={t(isOn ? 'web.settings.addresses.onTitle' : 'web.settings.addresses.stopTitle')}
      description={isOn
        ? (
            <>
              <p>{t('web.settings.addresses.onText', { count, number: formatNumber(count) })}</p>
              {names.length > 0 && <p>{t('web.settings.addresses.onAnywhere', { groups: formatList(names, { locale: i18n.language || 'en' }) })}</p>}
              {list.mode === 'off' && <p>{t('web.settings.addresses.onUnwatched')}</p>}
            </>
          )
        : <p>{t(mode === 'watch' ? 'web.settings.addresses.stopWatchText' : 'web.settings.addresses.stopText')}</p>}
      confirmLabel={t(isOn ? 'web.settings.addresses.onConfirm' : mode === 'watch' ? 'web.settings.addresses.watchConfirm' : 'web.settings.addresses.offConfirm')}
      busyLabel={t('web.settings.network.saving')}
      describe={(error) => listProblem(error, t)}
      onClose={onClose}
      onConfirm={async () => {
        await save(withMode(mode))
        onSaved(t(isOn ? 'web.settings.addresses.said.on' : mode === 'watch' ? 'web.settings.addresses.said.watch' : 'web.settings.addresses.said.off'))
      }}
    >
      {isOn && <YouAre list={list} />}
    </ConfirmDialog>
  )
}
