/**
 * Leave the organisation (WEB-07 step 2, also on the person's own row in Members): `DELETE …/members/<me>`. The last
 * owner gets PLT-04's `last_owner` (make someone else an owner first) and stays. Afterwards the session is read again
 * and the tab goes to `/`, which picks another organisation or `/welcome`.
 */
import { useTranslation } from 'react-i18next'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { ConfirmDialog } from './ConfirmDialog'

export function LeaveOrgDialog({ org, userId, onClose }: { org: CurrentOrg; userId: string; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="leave"
      danger
      title={t('web.settings.general.leaveConfirm', { org: org.name })}
      description={<p>{t('web.settings.general.leaveDescription')}</p>}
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
