/**
 * Settings > **Roles** (CTL-3, docs/cloud/roles.md), behind `cloud.own_roles`, for whoever manages roles: the built-in roles to look at, and the ones that
 * the organisation puts together itself. Beside a role: who has it, and what one person may do and through what.
 *
 * What is changed and not saved stays with its role while others are looked at, and the page asks before it is left. What others do meanwhile shows within
 * half a minute.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { OwnRoleList, RoleHolder } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { Notice, PrimaryButton } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { OlderWorkspaces } from '../settings/components/OlderWorkspaces'
import { SettingsGuide } from '../settings/components/SettingsGuide'
import { ListSearch } from '../settings/components/SettingsList'
import { SettingsLoading } from '../settings/components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../settings/components/SettingsPageHeading'
import { useLoaded } from '../settings/components/use-loaded'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { settingsPath } from '../settings/registry'
import { apart, nameProps } from '../shell/display'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { currentPath, useShellSearch, useWayFromHere } from '../shell/router'
import { sessionStore } from '../shell/session'
import { useUnsaved } from '../specs/hooks/useUnsaved'
import { GiveDialog } from './GiveDialog'
import { HoldersCard, PersonCard } from './HoldersCard'
import { BUILT_IN_WORDS, holderName, isGone, matches, ROLE_QUERY, MAP_FLAG, ROLES_FLAG, shownRole, type ShownRole } from './model'
import { BuiltInCard, OwnRoleCard, type Draft } from './RoleCard'
import { DeleteDialog, NewRoleDialog, SELECT, TakeDialog } from './RoleDialogs'

const REFRESH_MS = 30_000
/** Below this many own roles a search is no help. */
const SEARCH_FROM = 12

export default function RolesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const isOn = useSetFlag(ROLES_FLAG, org.orgId)
  if (isOn) return <Loaded key={org.orgId} />
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.roles.title')} />
      <Notice tone="info">{t('web.roles.switchedOff')}</Notice>
    </SettingsColumn>
  )
}

type Open = { kind: 'new'; from: string } | { kind: 'give' } | { kind: 'take'; holder: RoleHolder } | { kind: 'delete' }

function Loaded() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh, set } = useLoaded(`roles:${org.orgId}`, () => platform.call('roles.list', { params: { orgId: org.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  const [open, setOpen] = useState<Open | null>(null)
  const list = state.status === 'ready' ? state.data : null
  const isFull = list !== null && list.own.length >= list.limit
  const fullId = useId()
  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.roles.title')}>{t('web.roles.description')} <SettingsGuide guide="company-control" section="roles-of-your-own" /></SettingsPageHeading>
        {list && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" disabled={isFull} aria-describedby={isFull ? fullId : undefined} onClick={() => setOpen({ kind: 'new', from: 'editor' })} data-role-new="">
            <Plus aria-hidden="true" className="size-4" />{t('web.roles.new.open')}
          </PrimaryButton>
        )}
      </div>
      {isFull && <p id={fullId} className="text-label-sm text-secondary">{t('web.roles.full', { max: list.limit })}</p>}
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="roles" />}
      {list && <Roles list={list} isFull={isFull} open={open} onOpen={setOpen} onList={set} onReadAgain={refresh} />}
    </SettingsColumn>
  )
}

