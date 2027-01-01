/**
 * **Systems in your network** on Settings, Network access (MCH-12, `docs/cloud/inner-systems.md`): what the relays of the organisation offer to the
 * commands in its workspaces, for whom each one is open, and how much it was used. A system is closed until an Owner or Admin opens it here
 * (`SystemAccessDialog`). Who used it, when and how much stands behind the number of its use (`SystemUsesDialog`).
 *
 * Owners and Admins alone: the addresses inside a company are nothing for everybody in it, and the server answers nobody else.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Network } from 'lucide-react'
import type { NetworkRelay, NetworkSystem, NetworkSystemList } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { guidePath } from '../../guides/guides'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../components/SettingsTable'
import { usePagedList, useSaidBeside } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useSettled } from '../components/use-settled'
import { settingsPath } from '../registry'
import { formatBytes } from '../usage-format'
import { databaseNames, isOpen, namesOf, problemKey, RELAYS_NAMED, relaysByNeed, relayWords, SEARCH_FROM, SYSTEMS_REFRESH_MS, usedOf } from './private-network-model'
import { SystemAccessDialog } from './SystemAccessDialog'
import { SystemUsesDialog } from './SystemUsesDialog'

const LINK = 'font-medium text-accent underline underline-offset-4'
/** One that stands alone has room for a thumb. */
const LONE_LINK = `${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`
const BADGE = 'inline-flex rounded-full px-2.5 py-0.5 text-caption font-medium'

