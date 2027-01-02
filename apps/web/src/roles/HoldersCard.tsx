/**
 * **Who has it** (CTL-3): the people, groups and service tokens with a role, page by page, for giving it to more and taking it away; and beside it
 * **What may this person do?** for one of them, or for anybody else in the organisation.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { Member, RoleHolder } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../format'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { usePagedList } from '../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { useSettled } from '../settings/components/use-settled'
import { settingsPath } from '../settings/registry'
import { apart, nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { PersonInput } from '../specs/components/PersonPicker'
import { useOrgPeople } from '../specs/hooks/useOrgPeople'
import { HOLDER_ICONS, useHolderLine } from './GiveDialog'
import { holderName, lackedOf, type ShownRole } from './model'
import { rightNames } from './RoleDialogs'
import { PersonRightsView } from './PersonRights'

const REFRESH_MS = 30_000
/** Below this many a search is no help. */
const SEARCH_FROM = 8
export const SIDE_CARD = 'flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1'

export interface HoldersCardProps {
  orgId: string
  orgSlug: string
  role: ShownRole
  mine: readonly string[]
  /** Another number reads again: something was changed on the page. */
  readAgain: number
  onGive(): void
  onTake(holder: RoleHolder): void
  /** Whom "What may this person do?" is about. */
  onPerson(person: { userId: string; name: string }): void
  /** The first of the people who have it, or null, once the list is read. */
  onFirst(person: { userId: string; name: string } | null): void
}

