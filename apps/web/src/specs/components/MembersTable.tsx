/**
 * The Members tab of a project's settings (SPC-16 step 5). Everyone who can see the project sees its members and
 * their roles; people allowed `members.manage` (project owners and admins) change roles, remove people and add
 * people of the organisation with the type-ahead; only an owner gives or takes the owner role. The only owner keeps the
 * role, and their row says why. When two owners step down at the same moment, the server keeps one: 409 `last_owner`,
 * shown as its sentence, and nothing changes.
 *
 * Organisation owners and admins (at least Admin on every project) and the view-only role (at most Viewer) are
 * labelled, since their project role follows from the organisation (SPC-01). "Invite someone who is not in the
 * organisation yet" links to WEB-07's Members page with `#invite`, for organisation owners and admins only.
 *
 * SGN-9 (while `specs.handover` is on): **Pass on** gives what somebody looks after in the project to other people,
 * and what nobody looks after since somebody left shows above the table. SGN-8 (while `specs.deputies` is on): they also
 * see who stands in for whom in the project, and set a deputy there for somebody who cannot do it themselves.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { DELETION_GRACE_DAYS, type Member, type SpecProjectDetail, type SpecProjectMember, type SpecsRole } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { usePagedList } from '../../settings/components/use-paged-list'
import { formatDate } from '../../settings/format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { holdsWords } from '../../shell/find-words'
import { useSession } from '../../shell/session'
import { useFlag } from '../../shell/flags'
import { DeputiesBlock } from '../deputies/DeputiesBlock'
import { DEPUTIES_FLAG } from '../deputies/model'
import { LeftBehindBlock, LeftBehindPanel, useLeftBehind } from '../handover/LeftBehind'
import { HANDOVER_FLAG } from '../handover/model'
import { PassOnDialog } from '../handover/PassOnDialog'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WhoLeaves } from '../knowledge/private/WhoLeaves'
import { loadOrgPeople, matchPeople, nobodyToChoose, personLabel, type OrgPeople } from '../org-people'
import { inOrderOfNames } from '../people-order'
import { orgMembersInvitePath } from '../paths'
import { addableRoles, canInviteToOrg, isOnlyOwner, memberControls, membersDescription, onlyViews, orgRoleNote, projectAllows, type OrgRoleNote } from '../permissions'
import { codeOf } from '../../shell/errors'
import { specsProblem, unlessGone, type SpecsProblem } from '../specs-errors'
import { SEARCH_FROM } from './ListSearch'
import { ROLE_KEYS, ShellLink, SpecsProblemNotice } from './parts'
import { NobodyToChoose } from './PersonPicker'
import { changedAccess } from './SavedMeanwhile'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from './ProjectSettingsParts'
import { RoleHelp, RoleSelect } from './RoleSelect'

const ORG_NOTE_KEYS: Record<Exclude<OrgRoleNote, null>, string> = {
  orgOwner: 'specs.members.orgOwner',
  orgAdmin: 'specs.members.orgAdmin',
  orgOwnRole: 'specs.members.orgOwnRole',
  orgViewer: 'specs.members.orgViewer',
}

type People = { status: 'loading' } | { status: 'ready'; value: OrgPeople } | { status: 'error'; error: unknown }

export function MembersSettings({ org, project, client, onProjectChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onProjectChanged(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const manage = projectAllows(project, 'members.manage')
  /** The one person of a personal space is its Owner: no other role helps them, and nobody else would be left. */
  const isFixed = (member: SpecProjectMember) => org.personal && member.role === 'owner'
  const [members, memberList] = usePagedList<SpecProjectMember>(`members:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
  )
  // Everybody, a page after the other: the search finds each of them, and who is here already is not offered as somebody to add
  const isMoreToRead = members.status === 'ready' && members.hasMore && !members.loadingMore && members.error === null
  useEffect(() => {
    if (isMoreToRead) void memberList.loadMore()
  }, [isMoreToRead, memberList])
  const [people, setPeople] = useState<People>({ status: 'loading' })
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [removing, setRemoving] = useState<SpecProjectMember | null>(null)
  /** Nobody else is in the organisation: nothing can be given to anybody, and nobody can stand in. */
  const isAlone = people.status === 'ready' && nobodyToChoose(people.value, new Set([userId])) === 'alone'
  const mayPassOn = useFlag(HANDOVER_FLAG, org.orgId) && manage && !org.personal
  const left = useLeftBehind(client, org.orgId, project.id, mayPassOn)
  const [passing, setPassing] = useState<SpecProjectMember | null>(null)
  const deputies = useFlag(DEPUTIES_FLAG, org.orgId) && manage && !org.personal
  // What a deputy may do follows from their role here, so each change of a role reads the deputies again
  const [roleChanges, setRoleChanges] = useState(0)
  useChangedSettings(org.orgId, project.id, ['specs.member.', 'specs.handover.'], () => {
    void memberList.refresh()
    left.refresh()
    setRoleChanges(count => count + 1)
  })

  // The organisation's people: their organisation role (the labels) and the type-ahead
  useEffect(() => {
    let cancelled = false
    setPeople({ status: 'loading' })
    loadOrgPeople(client, org.orgId).then(
      value => { if (!cancelled) setPeople({ status: 'ready', value }) },
      error => { if (!cancelled) setPeople({ status: 'error', error }) },
    )
    return () => {
      cancelled = true
    }
  }, [client, org.orgId])

  const orgRoles = useMemo(() => new Map((people.status === 'ready' ? people.value.people : []).map(p => [p.userId, p])), [people])
  const unnamed = t('specs.members.unnamed')
  /** What the server refuses (`last_owner`) is not offered, once everybody is read: with fewer it could be another one. */
  const isLastOwner = (m: SpecProjectMember) => members.status === 'ready' && !members.hasMore && isOnlyOwner(m, members.items, userOf => orgRoles.get(userOf))
  const nameOf = (m: Pick<SpecProjectMember, 'userId' | 'displayName'>) => m.displayName || orgRoles.get(m.userId)?.email || unnamed
  /** Somebody was taken out of the project, whichever way. */
  function gone(member: SpecProjectMember) {
    memberList.update(items => items.filter(m => m.userId !== member.userId))
    setRoleChanges(count => count + 1)
    setProblem(null)
    setNotice(t('specs.members.removed', { name: nameOf(member) }))
    if (member.userId === userId) onProjectChanged()
  }
  /** SEC-013: two people can look alike by name ("Adam" and "Аdam"), so the question names the address too. */
  const removeTitleOf = (m: Pick<SpecProjectMember, 'userId' | 'displayName'>) => {
    const email = orgRoles.get(m.userId)?.email
    return m.displayName && email ? t('specs.members.removeTitleEmail', { name: m.displayName, email }) : t('specs.members.removeTitle', { name: nameOf(m) })
  }
  const locale = i18n.language || 'en'

  function refused(error: unknown, name: string) {
    const isChanged = codeOf(error) === 'version_conflict'
    const found = isChanged ? changedAccess(name) : specsProblem(error)
    setProblem(found)
    setNotice(null)
    if (found.notAllowed) onProjectChanged()
    if (found.gone || isChanged || codeOf(error) === 'last_owner') void memberList.refresh()
  }

  /** What happened, and that somebody with the organisation's view-only role still only looks at the project. */
  function roleNotice(key: string, name: string, member: SpecProjectMember): string {
    const said = t(key, { name, role: t(ROLE_KEYS[member.role]) })
    return onlyViews(orgRoles.get(member.userId), member.role) ? `${said} ${t('specs.members.onlyViews')}` : said
  }

  async function changeRole(member: SpecProjectMember, role: SpecsRole) {
    if (role === member.role || changing) return
    setChanging(member.userId)
    setProblem(null)
    setNotice(null)
    try {
      const updated = await client.call('specs.members.put', { params: { orgId: org.orgId, projectId: project.id, userId: member.userId }, body: { role, was: member.role } })
      memberList.update(items => items.map(m => (m.userId === updated.userId ? updated : m)))
      setRoleChanges(count => count + 1)
      // what a lower role does not let them look after any more has nobody now
      left.refresh()
      setNotice(roleNotice('specs.members.roleChanged', nameOf(member), updated))
      // The person's own role: the project's `allowed` changes with it
      if (member.userId === userId) onProjectChanged()
    } catch (error) {
      refused(error, nameOf(member))
    } finally {
      setChanging(null)
    }
  }

  const columns: SettingsColumn<SpecProjectMember>[] = [
    {
      key: 'name',
      header: t('specs.members.columnName'),
      cell: (m) => {
        const note = orgRoleNote(orgRoles.get(m.userId))
        const email = orgRoles.get(m.userId)?.email
        return (
          <div className="flex min-w-0 flex-col">
            <span className="break-words font-medium" data-member-name="">
              <span dir="auto">{nameOf(m)}</span>
              {m.userId === userId && <span className="font-normal text-foreground/70"> {t('specs.members.you')}</span>}
            </span>
            {email && email !== nameOf(m) && <span className="break-all text-foreground/70">{email}</span>}
            {m.accountDeleted && <span className="text-foreground/70" data-member-account-deleted="">{t('web.settings.members.accountDeleted', { days: DELETION_GRACE_DAYS })}</span>}
            {note && <span className="text-foreground/70" data-org-note={note}>{t(ORG_NOTE_KEYS[note])}</span>}
          </div>
        )
      },
    },
    {
      key: 'role',
      header: t('specs.members.columnRole'),
      cell: (m) => {
        const controls = memberControls(project, m)
        if (controls.roleOptions.length === 0 || isFixed(m) || m.accountDeleted) return <span data-member-role={m.role}>{t(ROLE_KEYS[m.role])}</span>
        if (isLastOwner(m)) {
          return (
            <span className="flex min-w-0 flex-col">
              <span data-member-role={m.role}>{t(ROLE_KEYS[m.role])}</span>
              <span className="text-foreground/70" data-only-owner="">{t('specs.members.onlyOwner')}</span>
            </span>
          )
        }
        return (
          <div className="flex min-w-0 flex-col gap-1">
            <span aria-hidden="true" className="hidden text-muted-foreground @max-[34rem]:block">{t('specs.members.columnRole')}</span>
            <RoleSelect
              value={m.role}
              options={controls.roleOptions}
              label={t('specs.members.roleOf', { name: nameOf(m) })}
              disabled={changing !== null}
              onChange={role => void changeRole(m, role)}
            />
          </div>
        )
      },
    },
    { key: 'added', header: t('specs.members.columnAdded'), wideOnly: true, cell: m => formatDate(m.addedAt, locale) ?? '' },
    {
      key: 'actions',
      header: <span className="sr-only">{t('specs.members.columnActions')}</span>,
      className: 'text-right',
      cell: (m) => {
        const canRemove = memberControls(project, m).canRemove && !isFixed(m) && !isLastOwner(m)
        const canPassOn = mayPassOn && !isAlone
        if (!canRemove && !canPassOn) return null
        return (
          <span className="inline-flex flex-wrap justify-end gap-2">
            {canPassOn && (
              <SecondaryButton onClick={() => setPassing(m)} aria-label={t('specs.handover.passOnOf', { name: nameOf(m) })} data-pass-on="">
                {t('specs.handover.passOn')}
              </SecondaryButton>
            )}
            {canRemove && (
              <SecondaryButton onClick={() => setRemoving(m)} aria-label={t('specs.members.removeOf', { name: nameOf(m) })}>
                {t('specs.members.remove')}
              </SecondaryButton>
            )}
          </span>
        )
      },
    },
  ]

  // once there, it stays: somebody who is taken out while words are looked for does not take the field away
  const [hasSearch, setHasSearch] = useState(false)
  useEffect(() => {
    if (members.items.length >= SEARCH_FROM) setHasSearch(true)
  }, [members.items.length])
  // whoever looks for one of fifty knows the name, not when they came (that is a column)
  const byName = useMemo(() => ({ ...members, items: inOrderOfNames(members.items) }), [members])
  const memberIds = useMemo(() => new Set(members.items.map(m => m.userId)), [members.items])

  return (
    <div className="flex min-w-0 flex-col gap-5" data-members-settings="">
      <ProjectSettingsHeading title={t('specs.members.title')} description={t(membersDescription(project.kind, manage))} />
      {!org.personal && <RoleHelp />}
      {notice && <Notice tone="info">{notice}</Notice>}
      <SpecsProblemNotice problem={problem} />
      {manage && !org.personal && (
        <AddMember
          people={people}
          exclude={memberIds}
          roles={addableRoles(project)}
          onAdd={async (person, role) => {
            setProblem(null)
            setNotice(null)
            try {
              const added = await client.call('specs.members.put', { params: { orgId: org.orgId, projectId: project.id, userId: person.userId }, body: { role, was: null } })
              memberList.update(items => [...items.filter(m => m.userId !== added.userId), added])
              setRoleChanges(count => count + 1)
              // who comes back has again what nobody took meanwhile
              left.refresh()
              setNotice(roleNotice('specs.members.added', personLabel(person, unnamed), added))
              return true
            } catch (error) {
              refused(error, personLabel(person, unnamed))
              return false
            }
          }}
        />
      )}
      {canInviteToOrg(org) && !org.personal && (
        <p className="text-label-sm">
          <ShellLink href={orgMembersInvitePath(org.slug)} className="font-medium text-accent underline underline-offset-4" data-invite-link="">{t('specs.members.invite')}</ShellLink>
        </p>
      )}
      <LeftBehindBlock client={client} orgId={org.orgId} project={project} left={left} mayPassOn={mayPassOn} frame={list => <LeftBehindPanel className={PROJECT_SETTINGS_SECTION}>{list}</LeftBehindPanel>} />
      <SettingsTable
        name="project-members"
        caption={t('specs.members.caption', { project: project.name })}
        columns={columns}
        snapshot={byName}
        rowKey={m => m.userId}
        rowLabel={m => `${nameOf(m)}, ${t(ROLE_KEYS[m.role])}`}
        emptyText={t('specs.members.empty')}
        {...(hasSearch ? { filter: { label: t('specs.members.search'), match: (m: SpecProjectMember, text: string) => holdsWords(text, nameOf(m), orgRoles.get(m.userId)?.email ?? '', t(ROLE_KEYS[m.role])) } } : {})}
        onLoadMore={() => void memberList.loadMore()}
        onRetry={() => void (members.status === 'error' ? memberList.load() : memberList.loadMore())}
      />
      {deputies && session && (
        <section aria-labelledby={`${id}-deputies`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`} data-project-deputies="">
          <h3 id={`${id}-deputies`} className="text-label font-semibold">{t('specs.deputies.title')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.deputies.descriptionProject')}</p>
          <DeputiesBlock client={client} orgId={org.orgId} me={{ userId, displayName: session.user.displayName }} scope={{ kind: 'project', project }} roleChanges={roleChanges} isAlone={isAlone} />
        </section>
      )}
      {passing && (
        <PassOnDialog client={client} orgId={org.orgId} project={project} from={passing.userId} name={nameOf(passing)} mode="pass" onClose={() => setPassing(null)} onDone={left.refresh} />
      )}
      {removing && mayPassOn && (
        <PassOnDialog
          client={client}
          orgId={org.orgId}
          project={project}
          from={removing.userId}
          name={nameOf(removing)}
          mode="remove"
          title={removeTitleOf(removing)}
          describe={error => specsProblem(error)}
          isMe={removing.userId === userId}
          onClose={() => setRemoving(null)}
          onDone={result => {
            // what stayed is passed on in the same dialog, of somebody who is gone by then
            if (result.removed) gone(removing)
            left.refresh()
          }}
        />
      )}
      {removing && !mayPassOn && (
        <ConfirmDialog
          name="remove-project-member"
          danger
          title={removeTitleOf(removing)}
          description={
            <>
              <p>{t('specs.members.removeDescription')}</p>
              <WhoLeaves isMe={removing.userId === userId} />
            </>
          }
          confirmLabel={t('specs.members.remove')}
          busyLabel={t('specs.members.removing')}
          describe={error => specsProblem(error)}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const member = removing
            await unlessGone(client.call('specs.members.remove', { params: { orgId: org.orgId, projectId: project.id, userId: member.userId } }))
            gone(member)
            setRemoving(null)
          }}
        />
      )}
    </div>
  )
}

