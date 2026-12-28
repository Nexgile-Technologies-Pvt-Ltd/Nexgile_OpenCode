/**
 * The organisation's own knowledge files, `/o/:orgSlug/settings/knowledge` (SAG-02 step 10, a WEB-07 settings page):
 * files every project's search and agents read besides the project's own. Every member reads the list; the
 * organisation's Owners and Admins add, retry and delete (`knowledge.manage`). Searching is on a project's Knowledge
 * page, which finds these files too.
 *
 * SRC-5: above the files, the sources a connection copies them from (KnowledgeSources.tsx), when there is one, and
 * for Owners and Admins the way to connect one (SRC-4.2).
 * SRC-8: and above them what the Admins of projects ask for (SourceAsks.tsx).
 * SRC-15: under the files, what each confidentiality label lets happen to them (KnowledgeLabels.tsx), and above all, for
 * Owners and Admins, that labels wait for a decision.
 * SRC-19: under the files, for Owners and Admins, the files that were removed (RemovedFiles.tsx).
 * DRD-9: under the files, whether a file with a secret is refused (RefuseSecretFilesPanel.tsx).
 * DRD-14: whether a recorded meeting is kept beside its text, while recordings are on (KeepRecordingsPanel.tsx).
 * DSI-6: under that, what the organisation does with personal data that is found (PersonalDataPanel.tsx).
 * OLD-8: and whether its owners may bring real data into tests (RealTestDataPanel.tsx), on the new screens.
 */
import { useEffect, useState } from 'react'
import { ArrowRight, Database, FileX2, KeyRound, Mic, Scale, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { roleAllows, type KnowledgeSource } from '@nexgile/platform-client'
import { PersonalDataPanel } from '../../settings/PersonalDataPanel'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'
import { standardsPath } from '../paths'
import { TEST_DATA_FLAG } from '../tests/data/model'
import { RealTestDataPanel } from '../tests/data/RealTestDataPanel'
import { canConnectPlaces } from './choose-model'
import { canManageKnowledge } from './model'
import { KeepRecordingsPanel } from './KeepRecordingsPanel'
import { KnowledgeLabels, UndecidedLabels } from './KnowledgeLabels'
import { KnowledgePanel } from './KnowledgePanel'
import { KnowledgeSources } from './KnowledgeSources'
import { KNOWLEDGE_RECORDINGS_FLAG } from './recordings-model'
import { RefuseSecretFilesPanel } from './RefuseSecretFilesPanel'
import { canEraseKnowledge, REMOVED_ANCHOR } from './removal-model'
import { RemovedFiles } from './RemovedFiles'
import { SourceAsks } from './SourceAsks'
import { canDecideKnowledge } from './sources-model'
import { useCanConnectPlaces } from './use-can-connect'

/** The card's heading with the focus, for a person who came for the removed files. */
function showRemoved() {
  const heading = document.getElementById(REMOVED_ANCHOR)
  if (!heading) return
  heading.tabIndex = -1
  heading.scrollIntoView({ block: 'start' })
  heading.focus({ preventScroll: true })
}

export default function OrgKnowledgePage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const canConnect = useCanConnectPlaces(org)
  // SRC-16: whoever says what a connection copies says how much it counts
  const canApprove = canConnectPlaces(org.role)
  const canErase = canEraseKnowledge(org.role)
  const recordingsOn = useFlag(KNOWLEDGE_RECORDINGS_FLAG, org.orgId)
  const isNew = useNewScreens()
  const testDataOn = useFlag(TEST_DATA_FLAG, org.orgId) && isNew
  const [removedRound, setRemovedRound] = useState(0)
  useEffect(() => {
    if (canErase && window.location.hash === `#${REMOVED_ANCHOR}`) showRemoved()
  }, [canErase])
  const [reread, setReread] = useState(0)
  const [sources, setSources] = useState<readonly KnowledgeSource[]>([])
  const [sharedRound, setSharedRound] = useState(0)
  const [undecidedLabels, setUndecidedLabels] = useState(0)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('specs.knowledge.org.title')}>{t('specs.knowledge.org.intro')}</SettingsPageHeading>
      <ShellLink href={standardsPath(org.slug)} className="flex items-center gap-3 rounded-lg border border-border bg-sunken px-4 py-3 text-label-sm no-underline hover:bg-accent-tint" data-standards-link="">
        <Scale aria-hidden="true" className="size-4 shrink-0 text-accent" />
        <span className="min-w-0 flex-1 wrap-anywhere">
          {t('specs.standards.fromKnowledge')} <span className="font-semibold text-accent">{t('specs.standards.title')}</span>
        </span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-accent" />
      </ShellLink>
      <UndecidedLabels count={undecidedLabels} />
      {canConnect && <SourceAsks key={`${org.orgId}:asks`} orgId={org.orgId} sources={sources} round={reread} client={platform} onShared={() => setSharedRound((round) => round + 1)} />}
      <KnowledgeSources key={`${org.orgId}:sources`} scope={{ orgId: org.orgId, projectId: null }} canManage={canManageKnowledge({ orgRole: org.role })} canDecide={canDecideKnowledge({ orgRole: org.role })} canConnect={canConnect} canApprove={canApprove} orgSlug={org.slug} client={platform} onFilesChanged={() => setReread((n) => n + 1)} onRead={(answer) => setSources(answer.sources)} round={sharedRound} />
      <KnowledgePanel key={org.orgId} scope={{ orgId: org.orgId, projectId: null }} canManage={canManageKnowledge({ orgRole: org.role })} client={platform} orgSlug={org.slug} canErase={canErase} canApprove={canApprove} onErased={() => setRemovedRound((round) => round + 1)} onShowRemoved={showRemoved} reread={reread} />
      <KnowledgeLabels key={`${org.orgId}:labels`} orgId={org.orgId} client={platform} onChanged={() => setReread((n) => n + 1)} onUndecided={setUndecidedLabels} />
      {canErase && (
        <SettingsCard icon={FileX2} id={REMOVED_ANCHOR} title={t('specs.knowledge.removal.report.title')} subtitle={t('specs.knowledge.removal.report.intro')}>
          <RemovedFiles key={`${org.orgId}:${removedRound}`} orgId={org.orgId} client={platform} />
        </SettingsCard>
      )}
      <SettingsCard icon={KeyRound} id="settings-knowledge-secret-files" title={t('specs.knowledge.secretFiles.title')}>
        <RefuseSecretFilesPanel canEdit={roleAllows(org.role, 'org.update')} />
      </SettingsCard>
      {recordingsOn && (
        <SettingsCard icon={Mic} id="settings-knowledge-recordings" title={t('specs.knowledge.recordings.keep.title')}>
          <KeepRecordingsPanel canEdit={roleAllows(org.role, 'org.update')} />
        </SettingsCard>
      )}
      <SettingsCard icon={ShieldAlert} id="settings-knowledge-personal-data" title={t('specs.personalData.policy.title')}>
        <PersonalDataPanel key={org.orgId} canEdit={roleAllows(org.role, 'org.update')} />
      </SettingsCard>
      {testDataOn && (
        <SettingsCard icon={Database} id="settings-knowledge-real-test-data" title={t('specs.tests.data.realSetting.title')}>
          <RealTestDataPanel canEdit={roleAllows(org.role, 'test_data.real')} />
        </SettingsCard>
      )}
    </SettingsColumn>
  )
}
