/**
 * Settings > **Groups** (CTL-15, docs/cloud/groups.md), for whoever looks after the people of the organisation: groups of people that budgets, own roles and sets of
 * rules are given to, chats are shared with, and projects of Studio name. Those of the company's directory are here too, and are changed there. The page is there as soon as one of the parts
 * that name groups is (`GROUP_FLAGS`).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, Group, Plus } from 'lucide-react'
import type { StudioGroup, StudioGroupPerson } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../format'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { SettingsGuide } from '../settings/components/SettingsGuide'
import { ListEmpty, ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../settings/components/SettingsPageHeading'
import { usePagedList } from '../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { settingsPath } from '../settings/registry'
import { apart, nameProps } from '../shell/display'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { currentPath, useShellSearch, useWayFromHere } from '../shell/router'
import { GroupCard } from './GroupCard'
import { AddPeople, DeleteGroup, GroupForm, TakeOut } from './GroupDialogs'
import { GROUP_QUERY } from './model'

const REFRESH_MS = 30_000
/** Below this many groups a search is no help. */
const SEARCH_FROM = 8

type Open = { kind: 'new' } | { kind: 'change' } | { kind: 'add' } | { kind: 'delete' } | { kind: 'take'; person: StudioGroupPerson }

export default function GroupsPage() {
  const org = useCurrentOrg()
  return <Loaded key={org.orgId} />
}

function Loaded() {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const [total, setTotal] = useState<{ all: number; isFull: boolean } | null>(null)
  const [snapshot, list] = usePagedList<StudioGroup>(
    `groups:${org.orgId}:${asked}`,
    async cursor => {
      const offset = Number(cursor ?? 0)
      const page = await platform.call('studio.groups.list', { params: { orgId: org.orgId }, query: { q: asked, offset } })
      if (asked === '') setTotal({ all: page.total, isFull: page.total >= page.limit && page.groups.filter(group => !group.fromDirectory).length >= page.limit })
      return { items: page.groups, nextCursor: page.groups.length > 0 && offset + page.groups.length < page.total ? String(offset + page.groups.length) : null }
    },
    { keyOf: group => group.id, quiet: true, counts: true },
  )
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  const wanted = new URLSearchParams(useShellSearch()).get(GROUP_QUERY)
  /** What the card read last: it is newer than the list, and is there for a group that the list has not come to. */
  const [read, setRead] = useState<StudioGroup | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  /** A group that went is not asked for again while the list still has it. */
  const groups = snapshot.items.filter(one => one.id !== gone)
  const listed = (id: string | null) => groups.find(group => group.id === id) ?? null
  const shown = wanted !== null && wanted === gone ? null : wanted !== null ? (read?.id === wanted ? read : listed(wanted) ?? blank(wanted)) : asked === '' ? groups[0] ?? null : null
  const group = shown && read?.id === shown.id ? read : shown
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [readAgain, setReadAgain] = useState(0)
  const place = useRef<HTMLParagraphElement>(null)
  const isAtTheWords = useRef(false)
  useEffect(() => {
    if (!isAtTheWords.current || open !== null) return
    isAtTheWords.current = false
    place.current?.focus()
  })

  function show(id: string | null) {
    const query = new URLSearchParams(window.location.search)
    if (id === null) query.delete(GROUP_QUERY)
    else query.set(GROUP_QUERY, id)
    leadOn(currentPath() + (query.size > 0 ? `?${query}` : ''))
  }
  /** With `where`: the button that opened the dialog is gone with what it did, and the keyboard goes on at the words. */
  function done(words: string, where?: 'atTheWords') {
    setOpen(null)
    setSaid(words)
    isAtTheWords.current = where === 'atTheWords'
    void list.refresh()
    setReadAgain(count => count + 1)
  }
  function isGone(id: string) {
    setGone(id)
    setOpen(null)
    void list.refresh()
  }
  const isEmpty = snapshot.status === 'ready' && groups.length === 0 && asked === ''
  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64"><SettingsPageHeading title={t('web.groups.title')}>{t('web.groups.description')} <SettingsGuide guide="company-control" section="groups" /></SettingsPageHeading></div>
        {snapshot.status === 'ready' && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => setOpen({ kind: 'new' })} data-group-new=""><Plus aria-hidden="true" className="size-4" />{t('web.groups.new')}</PrimaryButton>
        )}
      </div>
      <p ref={place} tabIndex={-1} role="status" data-press-result="" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-groups-said="">{said}</p>
      {wanted !== null && wanted === gone && <Notice tone="info">{t('web.groups.gone')}</Notice>}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="groups" />}
      {isEmpty && <div role="status" data-groups-none=""><ListEmpty icon={Group} title={t('web.groups.none')} /></div>}
      {(groups.length > 0 || asked !== '' || search !== '') && (
        <div className="@container min-w-0">
          <div className="grid min-w-0 items-start gap-4 @2xl:grid-cols-[14rem_minmax(0,1fr)]" data-groups={total?.all ?? ''}>
            <nav aria-label={t('web.groups.title')} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3 shadow-lift-1" data-group-list="">
              {((total?.all ?? 0) > SEARCH_FROM || search !== '') && <ListSearch label={t('web.groups.search')} value={search} onChange={setSearch} />}
              {snapshot.status === 'ready' && groups.length === 0 && <p role="status" className="px-2.5 py-1 text-label-sm text-secondary">{t('web.groups.nothingFound')}</p>}
              <ul className="flex max-h-[60vh] min-w-0 flex-col gap-0.5 overflow-y-auto @max-2xl:max-h-56">
                {groups.map(one => <GroupLine key={one.id} orgSlug={org.slug} group={one.id === read?.id ? read : one} isShown={one.id === group?.id} onShow={() => { setSaid(null); show(one.id) }} />)}
              </ul>
              {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-groups-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
            </nav>
            {group && (
              <GroupCard
                key={group.id} orgId={org.orgId} orgSlug={org.slug} group={group} readAgain={readAgain} onRead={setRead} onGone={() => isGone(group.id)}
                onAdd={() => setOpen({ kind: 'add' })} onTake={person => setOpen({ kind: 'take', person })} onChange={() => setOpen({ kind: 'change' })} onDelete={() => setOpen({ kind: 'delete' })}
              />
            )}
          </div>
        </div>
      )}
      {open?.kind === 'new' && (
        <GroupForm orgId={org.orgId} group={null} onGone={() => setOpen(null)} onClose={() => setOpen(null)} onSaved={made => {
          setSearch('')
          setRead(made)
          show(made.id)
          done(t('web.groups.said.made', { group: apart(made.name) }))
        }} />
      )}
      {open?.kind === 'change' && group && <GroupForm orgId={org.orgId} group={group} onGone={() => isGone(group.id)} onClose={() => setOpen(null)} onSaved={now => { setRead(now); done(t('web.groups.said.changed')) }} />}
      {open?.kind === 'add' && group && (
        <AddPeople orgId={org.orgId} group={group} onClose={() => setOpen(null)} onAdded={(names, isAll) => {
          const words = names.length > 3
            ? t('web.groups.said.addedMany', { count: names.length, number: formatNumber(names.length, { locale }) })
            : t('web.groups.said.added', { count: names.length, names: formatList(names.map(name => apart(name)), { locale }) })
          if (isAll) return done(words)
          // the dialog stays with who is left and why
          setSaid(words)
          void list.refresh()
          setReadAgain(count => count + 1)
        }} />
      )}
      {open?.kind === 'take' && group && <TakeOut orgId={org.orgId} group={group} person={open.person} onClose={() => setOpen(null)} onDone={() => done(t('web.groups.said.taken', { name: apart(open.person.name || open.person.email) }), 'atTheWords')} />}
      {open?.kind === 'delete' && group && (
        <DeleteGroup orgId={org.orgId} group={group} onClose={() => setOpen(null)} onDone={() => {
          setGone(group.id)
          show(null)
          setRead(null)
          done(t('web.groups.said.deleted', { group: apart(group.name) }), 'atTheWords')
        }} />
      )}
    </SettingsColumn>
  )
}

