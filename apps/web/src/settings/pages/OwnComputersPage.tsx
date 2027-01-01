/**
 * `/o/<slug>/settings/own-computers` (CLI-7, docs/desktop/share-a-folder.md): for owners and admins, how far people may let their own chats in the cloud
 * use folders of their computers. A person's own computers are on `/o/<slug>/agents/computers`.
 */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../../guides/guides'
import { ComputerRule } from '../../cloud/computers/ComputerRule'
import { platform } from '../../shell/platform'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'

export default function OwnComputersPage() {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.titles.ownComputers')}>
        {t('cloud.computers.rule.lead')}{' '}
        <a href={guidePath('own-computers')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-4" data-computers-guide="">{t('cloud.computers.guide')}</a>
      </SettingsPageHeading>
      <ComputerRule client={platform} />
    </SettingsColumn>
  )
}
