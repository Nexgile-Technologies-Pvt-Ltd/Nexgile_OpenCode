/** `/o/<slug>/settings/ssh` (CLI-4, docs/cloud/ssh.md): for owners and admins, whether people may reach their workspaces with SSH from their own computers. */
import { useTranslation } from 'react-i18next'
import { TunnelRules } from '../../cloud/tunnels/TunnelRules'
import { platform } from '../../shell/platform'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'

export default function SshAccessPage() {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.titles.sshAccess')}>{t('cloud.tunnels.rule.lead')}</SettingsPageHeading>
      <TunnelRules client={platform} />
    </SettingsColumn>
  )
}
