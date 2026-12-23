/**
 * The organisation's own knowledge files, `/o/:orgSlug/settings/knowledge` (SAG-02 step 10, a WEB-07 settings page):
 * files every project's search and agents read besides the project's own. Every member reads the list; the
 * organisation's Owners and Admins add, retry and delete (`knowledge.manage`). Searching is on a project's Knowledge
 * page, which finds these files too.
 *
 * SRC-5: above the files, the sources a connection copies them from (KnowledgeSources.tsx), when there is one, and
 * for Owners and Admins the way to connect one (SRC-4.2).
 * DRD-9: under the files, whether a file with a secret is refused (RefuseSecretFilesPanel.tsx).
 * DSI-6: under that, what the organisation does with personal data that is found (PersonalDataPanel.tsx).
 */
import { KeyRound, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { roleAllows } from '@nexgile/platform-client'
import { PersonalDataPanel } from '../../settings/PersonalDataPanel'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { standardsPath } from '../paths'
import { canManageKnowledge } from './model'
import { KnowledgePanel } from './KnowledgePanel'
import { KnowledgeSources } from './KnowledgeSources'
import { RefuseSecretFilesPanel } from './RefuseSecretFilesPanel'
import { canDecideKnowledge } from './sources-model'
import { useCanConnectPlaces } from './use-can-connect'

export default function OrgKnowledgePage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const canConnect = useCanConnectPlaces(org)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('specs.knowledge.org.title')}>{t('specs.knowledge.org.intro')}</SettingsPageHeading>
      <p className="text-label-sm">
        {t('specs.standards.fromKnowledge')} <ShellLink href={standardsPath(org.slug)} className="underline underline-offset-2" data-standards-link="">{t('specs.standards.title')}</ShellLink>
      </p>
      <KnowledgeSources key={`${org.orgId}:sources`} scope={{ orgId: org.orgId, projectId: null }} canManage={canManageKnowledge({ orgRole: org.role })} canDecide={canDecideKnowledge({ orgRole: org.role })} canConnect={canConnect} orgSlug={org.slug} client={platform} />
      <KnowledgePanel key={org.orgId} scope={{ orgId: org.orgId, projectId: null }} canManage={canManageKnowledge({ orgRole: org.role })} client={platform} orgSlug={org.slug} />
      <SettingsCard icon={KeyRound} id="settings-knowledge-secret-files" title={t('specs.knowledge.secretFiles.title')}>
        <RefuseSecretFilesPanel canEdit={roleAllows(org.role, 'org.update')} />
      </SettingsCard>
      <SettingsCard icon={ShieldAlert} id="settings-knowledge-personal-data" title={t('specs.personalData.policy.title')}>
        <PersonalDataPanel key={org.orgId} canEdit={roleAllows(org.role, 'org.update')} />
      </SettingsCard>
    </SettingsColumn>
  )
}
