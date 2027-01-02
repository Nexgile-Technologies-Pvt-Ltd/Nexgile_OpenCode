/**
 * `/o/<slug>/settings/members` (WEB-07 step 3): every member sees who is in the organisation; owners and admins change
 * roles, remove people, invite, and resend or revoke pending invitations; a person's own row offers Leave. The rules
 * of each row's controls and the words of each refusal are in `members-model.ts`.
 *
 * - The search and the role filter ask the server, so they find people beyond the pages shown. While it answers, the
 *   rows of the last answer that match stay, so the table does not flash.
 * - `#invite` in the address shows "Invite people" in place of the tables (`../invite/InvitePeople.tsx`; SPC-16 and the
 *   setup steps link there).
 * - Both tables are read again every 20 seconds while the tab is shown and when the person comes back to it, so an
 *   accepted invitation shows without a reload.
 * - People with an address at a verified domain who ask to be let in stand above the members while there are any
 *   (`JoinRequests.tsx`).
 * - An invitation's link is shown only to the inviter, once, and copied from there; it is never stored.
 * - SGN-9 (while `specs.handover` is on): Remove first lists what the person looks after and passes it on with it, and
 *   **Pass on** does that for somebody who stays. A card shows what nobody looks after since somebody left, and one the
 *   connections the person was asked to look after.
 * - SGN-10 (while `specs.project_guests` is on): owners and admins set the last day of a membership (`LastDayDialog.tsx`).
 * - Owners and admins give a member rights on top of the role (`MemberRightsDialog.tsx`): an auditor reads the audit log, and while
 *   Studio is on, a Studio approver approves there.
 * - SEE-5 (while `studio.gaps.org` is on): in place of the members and the invitations, whoever may change roles sees one list of both with what each one
 *   uses, change several at once, save it as a file and open the page of one person (`people/PeopleList.tsx`). What one row can do is the same.
 * - SGN-8 (while `specs.deputies` is on): owners and admins see who stands in for whom, and set a deputy for somebody
 *   who cannot do it themselves; everybody's own are in their account.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, ChevronDown, Eye, Forward, KeyRound, LogOut, Mail, MailOpen, MailPlus, MailX, Plug, SearchX, ShieldCheck, UserMinus, UserPlus, UserRoundX, Users } from 'lucide-react'
import { DELETION_GRACE_DAYS, ORG_ROLES, memberAllows, type InvitationSummary, type JoinRequest, type Member, type OrgRole, type PassOnResult, type PersonLine, type RoleRequest } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { accountInitials } from '../../cloud/agents/new-workspace'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ROLES_FLAG } from '../../roles/model'
import { PersonRightsDialog } from '../../roles/PersonRights'
import { nameProps } from '../../shell/display'
import { wasMaybeDone } from '../../shell/errors'
import { useFlag, useFlagOffByDefault, useProductFlags, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { sessionStore, useSession } from '../../shell/session'
import { lastDay } from '../../guest/model'
import { DeputiesBlock, DeputiesCard } from '../../specs/deputies/DeputiesBlock'
import { DEPUTIES_FLAG } from '../../specs/deputies/model'
import { HandoverRequestsList, useHandoverRequests } from '../../specs/handover/HandoverRequests'
import { LeftBehindBlock, useLeftBehind } from '../../specs/handover/LeftBehind'
import { HANDOVER_FLAG, resultLines } from '../../specs/handover/model'
import { PassOnDialog } from '../../specs/handover/PassOnDialog'
import { PROJECT_GUESTS_FLAG } from '../../specs/guests/model'
import { WhoLeaves } from '../../specs/knowledge/private/WhoLeaves'
import { allMembers } from '../all-members'
import { namesToldApart } from '../../specs/people-order'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LeaveOrgDialog } from '../components/LeaveOrgDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListCount, ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useSettled } from '../components/use-settled'
import { formatDate } from '../format'
import { InvitePeople } from '../invite/InvitePeople'
import { settingsPath } from '../registry'
import { JoinRequests } from './JoinRequests'
import { RoleRequests } from './RoleRequests'
import { LastDayDialog } from './LastDayDialog'
import { MemberLeftovers, MemberLeftoversPanel } from './MemberLeftovers'
import { MemberRightsDialog } from './MemberRightsDialog'
import { canInvite, extraRightsFor, inviterName, matchingMembers, mayEndMembership, mayGiveRights, mayPassOnThings, maySeeRightsOf, memberRowControls, membersProblem, MEMBERS_REFRESH_MS, MEMBERS_SEARCH_MAX, MEMBERS_SEARCH_WAIT_MS, sortInvitations, removeProblem, type ExtraRight, type MembersProblem } from './members-model'

import { personOf, searchOfPerson } from './people/asked'
import { PeopleList, type PeopleChange } from './people/PeopleList'
import { PersonPage } from './people/PersonPage'
import type { RowAction } from './people/RowMenu'
import { SavePeople, type ShownPeople } from './people/SavePeople'

const INVITE_HASH = '#invite'
/** The page that was open when somebody pressed "Invite" in its Share (QAL-1). */
const SHOW = 'show'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const shownFirst = (): string | undefined => {
  const id = new URLSearchParams(window.location.search).get(SHOW)
  return id && UUID.test(id) ? id.toLowerCase() : undefined
}

