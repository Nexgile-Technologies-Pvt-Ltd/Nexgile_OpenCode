/**
 * `/o/<slug>/settings/members` (WEB-07 step 3): every member sees who is in the organisation; owners and admins change
 * roles, remove people, invite, and resend or revoke pending invitations; a person's own row offers Leave. The rules
 * of each row's controls and the words of each refusal are in `members-model.ts`.
 *
 * - `#invite` in the address opens the Invite dialog at once (SPC-16 links there).
 * - Both tables are read again every 20 seconds while the tab is shown and when the person comes back to it, so an
 *   accepted invitation shows without a reload.
 * - An invitation's link is shown only to the inviter, in the dialog, and copied from there; it is never stored.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { InvitableRole, InvitationSummary, Member, OrgRole } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { sessionStore, useSession } from '../../shell/session'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LeaveOrgDialog } from '../components/LeaveOrgDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsColumn, SettingsPageHeading, SettingsSection } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatDate } from '../format'
import { canInvite, checkInviteEmail, inviteRoles, InviteForm, inviterName, memberRowControls, membersProblem, MEMBERS_REFRESH_MS, sortInvitations, type MembersProblem } from './members-model'

const ROLE_HELP_KEYS: Record<InvitableRole, string> = {
  admin: 'web.settings.members.roleHelp.admin',
  editor: 'web.settings.members.roleHelp.editor',
  viewer: 'web.settings.members.roleHelp.viewer',
}

const INVITE_HASH = '#invite'

type Dialog =
  | { kind: 'invite' }
  | { kind: 'remove'; member: Member }
  | { kind: 'leave' }
  | { kind: 'revoke'; invitation: InvitationSummary }
  | { kind: 'link'; email: string; acceptUrl: string }

export default function MembersPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const inviter = canInvite(org.role)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [askedInvite, setAskedInvite] = useState(() => !inviter && window.location.hash === INVITE_HASH)

  const [members, memberList] = usePagedList<Member>(`members:${org.orgId}`, cursor =>
    platform.call('orgs.members.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }),
  )
  const [invitations, invitationList] = usePagedList<InvitationSummary>(`invitations:${org.orgId}:${inviter}`, cursor =>
    inviter ? platform.call('orgs.invitations.list', { params: { orgId: org.orgId }, query: { limit: 50, ...(cursor ? { cursor } : {}) } }) : Promise.resolve({ items: [], nextCursor: null }),
  )

  usePeriodicRefresh(() => {
    void memberList.refresh()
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

  const showEmail = members.items.some(m => typeof m.email === 'string')
  const locale = i18n.language || 'en'

  const memberColumns: Column<Member>[] = [
    {
      key: 'name',
      header: t('web.settings.members.columnName'),
      cell: m => (
        <div className="flex min-w-0 flex-col">
          <span className="break-words font-medium" data-member-name="">
            {displayName(m)}
            {m.userId === userId && <span className="font-normal text-foreground/60"> {t('web.settings.members.you')}</span>}
          </span>
          {m.email && <span className="break-all text-foreground/60 md:hidden">{m.email}</span>}
        </div>
      ),
    },
    ...(showEmail ? [{ key: 'email', header: t('web.settings.members.columnEmail'), wideOnly: true, className: 'break-all', cell: (m: Member) => m.email ?? '' }] : []),
    {
      key: 'role',
      header: t('web.settings.members.columnRole'),
      cell: (m) => {
        const controls = memberRowControls(org.role, userId, m)
        if (controls.roleOptions.length === 0) return <span data-member-role={m.role}>{roleLabel(m.role)}</span>
        return (
          <select
            value={m.role}
            data-member-role={m.role}
            aria-label={t('web.settings.members.roleOf', { name: displayName(m) })}
            disabled={changing !== null}
            onChange={event => void changeRole(m, event.target.value as OrgRole)}
            className="h-8 rounded-md border border-border bg-background px-2 text-label-sm"
          >
            {controls.roleOptions.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
          </select>
        )
      },
    },
    { key: 'joined', header: t('web.settings.members.columnJoined'), wideOnly: true, cell: m => formatDate(m.joinedAt, locale) ?? '' },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.members.columnActions')}</span>,
      className: 'text-right',
      cell: (m) => {
        const controls = memberRowControls(org.role, userId, m)
        if (controls.canLeave) return <SecondaryButton onClick={() => setDialog({ kind: 'leave' })}>{t('web.settings.members.leave')}</SecondaryButton>
        if (controls.canRemove) {
          return (
            <SecondaryButton onClick={() => setDialog({ kind: 'remove', member: m })} aria-label={t('web.settings.members.removeOf', { name: displayName(m) })}>
              {t('web.settings.members.remove')}
            </SecondaryButton>
          )
        }
        return null
      },
    },
  ]

  const invitationColumns: Column<InvitationSummary>[] = [
    { key: 'email', header: t('web.settings.members.columnEmail'), className: 'break-all', cell: i => <span data-invitation-email="">{i.email}</span> },
    { key: 'role', header: t('web.settings.members.columnRole'), cell: i => roleLabel(i.role) },
    { key: 'invitedBy', header: t('web.settings.invitations.columnInvitedBy'), wideOnly: true, cell: i => inviterName(i.invitedBy, members.items) ?? (members.hasMore ? '' : t('web.settings.invitations.formerMember')) },
    {
      key: 'expires',
      header: t('web.settings.invitations.columnExpires'),
      cell: i => (i.expired ? <span className="text-destructive" data-invitation-expired="">{t('web.settings.invitations.expired')}</span> : formatDate(i.expiresAt, locale) ?? ''),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.members.columnActions')}</span>,
      className: 'text-right',
      cell: i => (
        <div className="flex flex-wrap justify-end gap-2">
          <ResendButton invitation={i} onResent={(acceptUrl) => {
            setDialog({ kind: 'link', email: i.email, acceptUrl })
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.members.title')}>{t('web.settings.members.description')}</SettingsPageHeading>
        {inviter && <PrimaryButton onClick={() => setDialog({ kind: 'invite' })} data-invite-button="">{t('web.settings.members.invite')}</PrimaryButton>}
      </div>
      {askedInvite && <Notice tone="info">{t('web.settings.members.inviteNotAllowed')}</Notice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      <ProblemNotice problem={problem} />
      <SettingsTable
        name="members"
        caption={t('web.settings.members.caption', { org: org.name })}
        columns={memberColumns}
        snapshot={members}
        rowKey={m => m.userId}
        rowLabel={m => `${displayName(m)}, ${roleLabel(m.role)}`}
        emptyText={t('web.settings.members.empty')}
        onLoadMore={() => void memberList.loadMore()}
        onRetry={() => void (members.status === 'error' ? memberList.load() : memberList.loadMore())}
      />
      {inviter && (
        <SettingsSection id="settings-invitations" title={t('web.settings.invitations.title')}>
          <SettingsTable
            name="invitations"
            caption={t('web.settings.invitations.caption', { org: org.name })}
            columns={invitationColumns}
            snapshot={{ ...invitations, items: sortInvitations(invitations.items) }}
            rowKey={i => i.id}
            rowLabel={i => `${i.email}, ${roleLabel(i.role)}`}
            emptyText={t('web.settings.invitations.empty')}
            onLoadMore={() => void invitationList.loadMore()}
            onRetry={() => void (invitations.status === 'error' ? invitationList.load() : invitationList.loadMore())}
          />
        </SettingsSection>
      )}

      {dialog?.kind === 'invite' && <InviteDialog onClose={closeDialog} onInvited={() => void invitationList.refresh()} />}
      {dialog?.kind === 'link' && <LinkDialog email={dialog.email} acceptUrl={dialog.acceptUrl} onClose={closeDialog} />}
      {dialog?.kind === 'leave' && <LeaveOrgDialog org={org} userId={userId} onClose={closeDialog} />}
      {dialog?.kind === 'remove' && (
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
            memberList.update(items => items.filter(m => m.userId !== member.userId))
            setProblem(null)
            setNotice(t('web.settings.members.removed', { name: displayName(member) }))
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
function ResendButton({ invitation, onResent, onRefused }: { invitation: InvitationSummary; onResent(acceptUrl: string): void; onRefused(error: unknown): void }) {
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
          .then(answer => onResent(answer.acceptUrl), onRefused)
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
function LinkDialog({ email, acceptUrl, onClose }: { email: string; acceptUrl: string; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="invitation-link"
      title={t('web.settings.invitations.resentTitle')}
      description={<p>{t('web.settings.invitations.resent', { email })}</p>}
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
  const [sent, setSent] = useState<{ email: string; acceptUrl: string } | null>(null)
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
      setSent({ email: outcome.invitation.email, acceptUrl: outcome.acceptUrl })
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
        description={<p>{t('web.settings.members.invited', { email: sent.email })}</p>}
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
      title={t('web.settings.members.inviteTitle', { org: org.name })}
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
        <p id={`${id}-role-help`} className="text-label-sm text-foreground/60">{t(ROLE_HELP_KEYS[role])}</p>
      </div>
      <ProblemNotice problem={formProblem} />
    </SettingsDialog>
  )
}