function Roles({ list, isFull, open, onOpen, onList, onReadAgain }: { list: OwnRoleList; isFull: boolean; open: Open | null; onOpen(open: Open | null): void; onList(list: OwnRoleList): void; onReadAgain(): void }) {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const isMapOn = useSetFlag(MAP_FLAG, org.orgId)
  const asked = new URLSearchParams(useShellSearch()).get(ROLE_QUERY)
  const role = shownRole(list, asked)
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({})
  /** What was done last: said in words above the roles, or beside the role that was saved. */
  const [notice, setNotice] = useState<string | { saved: string } | null>(null)
  const [readAgain, setReadAgain] = useState(0)
  const [person, setPerson] = useState<{ userId: string; name: string } | null>(null)
  const [first, setFirst] = useState<{ userId: string; name: string } | null>(null)
  // A draft of a role that somebody deleted holds nobody back
  const kept = list.own.filter(one => drafts[one.id]).map(one => one.id)
  useUnsaved(kept.length > 0, 'web.roles.unsaved')

  const again = () => {
    onReadAgain()
    setReadAgain(count => count + 1)
    // It can be the person's own role: the session gives the pages that they may see now
    void sessionStore.refresh().catch(() => {})
  }
  const setDraft = (id: string, draft: Draft | null) => setDrafts(({ [id]: _, ...others }) => (draft ? { ...others, [id]: draft } : others))
  function show(id: string | null, isDeleted = false) {
    setNotice(null)
    if (id === role.id) return
    const query = new URLSearchParams(window.location.search)
    if (id === null) query.delete(ROLE_QUERY)
    else query.set(ROLE_QUERY, id)
    leadOn(currentPath() + (query.size > 0 ? `?${query}` : ''), isDeleted ? { isGone: true } : {})
  }
  const said = useRef<HTMLParagraphElement>(null)
  const isGoneWith = useRef(false)
  /** With `where`: the button that opened the dialog is gone with what it did, and the keyboard goes on at the words. */
  function done(words: string, where?: 'atTheWords') {
    onOpen(null)
    setNotice(words)
    isGoneWith.current = where === 'atTheWords'
    again()
  }
  useEffect(() => {
    if (!isGoneWith.current || open !== null) return
    isGoneWith.current = false
    said.current?.focus()
  })

  const copy = isFull ? null : () => onOpen({ kind: 'new', from: role.id })
  const own = role.kind === 'own' ? role.role : null
  return (
    <>
      <p ref={said} tabIndex={-1} role="status" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-roles-notice="">{typeof notice === 'string' ? notice : null}</p>
      {isGone(list, asked) && <Notice tone="info">{t('web.roles.goneRole')}</Notice>}
      <OlderWorkspaces older={list.older} />
      <div className="@container min-w-0">
        <div className="grid min-w-0 items-start gap-4 @3xl:grid-cols-[12rem_minmax(0,1fr)] @4xl:grid-cols-[11rem_minmax(0,1fr)_16rem] @6xl:grid-cols-[14rem_minmax(0,1fr)_20rem]" data-roles={list.own.length}>
          <RoleList list={list} shown={role} drafts={kept} onShow={id => show(id)} />
          <div className="min-w-0">
            {own ? (
              <OwnRoleCard
                isMapOn={isMapOn}
                key={own.id}
                orgId={org.orgId}
                list={list}
                role={own}
                draft={drafts[own.id] ?? null}
                isSaved={typeof notice === 'object' && notice?.saved === own.id}
                onDraft={draft => { setNotice(null); setDraft(own.id, draft) }}
                onSaved={now => {
                  setDraft(now.id, null)
                  onList({ ...list, own: list.own.map(one => (one.id === now.id ? now : one)).sort((a, b) => a.name.localeCompare(b.name, locale)) })
                  setNotice({ saved: now.id })
                  again()
                }}
                onReadAgain={onReadAgain}
                onCopy={copy}
                onDelete={() => onOpen({ kind: 'delete' })}
              />
            ) : role.kind === 'builtIn' && <BuiltInCard key={role.id} role={role} isMapOn={isMapOn} onCopy={copy} />}
          </div>
          <div className="flex min-w-0 flex-col gap-4 @3xl:col-span-2 @4xl:col-span-1">
            <HoldersCard key={role.id} orgId={org.orgId} orgSlug={org.slug} role={role} mine={list.mine} readAgain={readAgain} onGive={() => onOpen({ kind: 'give' })} onTake={holder => onOpen({ kind: 'take', holder })} onPerson={setPerson} onFirst={setFirst} />
            <PersonCard key={(person ?? first)?.userId ?? ''} orgId={org.orgId} person={person ?? first} readAgain={readAgain} onPerson={setPerson} />
          </div>
        </div>
      </div>
      {open?.kind === 'new' && (
        <NewRoleDialog orgId={org.orgId} isMapOn={isMapOn} list={list} from={open.from} onClose={() => onOpen(null)} onMade={made => {
          onList({ ...list, own: [...list.own, made].sort((a, b) => a.name.localeCompare(b.name, locale)) })
          show(made.id)
          done(t('web.roles.new.made', { role: apart(made.name) }))
        }} />
      )}
      {open?.kind === 'give' && own && <GiveDialog orgId={org.orgId} role={own} onReadAgain={again} onClose={() => onOpen(null)} onGiven={(given, to) => done(to.length === 1 ? t('web.roles.give.doneOne', { role: apart(own.name), name: apart(holderName(to[0]!) || t('web.settings.members.unnamed')) }) : t('web.roles.give.done', { role: apart(own.name), count: given }))} />}
      {open?.kind === 'take' && own && <TakeDialog orgId={org.orgId} role={own} holder={open.holder} onGone={again} onClose={() => onOpen(null)} onDone={() => done(t('web.roles.take.done', { role: apart(own.name), name: apart(holderName(open.holder) || t('web.settings.members.unnamed')) }), 'atTheWords')} />}
      {open?.kind === 'delete' && own && (
        <DeleteDialog orgId={org.orgId} list={list} role={own} onReadAgain={onReadAgain} onClose={() => onOpen(null)} onDone={() => {
          setDraft(own.id, null)
          show(null, true)
          onList({ ...list, own: list.own.filter(one => one.id !== own.id) })
          done(t('web.roles.delete.done', { role: apart(own.name) }), 'atTheWords')
        }} />
      )}
    </>
  )
}

