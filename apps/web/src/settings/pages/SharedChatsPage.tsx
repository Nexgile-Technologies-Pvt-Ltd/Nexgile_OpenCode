/**
 * `/o/<slug>/settings/shared-chats` (SHW-4, docs/cloud/share-a-chat.md): for owners and admins, how far people may share a single chat. The shared
 * chats themselves are listed on `/o/<slug>/agents/shared`.
 */
import { useTranslation } from 'react-i18next'
import { SharedChatRule } from '../../cloud/shared/SharedChatRule'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SettingsGuide } from '../components/SettingsGuide'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'

export default function SharedChatsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.titles.sharedChats')}>{t('cloud.sharedChat.rule.lead', { orgName: org.name })} <SettingsGuide guide="show-others" section="share-a-chat" /></SettingsPageHeading>
      <SharedChatRule client={platform} />
    </SettingsColumn>
  )
}
