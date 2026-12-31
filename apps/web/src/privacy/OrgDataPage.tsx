/**
 * `/o/<slug>/settings/data` (OPS-07 step 5), owners and admins (`org.export`): "Export data" makes an archive of the
 * organisation's data (5 a day), and the recent exports are listed with their state; the one who asked for a ready
 * export downloads it (`ExportsSection`, `exports.ts`). Deleting the organisation stays on the General page (WEB-07),
 * which this page points owners to; a deleted organisation's address shows the restore page instead (`OrgRoute`).
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Trash2 } from 'lucide-react'
import { DELETION_GRACE_DAYS, memberAllows } from '@nexgile/platform-client'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../settings/components/SettingsPageHeading'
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
      <ExportsSection key={orgId} store={store} startLabel={t('web.privacy.org.exportAction')} name="org" />
      {memberAllows(org, 'org.delete') && (
        <SettingsCard
          id="settings-data-delete"
          title={t('web.privacy.org.deleteTitle')}
          icon={Trash2}
          action={
            <a
              href={general}
              className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-border bg-background px-4 text-label font-medium text-foreground no-underline hover:bg-fill-hover max-sm:w-full"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                event.preventDefault()
                navigateShell(general)
              }}
            >
              {t('web.privacy.org.deleteLink')}
              <ArrowRight aria-hidden="true" className="size-4" />
            </a>
          }
        >
          <p className="text-label-sm text-tertiary">
            {t('web.privacy.org.deleteDescription', { days: DELETION_GRACE_DAYS })}
          </p>
        </SettingsCard>
      )}
    </SettingsColumn>
  )
}
