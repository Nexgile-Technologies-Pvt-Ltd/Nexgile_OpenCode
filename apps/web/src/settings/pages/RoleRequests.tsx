/** Viewers who ask for the role Editor (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor); they ask with `pages/AskForEditor.tsx`. */
import { useTranslation } from 'react-i18next'
import { PencilLine } from 'lucide-react'
import type { RoleRequest } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import type { PagedList, PagedListSnapshot } from '../components/paged-list'
import { RequestsCard } from './RequestsCard'
import { makeAllEditors, roleRequestProblem } from './requests-model'

export interface RoleRequestsProps {
  orgId: string
  requests: PagedListSnapshot<RoleRequest>
  list: PagedList<RoleRequest>
  /** Something was decided: `notice` for the top of the page. The members are read again when somebody has another role. */
  onDecided(notice: string, given: boolean): void
}

export function RoleRequests({ orgId, requests, list, onDecided }: RoleRequestsProps) {
  const { t } = useTranslation()
  return (
    <RequestsCard
      id="role-requests"
      icon={PencilLine}
      title={t('web.settings.roleRequests.title')}
      description={t('web.settings.roleRequests.description')}
      requests={requests}
      list={list}
      words={{
        accept: t('web.settings.roleRequests.accept'),
        acceptOf: name => t('web.settings.roleRequests.acceptOf', { name }),
        declineOf: name => t('web.settings.joinRequests.declineOf', { name }),
        all: t('web.settings.roleRequests.acceptAll'),
        allRunning: count => t('web.settings.roleRequests.accepting', { count }),
      }}
      accept={async (request, name) => {
        await platform.call('orgs.roleRequests.accept', { params: { orgId, requestId: request.id } })
        onDecided(t('web.settings.roleRequests.accepted', { name }), true)
      }}
      decline={async (request, name) => {
        await platform.call('orgs.roleRequests.decline', { params: { orgId, requestId: request.id } })
        onDecided(t('web.settings.joinRequests.declined', { name }), false)
      }}
      acceptAll={async onDone => {
        const result = await makeAllEditors(platform, orgId, onDone)
        if (result.accepted > 0) onDecided(t('web.settings.roleRequests.acceptedMany', { count: result.accepted }), true)
        return result
      }}
      problemOf={roleRequestProblem}
    />
  )
}