export function HoldersCard({ orgId, orgSlug, role, mine, readAgain, onGive, onTake, onPerson, onFirst }: HoldersCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const line = useHolderLine()
  const [search, setSearch] = useState('')
  const asked = useSettled(search.trim(), 250)
  const [snapshot, list] = usePagedList<RoleHolder>(
    `role-holders:${orgId}:${role.id}:${asked}`,
    async cursor => {
      const answer = await platform.call('roles.holders', { params: { orgId, roleId: role.id }, query: { q: asked, offset: cursor ? Number(cursor) : 0 } })
      return { items: answer.items, nextCursor: answer.nextOffset === null ? null : String(answer.nextOffset) }
    },
    { keyOf: holder => `${holder.kind}:${holder.id}`, quiet: true, counts: true },
  )
  const refresh = () => void list.refresh()
  usePeriodicRefresh(refresh, REFRESH_MS)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `list` is another one for another role, which reads by itself
  useEffect(() => { if (readAgain > 0) refresh() }, [readAgain])
  const first = snapshot.items.find(holder => holder.kind === 'person')
  const isRead = snapshot.status === 'ready' && asked === ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- told once for each other first person
  useEffect(() => { if (isRead) onFirst(first ? { userId: first.id, name: nameOf(first) } : null) }, [isRead, first?.id])

  const nameOf = (holder: RoleHolder) => holderName(holder) || t('web.settings.members.unnamed')
  const total = role.kind === 'own' ? role.role.holders.people + role.role.holders.groups + role.role.holders.tokens : role.people
  const lacked = role.kind === 'own' ? lackedOf(role.role.rights, mine) : []
  return (
    <section aria-labelledby={id} className={SIDE_CARD} data-role-holders={role.id}>
      <h2 id={id} className="text-label font-semibold">{t('web.roles.holders.title')} <span className="text-label-sm font-normal tabular-nums text-secondary" data-role-holders-count="">{formatNumber(total, { locale })}</span></h2>
      {(total > SEARCH_FROM || search !== '') && <ListSearch label={t('web.roles.holders.search')} value={search} onChange={setSearch} />}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="role-holders" />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && <p className="text-label-sm text-secondary" data-role-nobody="">{t(asked ? 'web.roles.holders.nobodyFound' : 'web.roles.holders.nobody')}</p>}
      {snapshot.items.length > 0 && (
        <ul className="flex flex-col gap-2.5">
          {snapshot.items.map(holder => {
            const Icon = HOLDER_ICONS[holder.kind]
            const name = nameOf(holder)
            const given = holder.grantId === null || holder.at === null ? '' : holder.by ? t('web.roles.holders.givenBy', { name: apart(holder.by.name), date: formatDate(holder.at, { locale }) }) : t('web.roles.holders.given', { date: formatDate(holder.at, { locale }) })
            return (
              <li key={`${holder.kind}:${holder.id}`} className="flex min-w-0 items-start gap-2.5" data-role-holder={`${holder.kind}:${holder.id}`}>
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-tertiary" />
                <span className="flex min-w-0 flex-1 flex-col" title={given || undefined}>
                  <span className="text-label-sm font-medium wrap-anywhere" {...nameProps(name)} />
                  <span className="text-caption text-secondary wrap-anywhere">{line(holder)}</span>
                  {holder.kind === 'person' && (
                    <button type="button" className="self-start text-caption font-medium text-accent underline-offset-2 hover:underline" onClick={() => onPerson({ userId: holder.id, name })} aria-label={t('web.roles.holders.rightsOf', { name: apart(name) })} data-role-holder-rights="">{t('web.roles.holders.rights')}</button>
                  )}
                </span>
                {holder.grantId !== null && (
                  <button type="button" className="grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-destructive-tint hover:text-destructive" onClick={() => onTake(holder)} aria-label={t('web.roles.holders.take', { name: apart(name) })} title={t('web.roles.take.confirm')} data-role-take="">
                    <X aria-hidden="true" className="size-4" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {snapshot.hasMore && <SecondaryButton onClick={() => void list.loadMore()} disabled={snapshot.loadingMore} aria-busy={snapshot.loadingMore} data-role-holders-more="">{t(snapshot.loadingMore ? 'web.shell.loading' : 'web.roles.holders.more')}</SecondaryButton>}
      {role.kind === 'own' ? (
        <>
          <PrimaryButton className="self-start" onClick={onGive} disabled={lacked.length > 0} aria-describedby={lacked.length > 0 ? `${id}-lacked` : undefined} data-role-give="">{t('web.roles.holders.give')}</PrimaryButton>
          {lacked.length > 0 && <p id={`${id}-lacked`} className="text-caption text-secondary" data-role-give-lacked="">{t('web.roles.holders.lacked', { count: lacked.length, rights: rightNames(lacked, t, locale) })}</p>}
        </>
      ) : (
        <p className="text-caption text-secondary">{t('web.roles.holders.builtIn')} <a href={settingsPath(orgSlug, 'members')} className="font-medium text-accent underline underline-offset-2">{t('web.roles.holders.members')}</a></p>
      )}
    </section>
  )
}

export function PersonCard({ orgId, person, readAgain, onPerson }: { orgId: string; person: { userId: string; name: string } | null; readAgain: number; onPerson(person: { userId: string; name: string }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [isChoosing, setChoosing] = useState(false)
  const [chosen, setChosen] = useState<Member | null>(null)
  const isOpen = isChoosing || person === null
  const people = useOrgPeople(platform, orgId, isOpen)
  const shown = person && nameProps(person.name)
  return (
    <section aria-labelledby={id} className={SIDE_CARD} data-role-person={person?.userId ?? ''}>
      <h2 id={id} className="text-label font-semibold wrap-anywhere" title={shown?.title}>{shown ? t('web.roles.person.title', { name: apart(shown.children) }) : t('web.roles.person.titleNobody')}</h2>
      {isOpen ? (
        <PersonInput people={people} exclude={NOBODY} busy={false} label={t('web.roles.person.choose')} value={chosen} onChange={member => {
          setChosen(member)
          if (!member) return
          onPerson({ userId: member.userId, name: member.displayName || member.email || t('web.settings.members.unnamed') })
          setChoosing(false)
          setChosen(null)
        }} />
      ) : <SecondaryButton className="self-start" onClick={() => setChoosing(true)} data-role-person-other="">{t('web.roles.person.other')}</SecondaryButton>}
      {person && <PersonRightsView key={person.userId} orgId={orgId} userId={person.userId} readAgain={readAgain} />}
    </section>
  )
}
const NOBODY: ReadonlySet<string> = new Set()
