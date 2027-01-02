/** One group on the page "Groups" (CTL-15): what it is for, what names it, and its people, page by page. One of the company's directory is only read. */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { StudioGroup, StudioGroupPerson } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList } from '../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { settingsPath } from '../settings/registry'
import { apart, nameProps } from '../shell/display'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { platform } from '../shell/platform'
import { ShellLink } from '../shell/ShellLink'
import { USE_PAGES, usesOf } from './model'

const REFRESH_MS = 30_000
/** Below this many a search is no help. */
const SEARCH_FROM = 8
const nextOf = (offset: number, got: number, total: number) => (got > 0 && offset + got < total ? String(offset + got) : null)

export interface GroupCardProps {
  orgId: string
  orgSlug: string
  group: StudioGroup
  /** Another number reads again: something was changed on the page. */
  readAgain: number
  /** What the platform says about the group now. */
  onRead(group: StudioGroup): void
  onGone(): void
  onAdd(): void
  onTake(person: StudioGroupPerson): void
  onChange(): void
  onDelete(): void
}

export function GroupCard({ orgId, orgSlug, group, readAgain, onRead, onGone, onAdd, onTake, onChange, onDelete }: GroupCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const roleLabel = useRoleLabel()
  const id = useId()
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<StudioGroupPerson>(
    `group-people:${orgId}:${group.id}:${asked}`,
    async cursor => {
      const offset = Number(cursor ?? 0)
      const answer = await platform.call('studio.groups.get', { params: { orgId, groupId: group.id }, query: { q: asked, offset } })
      onRead(answer.group)
      return { items: answer.people, nextCursor: nextOf(offset, answer.people.length, answer.total) }
    },
    { keyOf: person => person.id, quiet: true, counts: true },
  )
  const refresh = () => void list.refresh()
  usePeriodicRefresh(refresh, REFRESH_MS)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `list` is another one for another group, which reads by itself
  useEffect(() => { if (readAgain > 0) refresh() }, [readAgain])
  const isGone = snapshot.status === 'error' && (snapshot.error as { status?: number } | null)?.status === 404
  // eslint-disable-next-line react-hooks/exhaustive-deps -- told once
  useEffect(() => { if (isGone) onGone() }, [isGone])
  const uses = usesOf(group)
  const mayChange = !group.fromDirectory
  // a group of the address that nobody has read yet
  if (group.createdAt === '') return snapshot.status === 'error' && !isGone ? <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="group" /> : <SettingsLoading />
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-group={group.id} data-group-from={group.fromDirectory ? 'directory' : 'here'}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <h2 id={id} className="text-label-lg font-semibold wrap-anywhere" {...nameProps(group.name, 256)} />
          {group.description && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere whitespace-pre-line" data-group-about="">{group.description}</p>}
          {group.fromDirectory && <p className="text-label-sm text-secondary" data-group-directory="">{t('web.groups.card.directory')}</p>}
        </div>
        {mayChange && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={onChange} data-group-change="">{t('web.groups.card.change')}</SecondaryButton>
            <DangerButton onClick={onDelete} data-group-delete="">{t('web.groups.card.delete')}</DangerButton>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-group-uses={uses.length}>
        <h3 className="font-medium">{t('web.groups.card.uses')}</h3>
        {uses.length === 0 && <p className="text-secondary">{t('web.groups.card.unused')}</p>}
        {uses.length > 0 && (
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {uses.map(({ use, count }) => {
              const words = t(`web.groups.uses.${use}`, { count, number: formatNumber(count, { locale }) })
              const page = USE_PAGES[use]
              return <li key={use} data-group-use={use}>{page ? <ShellLink href={settingsPath(orgSlug, page)} className="text-accent underline-offset-2 hover:underline">{words}</ShellLink> : words}</li>
            })}
          </ul>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label-sm font-medium">{t('web.groups.card.people')} <span className="font-normal text-secondary tabular-nums" data-group-count="">{formatNumber(group.people, { locale })}</span></h3>
          {mayChange && <PrimaryButton onClick={onAdd} data-group-add="">{t('web.groups.card.add')}</PrimaryButton>}
        </div>
        {(group.people > SEARCH_FROM || search !== '') && <ListSearch label={t('web.groups.card.search')} value={search} onChange={setSearch} />}
        {snapshot.status === 'loading' && <SettingsLoading />}
        {snapshot.status === 'error' && !isGone && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="group-people" />}
        {snapshot.status === 'ready' && snapshot.items.length === 0 && <p role="status" className="text-label-sm text-secondary" data-group-nobody="">{t(asked ? 'web.groups.card.nobodyFound' : mayChange ? 'web.groups.card.nobody' : 'web.groups.card.nobodyThere')}</p>}
        {snapshot.items.length > 0 && (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-group-people={snapshot.items.length}>
            {snapshot.items.map(person => {
              const name = person.name || person.email
              const added = person.at === null ? '' : person.by?.name ? t('web.groups.card.addedBy', { date: formatDate(person.at, { locale }), name: apart(person.by.name) }) : t('web.groups.card.added', { date: formatDate(person.at, { locale }) })
              return (
                <li key={person.id} className="flex min-w-0 items-center gap-2 px-3 py-2 text-label-sm" data-group-person={person.id}>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="font-medium" {...nameProps(name)} />
                    <span className="block text-caption text-secondary">{[person.name ? person.email : '', roleLabel(person.role), added].filter(Boolean).join(' · ')}</span>
                  </span>
                  {mayChange && (
                    <button
                      type="button" onClick={() => onTake(person)} aria-label={t('web.groups.card.takeOf', { name: apart(name) })} title={t('web.groups.card.take')} data-group-take={person.id}
                      className="grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    ><X aria-hidden="true" className="size-4" /></button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {snapshot.hasMore && <SecondaryButton className="self-start" onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-group-people-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}</SecondaryButton>}
      </div>
    </section>
  )
}
