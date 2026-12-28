/**
 * Leave the organisation (WEB-07 step 2, also on the person's own row in Members): `DELETE …/members/<me>`. The last
 * owner gets PLT-04's `last_owner` (make someone else an owner first) and stays. Afterwards the session is read again
 * and the tab goes to `/`, which picks another organisation or `/welcome`. SGN-9: what the person looks after then waits
 * for somebody, and the Owners of its projects are told, which the dialog says.
 */
import { useTranslation } from 'react-i18next'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { HANDOVER_FLAG } from '../../specs/handover/model'
import { WhoLeaves } from '../../specs/knowledge/private/WhoLeaves'
import { ConfirmDialog } from './ConfirmDialog'

export function LeaveOrgDialog({ org, userId, onClose }: { org: CurrentOrg; userId: string; onClose(): void }) {
  const { t } = useTranslation()
  const handover = useFlag(HANDOVER_FLAG, org.orgId)
  return (
    <ConfirmDialog
      name="leave"
      danger
      title={t('web.settings.general.leaveConfirm', { org: org.name })}
      description={
        <>
          <p>{t('web.settings.general.leaveDescription')}</p>
          {handover && <p>{t('specs.handover.leaving')}</p>}
          <WhoLeaves isMe />
        </>
      }
      confirmLabel={t('web.settings.general.leaveAction')}
      busyLabel={t('web.settings.general.leaving')}
      onClose={onClose}
      onConfirm={async () => {
        await platform.call('orgs.members.remove', { params: { orgId: org.orgId, userId } })
        await sessionStore.refresh().catch(() => {})
        navigateShell('/', { replace: true })
      }}
    />
  )
}