/** The roles to choose from: a list beside the role, on a narrow screen one field above it. */
function RoleList({ list, shown, drafts, onShow }: { list: OwnRoleList; shown: ShownRole; drafts: readonly string[]; onShow(id: string): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const id = useId()
  const [search, setSearch] = useState('')
  const own = list.own.filter(role => matches(role.name, search))
  const line = (roleId: string, name: { children: string; title?: string; dir?: 'auto' }, people: number) => {
    const isShown = shown.id === roleId
    return (
      <li key={roleId}>
        <a
          href={`${settingsPath(org.slug, 'roles')}?${ROLE_QUERY}=${encodeURIComponent(roleId)}`}
          onClick={(event) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onShow(roleId)
          }}
          aria-current={isShown ? 'true' : undefined}
          className={`flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-label-sm ${isShown ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-fill-hover'}`}
          data-role-link={roleId}
        >
          <span className="min-w-0 wrap-anywhere" {...name} />
          <span className="flex shrink-0 items-center gap-1.5">
            {drafts.includes(roleId) && <span className="size-1.5 rounded-full bg-accent-solid" data-role-unsaved=""><span className="sr-only">{t('web.roles.list.unsaved')}</span></span>}
            <span className={`text-caption tabular-nums ${isShown ? '' : 'text-secondary'}`} aria-hidden="true">{formatNumber(people, { locale })}</span>
            <span className="sr-only">{t('web.roles.held.people', { count: people, number: formatNumber(people, { locale }) })}</span>
          </span>
        </a>
      </li>
    )
  }
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5 @3xl:hidden">
        <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('web.roles.list.choose')}</label>
        <select id={`${id}-role`} value={shown.id} onChange={event => onShow(event.target.value)} className={SELECT} data-role-choose="">
          <optgroup label={t('web.roles.list.builtIn')}>{list.builtIn.map(role => <option key={role.id} value={role.id}>{t(BUILT_IN_WORDS[role.id].name)}</option>)}</optgroup>
          {list.own.length > 0 && <optgroup label={t('web.roles.list.own')}>{list.own.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}</optgroup>}
        </select>
      </div>
      <nav aria-label={t('web.roles.title')} className="hidden min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-3 shadow-lift-1 @3xl:flex" data-role-list="">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="px-2.5 py-1 text-caption font-semibold text-secondary">{t('web.roles.list.builtIn')}</h2>
          <ul className="flex flex-col gap-0.5">{list.builtIn.map(role => line(role.id, { children: t(BUILT_IN_WORDS[role.id].name) }, role.people))}</ul>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="px-2.5 py-1 text-caption font-semibold text-secondary">{t('web.roles.list.own')}</h2>
          {(list.own.length > SEARCH_FROM || search !== '') && <ListSearch label={t('web.roles.list.search')} value={search} onChange={setSearch} />}
          {list.own.length === 0 && <p className="px-2.5 py-1 text-label-sm text-secondary" data-roles-none="">{t('web.roles.list.none')}</p>}
          {list.own.length > 0 && own.length === 0 && <p className="px-2.5 py-1 text-label-sm text-secondary" role="status">{t('web.roles.list.nothingFound')}</p>}
          <ul className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">{own.map(role => line(role.id, nameProps(role.name), role.holders.reach))}</ul>
        </div>
      </nav>
    </>
  )
}
