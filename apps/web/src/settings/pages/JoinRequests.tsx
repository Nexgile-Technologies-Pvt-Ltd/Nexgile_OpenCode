/**
 * People with an address at a verified domain who ask to be let in (docs/cloud/organisations-and-roles.md
 * #asking-to-be-let-in), above the members while there are any. Each is let in with a role or declined; on the first
 * morning of a company, everybody who asked can be let in with one role.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, UserRoundPlus } from 'lucide-react'
import { INVITABLE_ROLES, type InvitableRole, type JoinRequest } from '@nexgile/platform-client'
import { accountInitials } from '../../cloud/agents/new-workspace'
import { formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { serverNow } from '../../server-clock'
import { focusPlace } from '../components/focus-place'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount } from '../components/SettingsList'
import type { PagedList, PagedListSnapshot } from '../components/paged-list'
import { joinRequestProblem, letAllIn } from './join-requests-model'
import type { MembersProblem } from './members-model'

const nameOf = (request: JoinRequest) => request.name || request.email

export interface JoinRequestsProps {
  orgId: string
  requests: PagedListSnapshot<JoinRequest>
  list: PagedList<JoinRequest>
  /** Something was decided: `notice` for the top of the page. The members are read again when somebody came in. */
  onDecided(notice: string, letIn: boolean): void
}

export function JoinRequests({ orgId, requests, list, onDecided }: JoinRequestsProps) {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const [roles, setRoles] = useState<Record<string, InvitableRole>>({})
  const [roleForAll, setRoleForAll] = useState<InvitableRole>('editor')
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState(0)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const running = useRef(false)
  const items = requests.items
  if (items.length === 0) return null
  const roleOf = (request: JoinRequest): InvitableRole => roles[request.id] ?? roleForAll

  /** One decision at a time; the row goes away with it, so the focus goes to the one that takes its place. */
  async function decide(what: string, act: () => Promise<void>) {
    if (running.current) return
    running.current = true
    const pressed = focusPlace(document.activeElement)
    setBusy(what)
    setDone(0)
    setProblem(null)
    try {
      await act()
      pressed.restore()
    } catch (error) {
      const found = joinRequestProblem(error)
      setProblem(found)
      if (found.gone) void list.refresh()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  const gone = (request: JoinRequest) => list.update(all => all.filter(one => one.id !== request.id))

  const accept = (request: JoinRequest) =>
    decide(request.id, async () => {
      const role = roleOf(request)
      await platform.call('orgs.joinRequests.accept', { params: { orgId, requestId: request.id }, body: { role } })
      gone(request)
      onDecided(t('web.settings.joinRequests.letIn', { name: nameOf(request), role: roleLabel(role) }), true)
    })
  const decline = (request: JoinRequest) =>
    decide(request.id, async () => {
      await platform.call('orgs.joinRequests.decline', { params: { orgId, requestId: request.id } })
      gone(request)
      onDecided(t('web.settings.joinRequests.declined', { name: nameOf(request) }), false)
    })
  const acceptAll = () =>
    decide('all', async () => {
      const result = await letAllIn(platform, orgId, roleForAll, setDone)
      if (result.letIn > 0) onDecided(t('web.settings.joinRequests.letInMany', { count: result.letIn, role: roleLabel(roleForAll) }), true)
      if (result.stopped) setProblem(result.stopped)
      await list.refresh()
    })

  const roleSelect = (value: InvitableRole, label: string, onChange: (role: InvitableRole) => void) => (
    <select
      value={value}
      aria-label={label}
      disabled={busy !== null}
      onChange={event => onChange(event.target.value as InvitableRole)}
      className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
    >
      {INVITABLE_ROLES.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
    </select>
  )

  return (
    <SettingsCard
      id="settings-join-requests"
      icon={UserRoundPlus}
      title={<>{t('web.settings.joinRequests.title')}<ListCount count={items.length} more={requests.hasMore} /></>}
      subtitle={t('web.settings.joinRequests.description')}
      toolbar={items.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          {roleSelect(roleForAll, t('web.settings.joinRequests.roleForAll'), role => { setRoleForAll(role); setRoles({}) })}
          <SecondaryButton disabled={busy !== null} onClick={() => void acceptAll()} className="min-h-9 gap-2" data-join-all="">
            {busy === 'all' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
            {busy === 'all' ? t('web.settings.joinRequests.lettingIn', { count: done }) : t('web.settings.joinRequests.letAllIn')}
          </SecondaryButton>
        </div>
      ) : undefined}
    >
      <ProblemNotice problem={problem} />
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-join-requests={items.length}>
        {items.map(request => {
          const name = nameOf(request)
          return (
            <li key={request.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 py-3" data-join-request={request.email}>
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{accountInitials(name)}</span>
              <div className="min-w-0 flex-1 basis-56 text-label-sm [overflow-wrap:anywhere]">
                <p className="font-medium" dir="auto">{name}</p>
                <p className="text-secondary">{request.name ? `${request.email} · ` : ''}{t('web.settings.joinRequests.asked', { when: formatRelative(request.createdAt, serverNow()) })}</p>
                {request.note && <p className="mt-1 text-foreground" dir="auto" data-join-note="">{request.note}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
                {roleSelect(roleOf(request), t('web.settings.members.roleOf', { name }), role => setRoles(all => ({ ...all, [request.id]: role })))}
                <PrimaryButton className="min-h-9" disabled={busy !== null} onClick={() => void accept(request)} aria-label={t('web.settings.joinRequests.letInOf', { name })}>{t('web.settings.joinRequests.accept')}</PrimaryButton>
                <SecondaryButton className="min-h-9" disabled={busy !== null} onClick={() => void decline(request)} aria-label={t('web.settings.joinRequests.declineOf', { name })}>{t('web.settings.joinRequests.decline')}</SecondaryButton>
              </div>
            </li>
          )
        })}
      </ul>
      {requests.hasMore && <SecondaryButton className="mt-3 min-h-9" onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton>}
    </SettingsCard>
  )
}
