/**
 * People with an address at a verified domain who ask to be let in (docs/cloud/organisations-and-roles.md
 * #asking-to-be-let-in). Each is let in with a role or declined; on the first morning of a company, everybody who asked can
 * be let in with one role.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UserRoundPlus } from 'lucide-react'
import { INVITABLE_ROLES, type InvitableRole, type JoinRequest } from '@nexgile/platform-client'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import type { PagedList, PagedListSnapshot } from '../components/paged-list'
import { RequestsCard } from './RequestsCard'
import { joinRequestProblem, letAllIn } from './requests-model'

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
  const roleOf = (request: JoinRequest): InvitableRole => roles[request.id] ?? roleForAll
  const roleSelect = (value: InvitableRole, label: string, disabled: boolean, onChange: (role: InvitableRole) => void) => (
    <select value={value} aria-label={label} disabled={disabled} onChange={event => onChange(event.target.value as InvitableRole)} className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm">
      {INVITABLE_ROLES.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
    </select>
  )

  return (
    <RequestsCard
      id="join-requests"
      icon={UserRoundPlus}
      title={t('web.settings.joinRequests.title')}
      description={t('web.settings.joinRequests.description')}
      requests={requests}
      list={list}
      words={{
        accept: t('web.settings.joinRequests.accept'),
        acceptOf: name => t('web.settings.joinRequests.letInOf', { name }),
        declineOf: name => t('web.settings.joinRequests.declineOf', { name }),
        all: t('web.settings.joinRequests.letAllIn'),
        allRunning: count => t('web.settings.joinRequests.lettingIn', { count }),
      }}
      before={(request, name, disabled) => roleSelect(roleOf(request), t('web.settings.members.roleOf', { name }), disabled, role => setRoles(all => ({ ...all, [request.id]: role })))}
      beforeAll={disabled => roleSelect(roleForAll, t('web.settings.joinRequests.roleForAll'), disabled, role => { setRoleForAll(role); setRoles({}) })}
      accept={async (request, name) => {
        const role = roleOf(request)
        await platform.call('orgs.joinRequests.accept', { params: { orgId, requestId: request.id }, body: { role } })
        onDecided(t('web.settings.joinRequests.letIn', { name, role: roleLabel(role) }), true)
      }}
      decline={async (request, name) => {
        await platform.call('orgs.joinRequests.decline', { params: { orgId, requestId: request.id } })
        onDecided(t('web.settings.joinRequests.declined', { name }), false)
      }}
      acceptAll={async onDone => {
        const result = await letAllIn(platform, orgId, roleForAll, onDone)
        if (result.accepted > 0) onDecided(t('web.settings.joinRequests.letInMany', { count: result.accepted, role: roleLabel(roleForAll) }), true)
        return result
      }}
      problemOf={joinRequestProblem}
    />
  )
}
