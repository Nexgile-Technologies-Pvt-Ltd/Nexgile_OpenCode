/**
 * The organisation's own knowledge files, `/o/:orgSlug/settings/knowledge` (SAG-02 step 10, a WEB-07 settings page):
 * files every project's search and agents read besides the project's own. Every member reads the list; the
 * organisation's Owners and Admins add, retry and delete (`knowledge.manage`). Searching is on a project's Knowledge
 * page, which finds these files too.
 */
import { useTranslation } from 'react-i18next'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { canManageKnowledge } from './model'
import { KnowledgePanel } from './KnowledgePanel'

export default function OrgKnowledgePage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  return (
    <SettingsColumn wide>
      <SettingsPageHeading title={t('specs.knowledge.org.title')}>{t('specs.knowledge.org.intro')}</SettingsPageHeading>
      <KnowledgePanel key={org.orgId} scope={{ orgId: org.orgId, projectId: null }} canManage={canManageKnowledge({ orgRole: org.role })} client={platform} orgSlug={org.slug} />
    </SettingsColumn>
  )
}