/** Add a person of the organisation: a type-ahead of names (a combobox with a list box), a role, Add. */
export function AddMember({ people, exclude, roles, onAdd }: { people: People; exclude: ReadonlySet<string>; roles: readonly SpecsRole[]; onAdd(person: Member, role: SpecsRole): Promise<boolean> }) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [chosen, setChosen] = useState<Member | null>(null)
  const [role, setRole] = useState<SpecsRole>(roles.includes('editor') ? 'editor' : roles[roles.length - 1] ?? 'viewer')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const unnamed = t('specs.members.unnamed')
  const matches = useMemo(() => matchPeople(people.status === 'ready' ? people.value.people : [], exclude, query), [people, exclude, query])
  const nobody = people.status === 'ready' && chosen === null ? nobodyToChoose(people.value, exclude) : null
  const expanded = open && query.trim() !== '' && chosen === null

  function choose(person: Member) {
    setChosen(person)
    setQuery(personLabel(person, unnamed))
    setOpen(false)
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const count = matches.shown.length
      if (count > 0) setActive(index => (event.key === 'ArrowDown' ? Math.min(count - 1, index + 1) : Math.max(0, index - 1)))
    } else if (event.key === 'Enter' && expanded) {
      event.preventDefault()
      const person = matches.shown[active]
      if (person) choose(person)
    } else if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      setOpen(false)
    }
  }

  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, expanded, active)
  const activeId = expanded && matches.shown[active] ? `${id}-option-${matches.shown[active]!.userId}` : undefined
  return (
    <form
      className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}
      aria-labelledby={`${id}-title`}
      data-add-member=""
      onSubmit={async (event) => {
        event.preventDefault()
        if (!chosen || busy) return
        setBusy(true)
        const added = await onAdd(chosen, role)
        setBusy(false)
        if (added) {
          setChosen(null)
          setQuery('')
          focusSoon(() => input.current)
        }
      }}
    >
      <h3 id={`${id}-title`} className="text-label font-medium">{t('specs.members.addTitle')}</h3>
      <div className="flex flex-col gap-3 @lg:grid @lg:grid-cols-[minmax(0,1fr)_auto_auto] @lg:gap-y-1.5">
        <div className="relative flex min-w-0 flex-col gap-1.5 @lg:col-start-1 @lg:row-span-4 @lg:row-start-1 @lg:grid @lg:grid-rows-subgrid">
          <label htmlFor={`${id}-person`} className="text-label-sm font-medium">{t('specs.members.person')}</label>
          <input
            ref={input}
            id={`${id}-person`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={`${id}-listbox`}
            aria-activedescendant={activeId}
            aria-describedby={`${id}-person-hint`}
            autoComplete="off"
            spellCheck={false}
            value={query}
            disabled={busy || people.status !== 'ready'}
            onChange={(event) => {
              setQuery(event.target.value)
              setChosen(null)
              setOpen(true)
              setActive(0)
            }}
            enterKeyHint="done"
            onKeyDown={onKey}
            onBlur={() => setOpen(false)}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-person-input=""
          />
          <p id={`${id}-person-hint`} className="text-label-sm text-foreground/70" data-answer-waits={people.status === 'loading' ? '' : undefined}>
            {people.status === 'loading' ? t('specs.members.peopleLoading') : people.status === 'error' ? t('specs.members.peopleFailed') : nobody ? <NobodyToChoose why={nobody} noLink /> : t('specs.members.personHint')}
          </p>
          <ul
            ref={list}
            id={`${id}-listbox`}
            role="listbox"
            aria-label={t('specs.members.matches')}
            hidden={!expanded || matches.shown.length === 0}
            className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-background py-1 shadow-modal-small"
          >
            {matches.shown.map((person, index) => (
              <li
                key={person.userId}
                id={`${id}-option-${person.userId}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
                className={`cursor-pointer px-3 py-1.5 text-label-sm ${index === active ? 'bg-foreground/[0.08]' : ''}`}
                data-person-option={person.userId}
              >
                <span className="font-medium">{personLabel(person, unnamed)}</span>
                {person.email && person.displayName && <span className="text-foreground/70"> · {person.email}</span>}
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="text-label-sm text-foreground/70" data-person-matches="">
            {expanded && matches.leftOut ? t('specs.members.alreadyMember', { name: personLabel(matches.leftOut, unnamed) }) : expanded && matches.shown.length === 0 ? t('specs.members.noMatch') : expanded && matches.more ? t('specs.members.typeMore') : ''}
          </p>
        </div>
        <div className="flex flex-col gap-1.5 @lg:col-start-2 @lg:row-span-2 @lg:row-start-1 @lg:grid @lg:grid-rows-subgrid">
          <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('specs.members.role')}</label>
          <RoleSelect id={`${id}-role`} value={role} options={roles} onChange={setRole} label={t('specs.members.role')} disabled={busy} />
        </div>
        <PrimaryButton type="submit" className="@lg:col-start-3 @lg:row-start-2" disabled={!chosen || busy} aria-disabled={!chosen || busy} data-add-member-button="">
          {busy ? t('specs.members.adding') : t('specs.members.add')}
        </PrimaryButton>
      </div>
      {people.status === 'ready' && people.value.truncated && <p className="text-label-sm text-foreground/70">{t('specs.members.truncated')}</p>}
      {people.status === 'error' && <SpecsProblemNotice problem={specsProblem(people.error)} />}
    </form>
  )
}