const RIGHT_NAMES: Record<ExtraRight, string> = { studioApprover: 'web.settings.members.rights.studio.is', auditor: 'web.settings.members.rights.auditor.is' }

const ROLE_TONES: Record<OrgRole, string> = {
  owner: 'bg-accent-tint text-accent',
  admin: 'bg-info-tint text-info',
  editor: 'bg-success-tint text-success',
  viewer: 'bg-fill-selected text-secondary',
}

// Keep native table navigation and stack each row's controls below the identity on small screens.
const TABLE_LAYOUT = [
  '[&_thead]:bg-sunken [&_th]:py-2.5 [&_tbody_tr:hover]:bg-fill-hover lg:[&_td]:py-3',
  'max-lg:[&_thead]:sr-only max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-[auto_minmax(0,1fr)]',
  'max-lg:[&_tbody_tr]:items-center max-lg:[&_tbody_tr]:p-3 max-lg:[&_td]:px-0 max-lg:[&_td]:py-1',
  'max-lg:[&_td:first-child]:col-span-full max-lg:[&_td:first-child]:pb-2',
  // A role with extra rights takes a line of its own, and so do the actions after it
  'max-lg:[&_td:has(.member-rights)]:col-span-full max-lg:[&_td:has(.member-rights)~td]:col-span-full',
].join(' ')

type Dialog =
  | { kind: 'remove'; member: Member }
  | { kind: 'leftovers'; member: Member }
  | { kind: 'pass-on'; member: Member }
  | { kind: 'last-day'; member: Member }
  | { kind: 'rights'; member: Member; offered: ExtraRight[] }
  | { kind: 'may-do'; member: Member }
  | { kind: 'leave' }
  | { kind: 'revoke'; invitation: InvitationSummary }
  | { kind: 'link'; email: string; acceptUrl: string; emailed: boolean }