/** The relays and whether they answer, those that need somebody first. */
export function RelayStates({ relays, now }: { relays: readonly NetworkRelay[]; now: number }) {
  const { t, i18n } = useTranslation()
  const shown = relaysByNeed(relays).slice(0, RELAYS_NAMED)
  const more = relays.length - shown.length
  return (
    <ul className="flex min-w-0 flex-col gap-1 text-label-sm lg:items-end" data-network-relays={relays.length}>
      {shown.map((relay) => {
        const { key, values } = relayWords(relay, i18n.language || 'en', now)
        return (
          <li key={relay.id} className="flex min-w-0 items-baseline gap-2" data-relay-state={relay.state}>
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${relay.state === 'connected' ? 'bg-success-solid' : 'bg-info-solid'}`} />
            <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
          </li>
        )
      })}
      {more > 0 && <li className="text-secondary">{t('web.settings.systems.relay.more', { count: more, number: formatNumber(more) })}</li>}
    </ul>
  )
}

/** The address, what of it is let through, and what is wrong with it. */
function SystemAddress({ system }: { system: NetworkSystem }) {
  const { t } = useTranslation()
  const limits = system.readsOnly ? t('web.settings.systems.onlyReading') : system.limited ? t('web.settings.systems.onlySome') : null
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="wrap-anywhere"><span dir="ltr" className="font-mono">{system.address}</span>{limits && `, ${limits}`}</span>
      {system.problem && <span className="wrap-anywhere text-destructive" data-system-problem={system.problem}>{t(problemKey(system.problem))}</span>}
    </span>
  )
}

/** For whom a system is open, and which databases that chats ask it is (WIS-4): whoever connected one of those opened it for that alone. */
export function OpenFor({ system }: { system: NetworkSystem }) {
  const { t, i18n } = useTranslation()
  if (system.databases.length === 0) return <OpenForWorkspaces system={system} />
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <OpenForWorkspaces system={system} />
      <span className="text-secondary wrap-anywhere" data-system-databases="">{t('web.settings.systems.databases', { names: databaseNames(system, t, i18n.language || 'en') })}</span>
    </span>
  )
}

function OpenForWorkspaces({ system }: { system: NetworkSystem }) {
  const { t, i18n } = useTranslation()
  if (system.access.changed) {
    return (
      <span className="flex flex-col items-start gap-1">
        <span className={`${BADGE} bg-info-tint text-info`} data-system-open="changed">{t('web.settings.systems.closed')}</span>
        <span className="text-secondary">{t('web.settings.systems.addressChanged')}</span>
      </span>
    )
  }
  if (!isOpen(system)) return <span className={`${BADGE} bg-fill-selected text-secondary`} data-system-open="nobody">{t('web.settings.systems.closed')}</span>
  if (system.access.openFor === 'all') return <span data-system-open="all">{t('web.settings.systems.all')}</span>
  const { names, more } = namesOf(system)
  // what it was open for was deleted since: nothing is left
  if (names.length === 0) return <span className={`${BADGE} bg-fill-selected text-secondary`} data-system-open="none">{t('web.settings.systems.nobodyLeft')}</span>
  return (
    <span className="wrap-anywhere" data-system-open="some">
      {formatList(more > 0 ? [...names, t('web.settings.systems.andMore', { count: more, number: formatNumber(more) })] : names, { locale: i18n.language || 'en' })}
    </span>
  )
}

/** Words for the use of the last days. */
export function useUsedText(): (system: Pick<NetworkSystem, 'kind' | 'used'>) => string {
  const { t, i18n } = useTranslation()
  return useCallback((system) => {
    const used = usedOf(system)
    if (used.kind === 'none') return t('web.settings.systems.unused')
    if (used.kind === 'bytes') return formatBytes(used.bytes, i18n.language || 'en')
    return t(used.kind === 'calls' ? 'web.settings.systems.calls' : 'web.settings.systems.connections', { count: used.count, number: formatNumber(used.count) })
  }, [t, i18n.language])
}

export function NoSystems({ relays, connections }: { relays: number; connections: string }) {
  const { t } = useTranslation()
  return (
    <ListEmpty icon={Network} title={t('web.settings.systems.none')}>
      <span className="flex max-w-prose flex-col gap-2">
        <span>{t(relays > 0 ? 'web.settings.systems.noneInFile' : 'web.settings.systems.noRelay')}</span>
        <span className="flex flex-wrap justify-center gap-x-4 gap-y-2">
          {relays === 0 && <ShellLink href={connections} className={LONE_LINK} data-systems-connect="">{t('web.settings.systems.toConnections')}</ShellLink>}
          <a href={guidePath('inner-systems')} target="_blank" rel="noreferrer noopener" className={LONE_LINK} data-systems-guide="">{t('web.settings.systems.guide')}</a>
        </span>
      </span>
    </ListEmpty>
  )
}

type Dialog = { kind: 'access' | 'uses'; system: NetworkSystem }

export function PrivateNetworkCard() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const usedText = useUsedText()
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const told = useRef<HTMLDivElement>(null)
  const search = useSettled(query.trim().slice(0, 200), 250)
  const [snapshot, list] = usePagedList<NetworkSystem, NetworkSystemList>(
    `systems:${org.orgId}:${search}`,
    (cursor) => platform.call('network.systems.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(search ? { q: search } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: (system) => system.id, quiet: true },
  )
  const beside = useSaidBeside(snapshot)
  usePeriodicRefresh(() => void list.refresh(), SYSTEMS_REFRESH_MS)
  useEffect(() => {
    if (notice) told.current?.focus()
  }, [notice])

  const relays = useMemo(() => beside?.relays ?? [], [beside])
  const relayNames = useMemo(() => new Map(relays.map((r) => [r.id, r.name])), [relays])
  const isSearched = query.trim() !== '' || (beside?.total ?? 0) >= SEARCH_FROM

  const columns = useMemo<SettingsColumn<NetworkSystem>[]>(() => {
    const open = (kind: Dialog['kind'], system: NetworkSystem) => {
      setNotice(null)
      setDialog({ kind, system })
    }
    const uses = (system: NetworkSystem) => (
      <button type="button" className="min-h-6 text-start tabular-nums underline decoration-foreground/40 underline-offset-4 hover:decoration-current" aria-label={t('web.settings.systems.usesOf', { name: system.name, used: usedText(system) })} onClick={() => open('uses', system)} data-system-uses={system.id}>
        {usedText(system)}
      </button>
    )
    return [
      {
        key: 'name',
        header: t('web.settings.systems.column.name'),
        cell: (system) => (
          <span className="flex min-w-0 flex-col gap-1">
            <bdi className="font-semibold wrap-anywhere">{system.name}</bdi>
            {relayNames.size > 1 && <span className="text-secondary wrap-anywhere" data-system-relay="">{t('web.settings.systems.through', { name: relayNames.get(system.relayId) ?? '' })}</span>}
            <span className="flex min-w-0 flex-col items-start gap-1 md:hidden">
              <SystemAddress system={system} />
              <OpenFor system={system} />
              {uses(system)}
            </span>
          </span>
        ),
      },
      { key: 'address', header: t('web.settings.systems.column.address'), wideOnly: true, cell: (system) => <SystemAddress system={system} /> },
      { key: 'open', header: t('web.settings.systems.column.openFor'), wideOnly: true, cell: (system) => <OpenFor system={system} /> },
      { key: 'used', header: t('web.settings.systems.column.used'), wideOnly: true, cell: uses },
      {
        key: 'change',
        header: <span className="sr-only">{t('web.settings.systems.column.change')}</span>,
        className: 'text-end',
        cell: (system) => {
          const isChange = isOpen(system)
          return (
            <SecondaryButton
              className="min-h-9 whitespace-nowrap"
              aria-label={t(isChange ? 'web.settings.systems.changeOf' : 'web.settings.systems.openOf', { name: system.name })}
              onClick={() => open('access', system)}
              data-system-change={system.id}
            >
              {t(isChange ? 'web.settings.systems.change' : 'web.settings.systems.open')}
            </SecondaryButton>
          )
        },
      },
    ]
  }, [t, usedText, relayNames])

  return (
    <SettingsCard
      id="settings-network-systems"
      icon={Network}
      title={t('web.settings.systems.title')}
      subtitle={t('web.settings.systems.description')}
      toolbar={relays.length > 0 ? <RelayStates relays={relays} now={serverNow()} /> : undefined}
    >
      {notice && <div ref={told} tabIndex={-1} className="outline-none" data-systems-notice=""><Notice tone="info">{notice}</Notice></div>}
      {isSearched && <ListSearch label={t('web.settings.systems.search')} value={query} onChange={setQuery} />}
      <SettingsTable
        name="systems"
        caption={t('web.settings.systems.title')}
        columns={columns}
        snapshot={snapshot}
        rowKey={(system) => system.id}
        rowLabel={(system) => system.name}
        emptyText={search ? t('web.settings.table.noMatch') : <NoSystems relays={relays.length} connections={settingsPath(org.slug, 'connections')} />}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
      />
      {dialog?.kind === 'access' && (
        <SystemAccessDialog
          orgId={org.orgId}
          system={dialog.system}
          onClose={() => setDialog(null)}
          onSaved={(system) => {
            setDialog(null)
            list.update((items) => items.map((one) => (one.id === system.id ? system : one)))
            setNotice(t(isOpen(system) ? 'web.settings.systems.opened' : 'web.settings.systems.closedNow', { name: system.name }))
          }}
          onChanged={() => void list.refresh()}
        />
      )}
      {dialog?.kind === 'uses' && <SystemUsesDialog orgId={org.orgId} system={dialog.system} onClose={() => setDialog(null)} />}
    </SettingsCard>
  )
}
