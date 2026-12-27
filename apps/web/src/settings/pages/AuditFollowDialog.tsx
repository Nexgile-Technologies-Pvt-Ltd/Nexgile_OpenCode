/**
 * **Connect a monitoring system** of the page Audit log: what somebody enters in Splunk, Microsoft Sentinel, Elastic or a script of their
 * own so that it follows the log (`audit.follow`, docs/cloud/audit-log.md): the address, a call to try, and where the API token is made.
 * An owner or admin makes a service token, which stays when they leave; an auditor makes one of their own.
 */
import { useTranslation } from 'react-i18next'
import { AUDIT_ROUTES, roleAllows } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../specs/components/parts'
import { SettingsDialog } from '../components/SettingsDialog'
import { settingsPath } from '../registry'
import { CopyValue } from './sso-parts'

/** The address a monitoring system asks, and the same call for a shell. The web app passes `/api` on to the service on every server. */
export function followAddress(orgId: string, origin: string): { address: string; tryIt: string } {
  const address = `${origin}${AUDIT_ROUTES['audit.follow'].path.replace(':orgId', encodeURIComponent(orgId))}`
  return { address, tryIt: `curl -H "Authorization: Bearer $NEXGILE_TOKEN" "${address}?after=0"` }
}

export function AuditFollowDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { address, tryIt } = followAddress(org.orgId, window.location.origin)
  const forEverybody = roleAllows(org.role, 'api_token.service.manage')
  return (
    <SettingsDialog
      name="audit-follow"
      wide
      title={t('web.settings.audit.follow.title')}
      description={<p>{t('web.settings.audit.follow.description')}</p>}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <ol className="flex list-decimal flex-col gap-5 ps-5 marker:text-label-sm marker:font-semibold marker:text-secondary">
        <li className="ps-1">
          <p className="text-label-sm font-medium">{t('web.settings.audit.follow.token')}</p>
          <p className="mt-1 text-label-sm text-secondary">
            {t(forEverybody ? 'web.settings.audit.follow.serviceToken' : 'web.settings.audit.follow.ownToken')}{' '}
            <ShellLink href={forEverybody ? settingsPath(org.slug, 'api-tokens') : `/account/api-tokens?org=${encodeURIComponent(org.orgId)}`} className="font-medium text-accent underline underline-offset-2">
              {t('web.settings.audit.follow.makeToken')}
            </ShellLink>
          </p>
        </li>
        <li className="ps-1"><CopyValue label={t('web.settings.audit.follow.address')} hint={t('web.settings.audit.follow.addressHint')} value={address} name="audit-follow" /></li>
        <li className="ps-1"><CopyValue label={t('web.settings.audit.follow.tryIt')} hint={t('web.settings.audit.follow.tryItHint')} value={tryIt} name="audit-follow-try" /></li>
      </ol>
    </SettingsDialog>
  )
}