export default function MembersPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const inviter = canInvite(org)
  const handover = useFlag(HANDOVER_FLAG, org.orgId)
  const mayPassOn = handover && mayPassOnThings(org)
  const left = useLeftBehind(platform, org.orgId, null, mayPassOn)
  const requests = useHandoverRequests(platform, org.orgId)
  const lastDays = useFlag(PROJECT_GUESTS_FLAG, org.orgId) && !org.personal
  const deputies = useFlag(DEPUTIES_FLAG, org.orgId) && mayPassOnThings(org)
  const { studioOn } = useProductFlags(org.orgId)
  const ownRolesOn = useSetFlag(ROLES_FLAG, org.orgId) && !org.personal
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<OrgRole | ''>('')
  const [atInvite, setAtInvite] = useState(() => window.location.hash === INVITE_HASH)
  const givesRoles = memberAllows(org, 'member.role.update') && !org.personal
  // SEE-5: one list with what each one uses, for owners, admins and whoever else may change roles. Who may only invite has the lists of before
  const large = useFlagOffByDefault('studio.gaps.org', org.orgId)
  const wide = givesRoles ? large : 'off'
  const address = useShellSearch()
  const [shownPeople, setShownPeople] = useState<ShownPeople | null>(null)
  const onShown = useCallback((asked: ShownPeople['asked'], columns: ShownPeople['columns']) => setShownPeople({ asked, columns }), [])
  const [changed, setChanged] = useState<PeopleChange>({ at: 0 })
  /** The list with what each one uses is read again; what is known already stands there at once. */
  const tellPeople = (what: Omit<PeopleChange, 'at'> = {}) => setChanged(({ at }) => ({ at: at + 1, ...what }))

  const search = useSettled(query.trim().slice(0, MEMBERS_SEARCH_MAX), MEMBERS_SEARCH_WAIT_MS)
  const [members, memberList] = usePagedList<Member>(`members:${org.orgId}:${roleFilter}:${search}:${wide === 'off'}`, cursor =>
    platform.call('orgs.members.list', { params: { orgId: org.orgId }, query: { limit: wide === 'off' ? 50 : 2, ...(search ? { q: search } : {}), ...(roleFilter ? { role: roleFilter } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const listsInvitations = inviter && wide === 'off'
  const lastAnswer = useRef<{ orgId: string; members: typeof members } | null>(null)
  if (members.status === 'ready') lastAnswer.current = { orgId: org.orgId, members }
  const [invitations, invitationList] = usePagedList<InvitationSummary>(`invitations:${org.orgId}:${listsInvitations}`, cursor =>
    listsInvitations ? platform.call('orgs.invitations.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )

  const deciding = inviter && !org.personal
  const [joinRequests, joinRequestList] = usePagedList<JoinRequest>(`join-requests:${org.orgId}:${deciding}`, cursor =>
    deciding ? platform.call('orgs.joinRequests.list', { params: { orgId: org.orgId }, query: { limit: 25, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )

  const [roleRequests, roleRequestList] = usePagedList<RoleRequest>(`role-requests:${org.orgId}:${givesRoles}`, cursor =>
    givesRoles ? platform.call('orgs.roleRequests.list', { params: { orgId: org.orgId }, query: { limit: 25, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )

  // Who sent an invitation may be on no page read so far, or not match the search: then everybody is read, once
  const [everybody, setEverybody] = useState<{ orgId: string; people: Member[] } | null>(null)
  const inviters = everybody?.orgId === org.orgId
    ? { people: [...members.items, ...everybody.people], complete: true }
    : { people: members.items, complete: members.status === 'ready' && !members.hasMore && !search && !roleFilter }
  // `allMembers` has told them apart; before it was read, those of the pages read so far are
  const apartNames = useMemo(() => (everybody?.orgId === org.orgId ? new Map(everybody.people.flatMap(p => (p.displayName ? [[p.userId, p.displayName] as const] : []))) : namesToldApart(members.items)), [everybody, members.items, org.orgId])
  const unknownInviter = !inviters.complete && members.status === 'ready' && invitations.items.some(i => inviterName(i.invitedBy, inviters.people) === null)
  useEffect(() => {
    if (!unknownInviter) return
    let live = true
    allMembers(org.orgId).then(people => live && setEverybody({ orgId: org.orgId, people }), () => {})
    return () => {
      live = false
    }
  }, [org.orgId, unknownInviter])

  usePeriodicRefresh(() => {
    void memberList.refresh()
    left.refresh()
    requests.refresh()
    if (listsInvitations) void invitationList.refresh()
    if (deciding) void joinRequestList.refresh()
    if (givesRoles) void roleRequestList.refresh()
  }, MEMBERS_REFRESH_MS)

  // A link to `#invite` while the page is open is no route change; Back leads out of it again
  useEffect(() => {
    const onHash = () => setAtInvite(window.location.hash === INVITE_HASH)
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onHash)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('popstate', onHash)
    }
  }, [])

  function openInvite() {
    setNotice(null)
    setProblem(null)
    window.location.hash = INVITE_HASH
  }
  function closeInvite() {
    const rest = new URLSearchParams(window.location.search)
    rest.delete(SHOW)
    window.history.replaceState(window.history.state, '', window.location.pathname + (rest.size > 0 ? `?${rest}` : ''))
    setAtInvite(false)
    void invitationList.refresh()
    tellPeople()
  }

  /** A refused action: its words above the tables; a 403 or 404 also reads the session or the list again. */
  function refused(error: unknown) {
    const found = membersProblem(error)
    setProblem(found)
    // without an answer nobody knows whether it was done: the list says it, and the session where it was the person's own role
    const isOpen = wasMaybeDone(error)
    if (found.notAllowed || isOpen) void sessionStore.refresh().catch(() => {})
    if (found.gone || isOpen) {
      void memberList.refresh()
      tellPeople()
    }
  }

  async function changeRole(member: Member, role: OrgRole) {
    if (role === member.role || changing) return
    setChanging(member.userId)
    setProblem(null)
    setNotice(null)
    try {
      const updated = await platform.call('orgs.members.update', { params: { orgId: org.orgId, userId: member.userId }, body: { role } })
      memberList.update(items => items.map(m => (m.userId === updated.userId ? updated : m)))
      tellPeople({ member: updated })
      setNotice(t('web.settings.members.roleChanged', { name: displayName(member), role: roleLabel(updated.role) }))
      // The person's own role: the session gives the pages they may see now
      if (member.userId === userId) await sessionStore.refresh().catch(() => {})
    } catch (error) {
      refused(error)
    } finally {
      setChanging(null)
    }
  }

  /** In the row, where the address, the role and the day stand beside it. */
  function nameInRow(member: Pick<Member, 'displayName' | 'email'>): string {
    return member.displayName || member.email || t('web.settings.members.unnamed')
  }
  /** In a question, a notice or the name of a button: two of one name are told apart. */
  function displayName(member: Pick<Member, 'userId' | 'displayName' | 'email'>): string {
    return apartNames.get(member.userId) ?? nameInRow(member)
  }

  /** SEC-013: two people can look alike by name ("Adam" and "Аdam"), so the question names the address too. */
  function removeTitle(member: Pick<Member, 'userId' | 'displayName' | 'email'>): string {
    return member.displayName && member.email
      ? t('web.settings.members.removeTitleEmail', { name: member.displayName, email: member.email })
      : t('web.settings.members.removeTitle', { name: displayName(member) })
  }

  function removed(member: Member, result?: PassOnResult) {
    memberList.update(items => items.filter(m => m.userId !== member.userId))
    tellPeople({ gone: member.userId })
    setProblem(null)
    setNotice([t('web.settings.members.removed', { name: displayName(member) }), ...(result ? resultLines(result).map(line => t(line.key, { count: line.count })) : [])].join(' '))
  }

  const resending = useRef(false)
  const locale = i18n.language || 'en'
  const searchLabel = t(inviter ? 'web.settings.members.search' : 'web.settings.members.searchName')
  const needle = query.trim()
  const waiting = members.status === 'loading' && lastAnswer.current?.orgId === org.orgId ? lastAnswer.current.members : null
  // A role changed here leaves the filtered list at once, without another request
  const shown = waiting
    ? { ...waiting, hasMore: false, items: matchingMembers(waiting.items, search, roleFilter) }
    : { ...members, items: matchingMembers(members.items, '', roleFilter) }

  function roleBadge(role: OrgRole) {
    return <span className={`inline-flex rounded-full px-3 py-1 text-label-sm font-medium ${ROLE_TONES[role]}`}>{roleLabel(role)}</span>
  }

  /** The rights the member has on top of the role, and whether somebody may change them here. */
  function rightsOf(m: Member) {
    const offered = org.personal ? [] : extraRightsFor(m, studioOn)
    return { offered, held: offered.filter(right => m[right]), may: offered.length > 0 && mayGiveRights(org) }
  }

  /** Below the role: those rights, and the way to change them. Null: nothing to show. */
  function rightsPart(m: Member, inMenu = false) {
    const { offered, held, may: mayHere } = rightsOf(m)
    const may = mayHere && !inMenu
    if (!may && held.length === 0) return null
    return (
      <>
        {held.map(right => (
          <span key={right} className="inline-flex items-center gap-1 px-2 text-label-sm font-medium text-accent" data-member-has={right}>
            <ShieldCheck className="size-3.5" aria-hidden="true" />{t(RIGHT_NAMES[right])}
          </span>
        ))}
        {may && (
          <button
            type="button"
            className="inline-flex min-h-7 items-center rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
            onClick={() => setDialog({ kind: 'rights', member: m, offered })}
            aria-label={t('web.settings.members.rights.openOf', { name: displayName(m) })}
            data-member-rights=""
          >
            {t('web.settings.members.rights.open')}
          </button>
        )}
      </>
    )
  }

  /** Below the name of a member. */
  function aboutMember(m: Member) {
    return (
      <>
        {m.email && m.displayName && <span className="block text-tertiary [overflow-wrap:anywhere]">{m.email}</span>}
        {m.accountDeleted && <span className="block text-label-sm text-secondary" data-member-account-deleted="">{t('web.settings.members.accountDeleted', { days: DELETION_GRACE_DAYS })}</span>}
        {m.endsOn && <span className="block text-label-sm text-secondary" data-member-ends={m.endsOn}>{t('web.settings.members.lastDay.until', { date: lastDay(m.endsOn, locale) })}</span>}
        {m.roleGroup && <span className="block text-label-sm text-secondary [overflow-wrap:anywhere]" data-member-role-group={m.roleGroup}>{t('web.settings.members.roleFromGroup', { group: m.roleGroup })}</span>}
      </>
    )
  }
  const itsYou = <span className="ml-2 inline-block whitespace-nowrap rounded-sm bg-sunken px-1.5 py-0.5 text-caption text-secondary">{t('web.settings.members.you')}</span>

  const seesRightsOf = (m: Member): boolean => !m.accountDeleted && ownRolesOn && maySeeRightsOf(org, userId, m)
  /** The role, to choose where somebody may, with the roles of the organisation's own and the rights on top of it. */
  function roleCell(m: Member, inMenu = false) {
    const controls = memberRowControls(org, userId, m)
    const role = controls.roleOptions.length === 0 || m.accountDeleted ? <span data-member-role={m.role}>{roleBadge(m.role)}</span> : (
      <div className={`relative inline-flex items-center rounded-full ${ROLE_TONES[m.role]}`}>
        <select
          value={m.role}
          data-member-role={m.role}
          aria-label={t('web.settings.members.roleOf', { name: displayName(m) })}
          disabled={changing !== null}
          onChange={event => void changeRole(m, event.target.value as OrgRole)}
          className="h-8 cursor-pointer appearance-none rounded-full bg-transparent pl-3 pr-8 text-label-sm font-medium hover:bg-fill-hover disabled:cursor-wait"
        >
          {controls.roleOptions.map(role => <option className="bg-floating text-foreground" key={role} value={role}>{roleLabel(role)}</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 size-3.5" />
      </div>
    )
    const own = m.accountDeleted ? [] : (m.ownRoles ?? [])
    const rights = m.accountDeleted ? null : rightsPart(m, inMenu)
    const what = !inMenu && seesRightsOf(m) && (
      <button
        type="button"
        className="inline-flex min-h-7 items-center rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
        onClick={() => setDialog({ kind: 'may-do', member: m })}
        aria-label={t('web.roles.holders.rightsOf', { name: displayName(m) })}
        data-member-may-do=""
      >
        {t('web.roles.holders.rights')}
      </button>
    )
    return rights || what || own.length > 0 ? (
      <div className="member-rights flex flex-wrap items-center gap-1 lg:flex-col lg:items-start">
        {role}
        {own.map(name => <span key={name} className="inline-flex max-w-full rounded-full border border-border px-2.5 py-0.5 text-label-sm" data-member-own-role=""><span className="min-w-0 truncate" {...nameProps(name, 40)} /></span>)}
        {rights}
        {what}
      </div>
    ) : role
  }

  const memberColumns: Column<Member>[] = [
    {
      key: 'name',
      header: t('web.settings.members.columnName'),
      cell: m => (
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">
            {accountInitials(nameInRow(m))}
          </span>
          <div className="min-w-0">
            <span className="font-medium [overflow-wrap:anywhere]" data-member-name="">
              {nameInRow(m)}
              {m.userId === userId && itsYou}
            </span>
            {aboutMember(m)}
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: t('web.settings.members.columnRole'),
      cell: m => roleCell(m),
    },
    { key: 'joined', header: t('web.settings.members.columnJoined'), wideOnly: 'lg', className: 'whitespace-nowrap text-tertiary', cell: m => formatDate(m.joinedAt, locale) ?? '' },
    {
      key: 'actions',
      header: <span className="block text-right">{t('web.settings.members.columnActions')}</span>,
      className: 'text-right',
      cell: (m) => {
        const controls = memberRowControls(org, userId, m)
        const passOn = handover && mayPassOnThings(org, m) && (
          <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground" onClick={() => setDialog({ kind: 'pass-on', member: m })} aria-label={t('specs.handover.passOnOf', { name: displayName(m) })} data-pass-on="">
            <Forward className="size-4" aria-hidden="true" /> {t('specs.handover.passOn')}
          </button>
        )
        const last = lastDays && !m.accountDeleted && mayEndMembership(org, m) && (
          <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground" onClick={() => setDialog({ kind: 'last-day', member: m })} aria-label={t('web.settings.members.lastDay.of', { name: displayName(m) })} data-member-last-day-open="">
            <CalendarClock className="size-4" aria-hidden="true" /> {t('web.settings.members.lastDay.action')}
          </button>
        )
        const act = controls.canLeave ? (
          <SecondaryButton className="gap-1.5" onClick={() => setDialog({ kind: 'leave' })}>
            <LogOut className="size-3.5" aria-hidden="true" /> {t('web.settings.members.leave')}
          </SecondaryButton>
        ) : controls.canRemove ? (
          <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-destructive-tint hover:text-destructive" onClick={() => setDialog({ kind: 'remove', member: m })} aria-label={t('web.settings.members.removeOf', { name: displayName(m) })}>
            <UserMinus className="size-4" aria-hidden="true" /> {t('web.settings.members.remove')}
          </button>
        ) : null
        return last || passOn || act ? <span className="inline-flex flex-wrap items-center justify-end gap-1">{last}{passOn}{act}</span> : null
      },
    },
  ]

  // one that is over needs a new link anyway
  const lostEmail = (i: InvitationSummary) => i.notArrived && !i.expired && <span className="block break-words text-label-sm font-normal text-destructive" data-invitation-not-arrived="">{t('web.settings.invitations.notArrived')}</span>
  const invitationColumns: Column<InvitationSummary>[] = [
    { key: 'email', header: t('web.settings.members.columnEmail'), className: 'break-all font-medium', cell: i => <><span data-invitation-email="">{i.email}</span>{lostEmail(i)}</> },
    { key: 'role', header: t('web.settings.members.columnRole'), cell: i => roleBadge(i.role) },
    { key: 'invitedBy', header: t('web.settings.invitations.columnInvitedBy'), wideOnly: 'lg', className: '[overflow-wrap:anywhere]', cell: i => inviterName(i.invitedBy, inviters.people) ?? (inviters.complete ? t('web.settings.invitations.formerMember') : '') },
    {
      key: 'expires',
      header: t('web.settings.invitations.columnExpires'),
      className: 'text-tertiary max-lg:text-right',
      cell: i => (i.expired ? <span className="text-destructive" data-invitation-expired="">{t('web.settings.invitations.expired')}</span> : (
        <><span className="lg:hidden">{t('web.settings.invitations.columnExpires')} </span>{formatDate(i.expiresAt, locale)}</>
      )),
    },
    {
      key: 'actions',
      header: <span className="block text-right">{t('web.settings.members.columnActions')}</span>,
      className: 'col-span-full text-right',
      cell: i => (
        <div className="flex flex-wrap justify-end gap-2 max-lg:mt-2 max-lg:[&_button]:flex-1">
          <ResendButton invitation={i} onResent={(acceptUrl, emailed) => {
            setDialog({ kind: 'link', email: i.email, acceptUrl, emailed })
            void invitationList.refresh()
          }} onRefused={refused} />
          <SecondaryButton onClick={() => setDialog({ kind: 'revoke', invitation: i })} aria-label={t('web.settings.invitations.revokeOf', { email: i.email })}>
            {t('web.settings.invitations.revoke')}
          </SecondaryButton>
        </div>
      ),
    },
  ]

  /** SEE-5: what can be done with one row of the list with what each one uses. */
  function actionsOf({ member: m, invitation: i }: PersonLine): RowAction[] {
    if (i) {
      return [
        { name: 'resend', icon: MailPlus, label: t('web.settings.invitations.resend'), run: () => void resend(i) },
        { name: 'revoke', icon: MailX, label: t('web.settings.invitations.revoke'), danger: true, run: () => setDialog({ kind: 'revoke', invitation: i }) },
      ]
    }
    if (!m) return []
    const controls = memberRowControls(org, userId, m)
    const { offered, may } = rightsOf(m)
    return [
      ...(may && !m.accountDeleted ? [{ name: 'rights', icon: ShieldCheck, label: t('web.settings.members.rights.open'), run: () => setDialog({ kind: 'rights', member: m, offered }) }] : []),
      ...(seesRightsOf(m) ? [{ name: 'may-do', icon: Eye, label: t('web.roles.holders.rights'), run: () => setDialog({ kind: 'may-do', member: m }) }] : []),
      ...(lastDays && !m.accountDeleted && mayEndMembership(org, m) ? [{ name: 'last-day', icon: CalendarClock, label: t('web.settings.members.lastDay.action'), run: () => setDialog({ kind: 'last-day', member: m }) }] : []),
      ...(handover && mayPassOnThings(org, m) ? [{ name: 'pass-on', icon: Forward, label: t('specs.handover.passOn'), run: () => setDialog({ kind: 'pass-on', member: m }) }] : []),
      ...(controls.canLeave ? [{ name: 'leave', icon: LogOut, label: t('web.settings.members.leave'), danger: true, run: () => setDialog({ kind: 'leave' }) }] : []),
      ...(controls.canRemove ? [{ name: 'leftovers', icon: KeyRound, label: t('web.settings.members.leftovers.action'), run: () => setDialog({ kind: 'leftovers', member: m }) }] : []),
      ...(controls.canRemove ? [{ name: 'remove', icon: UserMinus, label: t('web.settings.members.remove'), danger: true, run: () => setDialog({ kind: 'remove', member: m }) }] : []),
    ]
  }
  async function resend(invitation: InvitationSummary) {
    if (resending.current) return
    resending.current = true
    setProblem(null)
    setNotice(null)
    try {
      const answer = await platform.call('orgs.invitations.resend', { params: { orgId: org.orgId, invitationId: invitation.id } })
      setDialog({ kind: 'link', email: invitation.email, acceptUrl: answer.acceptUrl, emailed: answer.emailed !== false })
      tellPeople()
    } catch (error) {
      refused(error)
    } finally {
      resending.current = false
    }
  }
  const aboutLine = ({ member: m, invitation: i }: PersonLine) => (m ? <>{m.userId === userId && itsYou}{aboutMember(m)}</> : i && (
    <>
      <span className={`block text-label-sm ${i.expired ? 'text-destructive' : 'text-secondary'}`} {...(i.expired && { 'data-invitation-expired': '' })}>
        {t(i.expired ? 'web.settings.people.invitation.expired' : 'web.settings.people.invitation.until', { date: formatDate(i.expiresAt, locale) })}
      </span>
      {lostEmail(i)}
    </>
  ))

  if (inviter && atInvite) return <InvitePeople documentId={shownFirst()} onDone={closeInvite} onInvited={() => void invitationList.refresh()} />

  const path = settingsPath(org.slug, 'members')!
  const person = wide === 'on' ? personOf(address) : null
  if (person) return <PersonPage key={person} orgId={org.orgId} orgSlug={org.slug} userId={person} back={`${path}${searchOfPerson(address, null)}`} roleLabel={roleLabel} />

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.members.title')}>{t(wide === 'on' ? 'web.settings.people.intro' : 'web.settings.members.description')}</SettingsPageHeading>
        {inviter && (
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:*:flex-1">
            {wide === 'on' && <SavePeople orgId={org.orgId} shown={shownPeople} onProblem={setProblem} />}
            <PrimaryButton className="min-h-9 gap-2" onClick={openInvite} data-invite-button="">
              <UserPlus aria-hidden="true" className="size-4" />
              {t('web.settings.members.invite')}
            </PrimaryButton>
          </div>
        )}
      </div>
      {atInvite && <Notice tone="info">{t('web.settings.members.inviteNotAllowed')}</Notice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      <ProblemNotice problem={problem} />
      <JoinRequests
        orgId={org.orgId}
        requests={joinRequests}
        list={joinRequestList}
        onDecided={(said, letIn) => {
          setProblem(null)
          setNotice(said)
          if (letIn) {
            void memberList.refresh()
            tellPeople()
          }
        }}
      />
      <RoleRequests
        orgId={org.orgId}
        requests={roleRequests}
        list={roleRequestList}
        onDecided={(said, given) => {
          setProblem(null)
          setNotice(said)
          if (given) {
            void memberList.refresh()
            tellPeople()
          }
        }}
      />
      {(requests.items.length > 0 || requests.error !== null) && (
        <SettingsCard id="settings-handover-requests" icon={Plug} title={t('specs.handover.requests.title')} subtitle={t('specs.handover.requests.description')}>
          {requests.error !== null ? <LoadFailed error={requests.error} onRetry={requests.refresh} name="handover-requests" /> : (
            <HandoverRequestsList
              client={platform}
              orgId={org.orgId}
              items={requests.items}
              onAnswered={(request, accepted) => {
                requests.refresh()
                setNotice(t(accepted ? 'specs.handover.requests.accepted' : 'specs.handover.requests.declined', { title: request.title ?? '' }))
              }}
            />
          )}
        </SettingsCard>
      )}
      <LeftBehindBlock
        client={platform}
        orgId={org.orgId}
        project={null}
        left={left}
        mayPassOn={mayPassOn}
        frame={list => <SettingsCard id="settings-left-behind" icon={UserRoundX} title={t('specs.handover.left.title')} subtitle={t('specs.handover.left.description')}>{list}</SettingsCard>}
      />
      {wide === 'wait' && <SettingsLoading />}
      {wide === 'on' && (
        <PeopleList
          orgId={org.orgId} orgName={org.name} path={path} changed={changed} viewer={org} roleLabel={roleLabel} lastDays={lastDays}
          roleOf={({ member, invitation }) => (member ? roleCell(member, true) : invitation && roleBadge(invitation.role))} aboutOf={aboutLine} actionsOf={actionsOf} onShown={onShown}
          onChanged={() => {
            left.refresh()
            requests.refresh()
          }}
        />
      )}
      {wide === 'off' && (
        <SettingsCard
          id="settings-members"
          icon={Users}
          title={<>{t('web.settings.members.directory')}{shown.status === 'ready' && <ListCount count={shown.items.length} more={shown.hasMore} />}</>}
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <ListSearch label={searchLabel} value={query} onChange={setQuery} />
              <select
                aria-label={t('web.settings.members.filterRole')}
                value={roleFilter}
                onChange={event => setRoleFilter(event.target.value as OrgRole | '')}
                className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm max-sm:w-full"
              >
                <option value="">{t('web.settings.members.allRoles')}</option>
                {ORG_ROLES.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
              </select>
            </div>
          }
        >
          <div className={TABLE_LAYOUT}>
            <SettingsTable
              name="members"
              caption={t('web.settings.members.caption', { org: org.name })}
              columns={memberColumns}
              snapshot={shown}
              rowKey={m => m.userId}
              rowLabel={m => `${displayName(m)}, ${roleLabel(m.role)}`}
              emptyText={needle || roleFilter
                ? <ListEmpty icon={SearchX} title={t('web.settings.table.noMatch')} />
                : <ListEmpty icon={Users} title={t('web.settings.members.empty')} />}
              onLoadMore={() => void memberList.loadMore()}
              onRetry={() => void (members.status === 'error' ? memberList.load() : memberList.loadMore())}
            />
          </div>
        </SettingsCard>
      )}
      {deputies && session && (
        <DeputiesCard id="settings-deputies" title={t('specs.deputies.title')} subtitle={t('specs.deputies.descriptionOthers')}>
          <DeputiesBlock client={platform} orgId={org.orgId} me={{ userId, displayName: session.user.displayName }} scope={{ kind: 'org' }} isAlone={inviters.complete && inviters.people.length < 2} />
        </DeputiesCard>
      )}
      {listsInvitations && (
        <SettingsCard
          id="settings-invitations"
          icon={Mail}
          title={<>{t('web.settings.invitations.title')}{invitations.status === 'ready' && <ListCount count={invitations.items.length} more={invitations.hasMore} />}</>}
        >
          <div className={TABLE_LAYOUT}>
            <SettingsTable
              name="invitations"
              caption={t('web.settings.invitations.caption', { org: org.name })}
              columns={invitationColumns}
              snapshot={{ ...invitations, items: sortInvitations(invitations.items) }}
              rowKey={i => i.id}
              rowLabel={i => `${i.email}, ${roleLabel(i.role)}`}
              emptyText={<ListEmpty icon={MailOpen} title={t('web.settings.invitations.empty')} />}
              onLoadMore={() => void invitationList.loadMore()}
              onRetry={() => void (invitations.status === 'error' ? invitationList.load() : invitationList.loadMore())}
            />
          </div>
        </SettingsCard>
      )}

      {dialog?.kind === 'link' && <LinkDialog email={dialog.email} acceptUrl={dialog.acceptUrl} emailed={dialog.emailed} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'leave' && <LeaveOrgDialog org={org} userId={userId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'pass-on' && (
        <PassOnDialog client={platform} orgId={org.orgId} project={null} from={dialog.member.userId} name={displayName(dialog.member)} mode="pass" onClose={() => setDialog(null)} onDone={left.refresh} />
      )}
      {dialog?.kind === 'remove' && handover && (
        <PassOnDialog
          client={platform}
          orgId={org.orgId}
          project={null}
          from={dialog.member.userId}
          name={displayName(dialog.member)}
          mode="remove"
          title={removeTitle(dialog.member)}
          describe={removeProblem}
          extra={<MemberLeftoversPanel orgId={org.orgId} userId={dialog.member.userId} name={displayName(dialog.member)} />}
          onClose={() => setDialog(null)}
          onDone={(result) => {
            left.refresh()
            if (result.removed) removed(dialog.member, result)
          }}
        />
      )}
      {dialog?.kind === 'last-day' && (
        <LastDayDialog
          orgId={org.orgId}
          member={dialog.member}
          name={displayName(dialog.member)}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            memberList.update(items => items.map(m => (m.userId === saved.userId ? saved : m)))
            tellPeople({ member: saved })
            setProblem(null)
            setNotice(saved.endsOn ? t('web.settings.members.lastDay.saved', { name: displayName(saved), date: lastDay(saved.endsOn, locale) }) : t('web.settings.members.lastDay.cleared', { name: displayName(saved) }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'rights' && (
        <MemberRightsDialog
          orgId={org.orgId}
          member={dialog.member}
          name={displayName(dialog.member)}
          offered={dialog.offered}
          onClose={() => setDialog(null)}
          onSaved={(updated) => {
            memberList.update(items => items.map(m => (m.userId === updated.userId ? updated : m)))
            tellPeople({ member: updated })
            setProblem(null)
            setNotice(t('web.settings.members.rights.saved', { name: displayName(updated) }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'remove' && !handover && (
        <ConfirmDialog
          name="remove-member"
          danger
          title={removeTitle(dialog.member)}
          description={
            <>
              <p>{t('web.settings.members.removeDescription')}</p>
              <WhoLeaves isMe={false} />
            </>
          }
          confirmLabel={t('web.settings.members.remove')}
          busyLabel={t('web.settings.members.removing')}
          describe={membersProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const member = dialog.member
            await platform.call('orgs.members.remove', { params: { orgId: org.orgId, userId: member.userId } })
            removed(member)
            setDialog(null)
          }}
        >
          <MemberLeftoversPanel orgId={org.orgId} userId={dialog.member.userId} name={displayName(dialog.member)} />
        </ConfirmDialog>
      )}
      {dialog?.kind === 'revoke' && (
        <ConfirmDialog
          name="revoke-invitation"
          danger
          title={t('web.settings.invitations.revokeTitle', { email: dialog.invitation.email })}
          description={<p>{t('web.settings.invitations.revokeDescription')}</p>}
          confirmLabel={t('web.settings.invitations.revoke')}
          busyLabel={t('web.settings.invitations.revoking')}
          describe={membersProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const invitation = dialog.invitation
            await platform.call('orgs.invitations.revoke', { params: { orgId: org.orgId, invitationId: invitation.id } })
            invitationList.update(items => items.filter(i => i.id !== invitation.id))
            tellPeople({ gone: invitation.id })
            setProblem(null)
            setNotice(t('web.settings.invitations.revoked', { email: invitation.email }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'may-do' && <PersonRightsDialog orgId={org.orgId} userId={dialog.member.userId} name={displayName(dialog.member)} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'leftovers' && <MemberLeftovers orgId={org.orgId} userId={dialog.member.userId} name={displayName(dialog.member)} onClose={() => setDialog(null)} />}
    </SettingsColumn>
  )
}

/** Resend: a new link (the old one stops working), shown in a dialog to copy. One request at a time. */
function ResendButton({ invitation, onResent, onRefused }: { invitation: InvitationSummary; onResent(acceptUrl: string, emailed: boolean): void; onRefused(error: unknown): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  return (
    <SecondaryButton
      disabled={busy}
      aria-disabled={busy}
      aria-label={t('web.settings.invitations.resendOf', { email: invitation.email })}
      onClick={() => {
        if (running.current) return
        running.current = true
        setBusy(true)
        platform.call('orgs.invitations.resend', { params: { orgId: org.orgId, invitationId: invitation.id } })
          .then(answer => onResent(answer.acceptUrl, answer.emailed !== false), onRefused)
          .finally(() => {
            running.current = false
            setBusy(false)
          })
      }}
    >
      {busy ? t('web.settings.invitations.resending') : t('web.settings.invitations.resend')}
    </SecondaryButton>
  )
}

/** The invitation link, read only and selectable, with Copy. */
function InvitationLink({ acceptUrl }: { acceptUrl: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-link`} className="text-label-sm font-medium">{t('web.settings.members.inviteLink')}</label>
      <input
        id={`${id}-link`}
        readOnly
        value={acceptUrl}
        data-invitation-link=""
        onFocus={event => event.currentTarget.select()}
        className="h-9 rounded-md border border-[color:var(--border-control)] bg-foreground/[0.03] px-3 font-mono text-label-sm"
      />
      <CopyLinkButton url={() => acceptUrl} failedKey="web.settings.members.copyFailed" />
    </div>
  )
}

/** A resent invitation's new link. */
function LinkDialog({ email, acceptUrl, emailed, onClose }: { email: string; acceptUrl: string; emailed: boolean; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="invitation-link"
      title={t('web.settings.invitations.resentTitle')}
      description={<p>{t(emailed ? 'web.settings.invitations.resent' : 'web.settings.invitations.resentWithoutEmail', { email })}</p>}
      onClose={onClose}
      onSubmit={onClose}
      wide
      actions={<PrimaryButton type="submit">{t('web.settings.members.done')}</PrimaryButton>}
    >
      <InvitationLink acceptUrl={acceptUrl} />
    </SettingsDialog>
  )
}
