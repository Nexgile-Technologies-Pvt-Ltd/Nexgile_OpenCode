/** `/o/<slug>/settings/ssh` (CLI-4, docs/cloud/ssh.md): for owners and admins, whether people may reach their workspaces with SSH from their own computers. */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../../guides/guides'
import { TunnelRules } from '../../cloud/tunnels/TunnelRules'
import { platform } from '../../shell/platform'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'

export default function SshAccessPage() {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.titles.sshAccess')}>
        {t('cloud.tunnels.rule.lead')}{' '}
        <a href={guidePath('workspace-ssh')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-4" data-ssh-guide="">{t('cloud.tunnels.rule.guide')}</a>
      </SettingsPageHeading>
      <TunnelRules client={platform} />
    </SettingsColumn>
  )
}