/** A group of the address that no list named yet: its card reads the rest. */
const blank = (id: string): StudioGroup => ({ id, fromDirectory: true, name: '', description: '', people: 0, projects: 0, units: 0, budgets: 0, roles: 0, ruleSets: 0, chats: 0, createdAt: '' })

function GroupLine({ orgSlug, group, isShown, onShow }: { orgSlug: string; group: StudioGroup; isShown: boolean; onShow(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <li>
      <a
        href={`${settingsPath(orgSlug, 'groups')}?${GROUP_QUERY}=${encodeURIComponent(group.id)}`}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onShow()
        }}
        aria-current={isShown ? 'true' : undefined}
        className={`flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-label-sm ${isShown ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-fill-hover'}`}
        data-group-link={group.id}
      >
        <span className="min-w-0 wrap-anywhere" {...nameProps(group.name, 256)} />
        <span className="flex shrink-0 items-center gap-1.5">
          {group.fromDirectory && <><Building2 aria-hidden="true" className="size-3.5 text-secondary" /><span className="sr-only">{t('web.groups.fromDirectory')}</span></>}
          <span aria-hidden="true" className={`text-caption tabular-nums ${isShown ? '' : 'text-secondary'}`}>{formatNumber(group.people, { locale })}</span>
          <span className="sr-only">{t('web.groups.people', { count: group.people, number: formatNumber(group.people, { locale }) })}</span>
        </span>
      </a>
    </li>
  )
}
