/**
 * `/o/<slug>/settings/data` (OPS-07 step 5), owners and admins (`org.export`): "Export data" makes an archive of the
 * organisation's data (5 a day), and the recent exports are listed with their state; the one who asked for a ready
 * export downloads it (`ExportsSection`, `exports.ts`). Deleting the organisation stays on the General page (WEB-07),
 * which this page points owners to; a deleted organisation's address shows the restore page instead (`OrgRoute`).
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { DELETION_GRACE_DAYS, EXPORT_RETENTION_DAYS, ORG_EXPORTS_PER_DAY } from '@nexgile/platform-client'
import { SettingsColumn, SettingsPageHeading, SettingsSection } from '../settings/components/SettingsPageHeading'
import { settingsPath } from '../settings/registry'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { ExportsSection } from './ExportsSection'
import { ExportsStore } from './exports'

export default function OrgDataPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const orgId = org.orgId
  const store = useMemo(
    () =>
      new ExportsStore({
        kind: 'org',
        api: {
          list: async () => (await platform.call('orgs.exports.list', { params: { orgId } })).exports,
          create: idempotencyKey => platform.call('orgs.exports.create', { params: { orgId } }, { idempotencyKey }),
          get: exportId => platform.call('orgs.exports.get', { params: { orgId, exportId } }),
        },
      }),
    [orgId],
  )
  const general = settingsPath(org.slug, 'general')

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.privacy.org.title')}>{t('web.privacy.org.description')}</SettingsPageHeading>
      <SettingsSection id="settings-data-export" title={t('web.privacy.org.exportTitle')}>
        <p className="text-label-sm text-foreground/70">{t('web.privacy.org.exportDescription', { max: ORG_EXPORTS_PER_DAY, days: EXPORT_RETENTION_DAYS })}</p>
        <ExportsSection key={orgId} store={store} startLabel={t('web.privacy.org.exportAction')} showRequester name="org" />
      </SettingsSection>
      {org.role === 'owner' && (
        <SettingsSection id="settings-data-delete" title={t('web.privacy.org.deleteTitle')}>
          <p className="text-label-sm text-foreground/70">
            {t('web.privacy.org.deleteDescription', { days: DELETION_GRACE_DAYS })}{' '}
            <a
              href={general}
              className="font-medium underline"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                event.preventDefault()
                navigateShell(general)
              }}
            >
              {t('web.privacy.org.deleteLink')}
            </a>
          </p>
        </SettingsSection>
      )}
    </SettingsColumn>
  )
}
