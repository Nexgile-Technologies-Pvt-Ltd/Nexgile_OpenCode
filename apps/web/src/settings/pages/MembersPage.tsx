/**
 * `/o/<slug>/settings/members` (WEB-07 step 3): every member sees who is in the organisation; owners and admins change
 * roles, remove people, invite, and resend or revoke pending invitations; a person's own row offers Leave. The rules
 * of each row's controls and the words of each refusal are in `members-model.ts`.
 *
 * - The search and the role filter ask the server, so they find people beyond the pages shown. While it answers, the
 *   rows of the last answer that match stay, so the table does not flash.
 * - `#invite` in the address opens the Invite dialog at once (SPC-16 links there).
 * - Both tables are read again every 20 seconds while the tab is shown and when the person comes back to it, so an
 *   accepted invitation shows without a reload.
 * - An invitation's link is shown only to the inviter, in the dialog, and copied from there; it is never stored.
 * - SGN-9 (while `specs.handover` is on): Remove first lists what the person looks after and passes it on with it, and
 *   **Pass on** does that for somebody who stays. A card shows what nobody looks after since somebody left, and one the
 *   connections the person was asked to look after.
 * - SGN-10 (while `specs.project_guests` is on): owners and admins set the last day of a membership (`LastDayDialog.tsx`).
 * - SGN-8 (while `specs.deputies` is on): owners and admins see who stands in for whom, and set a deputy for somebody
 *   who cannot do it themselves; everybody's own are in their account.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, ChevronDown, Forward, LogOut, Mail, MailOpen, Plug, SearchX, UserMinus, UserPlus, UserRoundX, Users } from 'lucide-react'
import { ORG_ROLES, type InvitableRole, type InvitationSummary, type Member, type OrgRole, type PassOnResult } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { accountInitials } from '../../cloud/agents/new-workspace'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { sessionStore, useSession } from '../../shell/session'
import { lastDay } from '../../guest/model'
import { DeputiesBlock, DeputiesCard } from '../../specs/deputies/DeputiesBlock'
import { DEPUTIES_FLAG } from '../../specs/deputies/model'
import { HandoverRequestsList, useHandoverRequests } from '../../specs/handover/HandoverRequests'
import { LeftBehindBlock, useLeftBehind } from '../../specs/handover/LeftBehind'
import { HANDOVER_FLAG, resultLines } from '../../specs/handover/model'
import { PassOnDialog } from '../../specs/handover/PassOnDialog'
import { PROJECT_GUESTS_FLAG } from '../../specs/guests/model'
import { allMembers } from '../all-members'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LeaveOrgDialog } from '../components/LeaveOrgDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListCount, ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useSettled } from '../components/use-settled'
import { formatDate } from '../format'
import { LastDayDialog } from './LastDayDialog'
import { canInvite, checkInviteEmail, inviteRoles, InviteForm, inviterName, matchingMembers, mayEndMembership, mayPassOnThings, memberRowControls, membersProblem, MEMBERS_REFRESH_MS, MEMBERS_SEARCH_MAX, MEMBERS_SEARCH_WAIT_MS, sortInvitations, removeProblem, type MembersProblem } from './members-model'

const ROLE_HELP_KEYS: Record<InvitableRole, string> = {
  admin: 'web.settings.members.roleHelp.admin',
  editor: 'web.settings.members.roleHelp.editor',
  viewer: 'web.settings.members.roleHelp.viewer',
}

const INVITE_HASH = '#invite'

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
].join(' ')

type Dialog =
  | { kind: 'invite' }
  | { kind: 'remove'; member: Member }
  | { kind: 'pass-on'; member: Member }
  | { kind: 'last-day'; member: Member }
  | { kind: 'leave' }
  | { kind: 'revoke'; invitation: InvitationSummary }
  | { kind: 'link'; email: string; acceptUrl: string; emailed: boolean }

export default function MembersPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const inviter = canInvite(org.role)
  const handover = useFlag(HANDOVER_FLAG, org.orgId)
  const mayPassOn = handover && mayPassOnThings(org.role)
  const left = useLeftBehind(platform, org.orgId, null, mayPassOn)
  const requests = useHandoverRequests(platform, org.orgId)
  const lastDays = useFlag(PROJECT_GUESTS_FLAG, org.orgId) && !org.personal
  const deputies = useFlag(DEPUTIES_FLAG, org.orgId) && mayPassOnThings(org.role)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<OrgRole | ''>('')
  const [askedInvite, setAskedInvite] = useState(() => !inviter && window.location.hash === INVITE_HASH)

  const search = useSettled(query.trim().slice(0, MEMBERS_SEARCH_MAX), MEMBERS_SEARCH_WAIT_MS)
  const [members, memberList] = usePagedList<Member>(`members:${org.orgId}:${roleFilter}:${search}`, cursor =>
    platform.call('orgs.members.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(search ? { q: search } : {}), ...(roleFilter ? { role: roleFilter } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const lastAnswer = useRef<{ orgId: string; members: typeof members } | null>(null)
  if (members.status === 'ready') lastAnswer.current = { orgId: org.orgId, members }
  const [invitations, invitationList] = usePagedList<InvitationSummary>(`invitations:${org.orgId}:${inviter}`, cursor =>
    inviter ? platform.call('orgs.invitations.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )

  // Who sent an invitation may be on no page read so far, or not match the search: then everybody is read, once
  const [everybody, setEverybody] = useState<{ orgId: string; people: Member[] } | null>(null)
  const inviters = everybody?.orgId === org.orgId
    ? { people: [...members.items, ...everybody.people], complete: true }
    : { people: members.items, complete: members.status === 'ready' && !members.hasMore && !search && !roleFilter }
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
    if (inviter) void invitationList.refresh()
  }, MEMBERS_REFRESH_MS)

  // `#invite` in the address opens the dialog after the first render: the page's heading takes the focus then (WEB-01,
  // an effect of a child, which runs first), and the dialog opened after it keeps it (WebKit gave it to the heading
  // and then to nothing). A link to `#invite` while the page is open (the same page, so no route change) opens it too.
  useEffect(() => {
    if (inviter && window.location.hash === INVITE_HASH) setDialog({ kind: 'invite' })
  }, [inviter])
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== INVITE_HASH) return
      if (inviter) setDialog({ kind: 'invite' })
      else setAskedInvite(true)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [inviter])

  function closeDialog() {
    if (dialog?.kind === 'invite' && window.location.hash === INVITE_HASH) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    setDialog(null)
  }

  /** A refused action: its words above the tables; a 403 or 404 also reads the session or the list again. */
  function refused(error: unknown) {
    const found = membersProblem(error)
    setProblem(found)
    if (found.notAllowed) void sessionStore.refresh().catch(() => {})
    if (found.gone) void memberList.refresh()
  }

  async function changeRole(member: Member, role: OrgRole) {
    if (role === member.role || changing) return
    setChanging(member.userId)
    setProblem(null)
    setNotice(null)
    try {
      const updated = await platform.call('orgs.members.update', { params: { orgId: org.orgId, userId: member.userId }, body: { role } })
      memberList.update(items => items.map(m => (m.userId === updated.userId ? updated : m)))
      setNotice(t('web.settings.members.roleChanged', { name: displayName(member), role: roleLabel(updated.role) }))
      // The person's own role: the session gives the pages they may see now
      if (member.userId === userId) await sessionStore.refresh().catch(() => {})
    } catch (error) {
      refused(error)
    } finally {
      setChanging(null)
    }
  }

  function displayName(member: Pick<Member, 'displayName' | 'email'>): string {
    return member.displayName || member.email || t('web.settings.members.unnamed')
  }

  /** SEC-013: two people can look alike by name ("Adam" and "Аdam"), so the question names the address too. */
  function removeTitle(member: Pick<Member, 'displayName' | 'email'>): string {
    return member.displayName && member.email
      ? t('web.settings.members.removeTitleEmail', { name: member.displayName, email: member.email })
      : t('web.settings.members.removeTitle', { name: displayName(member) })
  }

  function removed(member: Member, result?: PassOnResult) {
    memberList.update(items => items.filter(m => m.userId !== member.userId))
    setProblem(null)
    setNotice([t('web.settings.members.removed', { name: displayName(member) }), ...(result ? resultLines(result).map(line => t(line.key, { count: line.count })) : [])].join(' '))
  }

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

  const memberColumns: Column<Member>[] = [
    {
      key: 'name',
      header: t('web.settings.members.columnName'),
      cell: m => (
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">
            {accountInitials(displayName(m))}
          </span>
          <div className="min-w-0">
            <span className="font-medium [overflow-wrap:anywhere]" data-member-name="">
              {displayName(m)}
              {m.userId === userId && <span className="ml-2 rounded-sm bg-sunken px-1.5 py-0.5 text-caption text-secondary">{t('web.settings.members.you')}</span>}
            </span>
            {m.email && m.displayName && <span className="block text-tertiary [overflow-wrap:anywhere]">{m.email}</span>}
            {m.endsOn && <span className="block text-label-sm text-secondary" data-member-ends={m.endsOn}>{t('web.settings.members.lastDay.until', { date: lastDay(m.endsOn, locale) })}</span>}
            {m.roleGroup && <span className="block text-label-sm text-secondary [overflow-wrap:anywhere]" data-member-role-group={m.roleGroup}>{t('web.settings.members.roleFromGroup', { group: m.roleGroup })}</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: t('web.settings.members.columnRole'),
      cell: (m) => {
        const controls = memberRowControls(org.role, userId, m)
        if (controls.roleOptions.length === 0) return <span data-member-role={m.role}>{roleBadge(m.role)}</span>
        return (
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
      },
    },
    { key: 'joined', header: t('web.settings.members.columnJoined'), wideOnly: 'lg', className: 'whitespace-nowrap text-tertiary', cell: m => formatDate(m.joinedAt, locale) ?? '' },
    {
      key: 'actions',
      header: <span className="block text-right">{t('web.settings.members.columnActions')}</span>,
      className: 'text-right',
      cell: (m) => {
        const controls = memberRowControls(org.role, userId, m)
        const passOn = handover && mayPassOnThings(org.role, m) && (
          <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground" onClick={() => setDialog({ kind: 'pass-on', member: m })} aria-label={t('specs.handover.passOnOf', { name: displayName(m) })} data-pass-on="">
            <Forward className="size-4" aria-hidden="true" /> {t('specs.handover.passOn')}
          </button>
        )
        const last = lastDays && mayEndMembership(org.role, m) && (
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

  const invitationColumns: Column<InvitationSummary>[] = [
    { key: 'email', header: t('web.settings.members.columnEmail'), className: 'break-all font-medium', cell: i => <span data-invitation-email="">{i.email}</span> },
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

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.members.title')}>{t('web.settings.members.description')}</SettingsPageHeading>
        {inviter && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => setDialog({ kind: 'invite' })} data-invite-button="">
            <UserPlus aria-hidden="true" className="size-4" />
            {t('web.settings.members.invite')}
          </PrimaryButton>
        )}
      </div>
      {askedInvite && <Notice tone="info">{t('web.settings.members.inviteNotAllowed')}</Notice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      <ProblemNotice problem={problem} />
      {requests.items.length > 0 && (
        <SettingsCard id="settings-handover-requests" icon={Plug} title={t('specs.handover.requests.title')} subtitle={t('specs.handover.requests.description')}>
          <HandoverRequestsList
            client={platform}
            orgId={org.orgId}
            items={requests.items}
            onAnswered={(request, accepted) => {
              requests.refresh()
              setNotice(t(accepted ? 'specs.handover.requests.accepted' : 'specs.handover.requests.declined', { title: request.title ?? '' }))
            }}
          />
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
              className="h-9 rounded-md border border-border bg-background px-3 text-label-sm max-sm:w-full"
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
      {deputies && session && (
        <DeputiesCard id="settings-deputies" title={t('specs.deputies.title')} subtitle={t('specs.deputies.descriptionOthers')}>
          <DeputiesBlock client={platform} orgId={org.orgId} me={{ userId, displayName: session.user.displayName }} scope={{ kind: 'org' }} />
        </DeputiesCard>
      )}
      {inviter && (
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

      {dialog?.kind === 'invite' && <InviteDialog onClose={closeDialog} onInvited={() => void invitationList.refresh()} />}
      {dialog?.kind === 'link' && <LinkDialog email={dialog.email} acceptUrl={dialog.acceptUrl} emailed={dialog.emailed} onClose={closeDialog} />}
      {dialog?.kind === 'leave' && <LeaveOrgDialog org={org} userId={userId} onClose={closeDialog} />}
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
            setProblem(null)
            setNotice(saved.endsOn ? t('web.settings.members.lastDay.saved', { name: displayName(saved), date: lastDay(saved.endsOn, locale) }) : t('web.settings.members.lastDay.cleared', { name: displayName(saved) }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'remove' && !handover && (
        <ConfirmDialog
          name="remove-member"
          danger
          title={removeTitle(dialog.member)}
          description={<p>{t('web.settings.members.removeDescription')}</p>}
          confirmLabel={t('web.settings.members.remove')}
          busyLabel={t('web.settings.members.removing')}
          describe={membersProblem}
          onClose={closeDialog}
          onConfirm={async () => {
            const member = dialog.member
            await platform.call('orgs.members.remove', { params: { orgId: org.orgId, userId: member.userId } })
            removed(member)
            setDialog(null)
          }}
        />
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
          onClose={closeDialog}
          onConfirm={async () => {
            const invitation = dialog.invitation
            await platform.call('orgs.invitations.revoke', { params: { orgId: org.orgId, invitationId: invitation.id } })
            invitationList.update(items => items.filter(i => i.id !== invitation.id))
            setProblem(null)
            setNotice(t('web.settings.invitations.revoked', { email: invitation.email }))
            setDialog(null)
          }}
        />
      )}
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
        className="h-9 rounded-md border border-border bg-foreground/[0.03] px-3 font-mono text-label-sm"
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

/** Invite: email and role; then the link to copy, and Invite another. */
function InviteDialog({ onClose, onInvited }: { onClose(): void; onInvited(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const id = useId()
  const [form] = useState(() => new InviteForm({ client: platform, orgId: org.orgId }))
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InvitableRole>('editor')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [held, setHeld] = useState(0)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const [sent, setSent] = useState<{ email: string; acceptUrl: string; emailed: boolean } | null>(null)
  const emailRef = useRef<HTMLInputElement>(null)

  const holding = held > 0
  useEffect(() => {
    if (!holding) return
    const timer = setInterval(() => {
      const left = form.heldSeconds()
      setHeld(left)
      if (left === 0) setProblem(was => (was?.retryAfterSeconds ? null : was))
    }, 1000)
    return () => clearInterval(timer)
  }, [holding, form])

  const fault = touched ? checkInviteEmail(email) : undefined
  const emailError = fault ? t(fault === 'required' ? 'web.settings.members.emailRequired' : 'web.settings.members.emailInvalid') : problem?.field === 'email' ? t(problem.key, problem.values) : null
  const formProblem = problem && !problem.field ? (held > 0 && problem.retryAfterSeconds ? { ...problem, values: { seconds: held } } : problem) : null
  const errors = useErrorSummary([{ id: `${id}-email`, label: t('web.settings.members.email'), message: emailError }])

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (form.inFlight || form.heldSeconds() > 0) return
    setTouched(true)
    setBusy(true)
    setProblem(null)
    const outcome = await form.submit({ email, role })
    setBusy(false)
    if (outcome.kind === 'invalid') {
      errors.show()
      emailRef.current?.focus()
    } else if (outcome.kind === 'invited') {
      setSent({ email: outcome.invitation.email, acceptUrl: outcome.acceptUrl, emailed: outcome.emailed })
      onInvited()
    } else if (outcome.kind === 'failed') {
      setProblem(outcome.problem)
      if (outcome.problem.retryAfterSeconds) setHeld(form.heldSeconds())
      if (outcome.problem.field) errors.show()
      if (outcome.problem.field === 'email') emailRef.current?.focus()
    }
  }

  if (sent) {
    return (
      <SettingsDialog
        name="invite"
        title={t('web.settings.members.inviteTitle', { org: org.name })}
        description={<p>{t(sent.emailed ? 'web.settings.members.invited' : 'web.settings.members.invitedWithoutEmail', { email: sent.email })}</p>}
        onClose={onClose}
        onSubmit={onClose}
        wide
        actions={
          <>
            <SecondaryButton onClick={() => {
              setSent(null)
              setEmail('')
              setTouched(false)
            }}
            >
              {t('web.settings.members.inviteAnother')}
            </SecondaryButton>
            <PrimaryButton type="submit">{t('web.settings.members.done')}</PrimaryButton>
          </>
        }
      >
        <InvitationLink acceptUrl={sent.acceptUrl} />
      </SettingsDialog>
    )
  }

  const disabled = busy || held > 0
  return (
    <SettingsDialog
      name="invite"
      title={
        <span className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><UserPlus className="size-5" aria-hidden="true" /></span>
          <span className="min-w-0 break-words">{t('web.settings.members.inviteTitle', { org: org.name })}</span>
        </span>
      }
      description={<p>{t('web.settings.members.inviteDescription')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={event => void submit(event)}
      wide
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={disabled} aria-disabled={disabled}>{busy ? t('web.settings.members.inviting') : t('web.settings.members.sendInvite')}</PrimaryButton>
        </>
      }
    >
      {errors.summary}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className="text-label-sm font-medium">{t('web.settings.members.email')}</label>
        <input
          ref={emailRef}
          id={`${id}-email`}
          type="email"
          name="email"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          autoFocus
          value={email}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? `${id}-email-error` : undefined}
          onChange={(event) => {
            setEmail(event.target.value)
            if (problem?.field === 'email') setProblem(null)
          }}
          onBlur={() => { if (email) setTouched(true) }}
          className={`h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${emailError ? 'border-destructive' : 'border-border'}`}
        />
        {emailError && <p id={`${id}-email-error`} className="text-label-sm text-destructive">{emailError}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('web.settings.members.role')}</label>
        <select
          id={`${id}-role`}
          value={role}
          aria-describedby={`${id}-role-help`}
          onChange={event => setRole(event.target.value as InvitableRole)}
          className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
        >
          {inviteRoles().map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
        <p id={`${id}-role-help`} className="rounded-md bg-sunken px-3 py-2 text-label-sm text-secondary">{t(ROLE_HELP_KEYS[role])}</p>
      </div>
      <ProblemNotice problem={formProblem} />
    </SettingsDialog>
  )
}
