/**
 * The Specs area (SPC-16 step 1): WEB-01's shell reserves `/o/:orgSlug/specs/*` and renders `SpecsArea` (loaded the
 * first time a Specs page shows, inside `SignedInRoute`, `OrgRoute` and the `specs.enabled` flag), which reads the
 * rest of the address with `matchSpecsRoute` (`paths.ts`) and shows its page. An address that cannot exist is
 * WEB-01's not-found page without a request; a key or slug that does not resolve is the same page after the request.
 *
 * It also registers the `specs.` inbox links (`notification-links.ts`), which `notifications/runtime.ts` imports too.
 */
import { lazy, useEffect } from 'react'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import './notification-links'
import './components/segments.css'
import { SpecsPageContext } from './areas/places'
import { SpecsPageBoundary } from './components/SpecsPageBoundary'
import { useNewScreens } from './hooks/useNewScreens'
import { matchSpecsRoute, projectPath, projectSettingsPath, specStartPath, type SpecsRoute } from './paths'
import { SpecsSearchBar } from './search/SearchBox'
import { AgentDrawerHost } from './agent/chat/AgentDrawer'
import { SideSheetHost } from './components/SideSheet'
import SpecsHomePage from './pages/SpecsHomePage'
import { DocumentFileDialogHost } from './doc-files/DocumentFileDialog'

// Each page loads when it is first opened, so that no page waits for the code of all the others. Only the area's home
// comes with this file.
const SpecStartPage = lazy(() => import('./start/SpecStartPage'))
const SearchPage = lazy(() => import('./search/SearchPage'))
const AskAgentPage = lazy(() => import('./agent/chat/AskAgentPage'))
const AutomationPage = lazy(() => import('./automations/AutomationPage'))
const AutomationRunPage = lazy(() => import('./automations/AutomationRunPage'))
const AutomationRunsPage = lazy(() => import('./automations/AutomationRunsPage'))
const AutomationsPage = lazy(() => import('./automations/AutomationsPage'))
const ConnectAgentPage = lazy(() => import('./connect-agent/ConnectAgentPage'))
const FeedbackDeskPage = lazy(() => import('./feedback/desk/FeedbackDeskPage'))
const FeedbackConnectPage = lazy(() => import('./feedback/connect/ConnectPage'))
const FeedbackInboxPage = lazy(() => import('./feedback/FeedbackInboxPage'))
const FeedbackItemPage = lazy(() => import('./feedback/FeedbackItemPage'))
const ThemePage = lazy(() => import('./feedback/ThemePage'))
const CompareCasesPage = lazy(() => import('./feedback/CompareCasesPage'))
const ThemesPage = lazy(() => import('./feedback/ThemesPage'))
const KnowledgePage = lazy(() => import('./knowledge/KnowledgePage'))
const KnowledgeScreen = lazy(() => import('./knowledge/KnowledgeScreen'))
const LibrarySkillPage = lazy(() => import('./skills-library/LibrarySkillPage'))
const SkillsLibraryPage = lazy(() => import('./skills-library/SkillsLibraryPage'))
const StandardsPage = lazy(() => import('./standards/StandardsPage'))
const OdditiesPage = lazy(() => import('./open-points/OdditiesPage'))
const OpenPointPage = lazy(() => import('./open-points/OpenPointPage'))
const DifferencePage = lazy(() => import('./differences/DifferencePage'))
const DifferencesPage = lazy(() => import('./differences/DifferencesPage'))
const OpenPointsPage = lazy(() => import('./open-points/OpenPointsPage'))
const CheckProgressPage = lazy(() => import('./rule-checks/CheckProgressPage'))
const InterviewPage = lazy(() => import('./expert-interviews/InterviewPage'))
const RuleChecksPage = lazy(() => import('./rule-checks/RuleChecksPage'))
const WaitingQuestionsPage = lazy(() => import('./source-questions/WaitingQuestionsPage'))
const SourcesToCheckPage = lazy(() => import('./sources-to-check/SourcesToCheckPage'))
const ChangeRequestPage = lazy(() => import('./change-requests/ChangeRequestPage'))
const ChangeRequestsPage = lazy(() => import('./change-requests/ChangeRequestsPage'))
const StageListPage = lazy(() => import('./home/StageListPage'))
const WaitsPage = lazy(() => import('./home/WaitsPage'))
const RequirementsWithoutSourcePage = lazy(() => import('./without-source/RequirementsWithoutSourcePage'))
const DemandsPage = lazy(() => import('./demands/DemandsPage'))
const ReleaseComparePage = lazy(() => import('./releases/ReleaseComparePage'))
const ReleasePage = lazy(() => import('./releases/ReleasePage'))
const ReleasesPage = lazy(() => import('./releases/ReleasesPage'))
const AllToolsPage = lazy(() => import('./pages/AllToolsPage'))
const NewProjectPage = lazy(() => import('./pages/NewProjectPage'))
const ProjectHomePage = lazy(() => import('./pages/ProjectHomePage'))
const ProjectSettingsPage = lazy(() => import('./pages/ProjectSettingsPage'))
const NewChangePage = lazy(() => import('./new-change/NewChangePage'))
const RequirementsPage = lazy(() => import('./pages/RequirementsPage'))
const SpecPage = lazy(() => import('./editor/SpecPage'))
const SharedDocumentPage = lazy(() => import('./shares/SharedDocumentPage'))
const KnowledgeNotePage = lazy(() => import('./knowledge/KnowledgeNotePage'))
const ProductPage = lazy(() => import('./product-docs/ProductPage'))
const ProjectDocPage = lazy(() => import('./product-docs/ProjectDocPage'))
const DesignComponentPage = lazy(() => import('./design-docs/DesignComponentPage'))
const CodeUsesPage = lazy(() => import('./code-uses/CodeUsesPage'))
const ConfigTablePage = lazy(() => import('./config-tables/ConfigTablePage'))
const ConfigTablesPage = lazy(() => import('./config-tables/ConfigTablesPage'))
const UnusedCodePage = lazy(() => import('./unused-code/UnusedCodePage'))
const DatabaseImportPage = lazy(() => import('./database/DatabaseImportPage'))
const UploadedCodePage = lazy(() => import('./uploads/UploadedCodePage'))
const DesignPage = lazy(() => import('./design-docs/DesignPage'))
const SkillsPage = lazy(() => import('./skills/SkillsPage'))
const IndexPage = lazy(() => import('./contents/IndexPage'))
const FeaturesPage = lazy(() => import('./features/FeaturesPage'))
const ProjectHistoryPage = lazy(() => import('./versions/ProjectHistoryPage'))
const WorkItemPage = lazy(() => import('./items/WorkItemPage'))
const CloudRunPage = lazy(() => import('./items/run/CloudRunPage'))
const TestCasePage = lazy(() => import('./tests/TestCasePage'))
const TestCasesPage = lazy(() => import('./tests/TestCasesPage'))
const TestBugPage = lazy(() => import('./tests/TestBugPage'))
const TestBugsPage = lazy(() => import('./tests/TestBugsPage'))
const TestLinksPage = lazy(() => import('./tests/TestLinksPage'))
const AiTestSetsPage = lazy(() => import('./tests/ai/AiTestSetsPage'))
const AiTestSetPage = lazy(() => import('./tests/ai/AiTestSetPage'))
const TestDataPage = lazy(() => import('./tests/data/TestDataPage'))
const TestDataSetPage = lazy(() => import('./tests/data/TestDataSetPage'))
const TestRunPage = lazy(() => import('./tests/TestRunPage'))
const TestRunsPage = lazy(() => import('./tests/TestRunsPage'))
const DocumentFilePage = lazy(() => import('./doc-files/DocumentFilePage'))
const SecurityFindingPage = lazy(() => import('./security/SecurityFindingPage'))
const SecurityFindingsPage = lazy(() => import('./security/SecurityFindingsPage'))
const ProgrammePage = lazy(() => import('./programmes/ProgrammePage'))
const ProgrammeReleasePage = lazy(() => import('./programmes/ProgrammeReleasePage'))
const ProgrammeReleasesPage = lazy(() => import('./programmes/ProgrammeReleasesPage'))
const ProgrammeWeekPage = lazy(() => import('./programmes/ProgrammeWeekPage'))
const ProgrammeWeeksPage = lazy(() => import('./programmes/ProgrammeWeeksPage'))
const RequestPage = lazy(() => import('./requests/RequestPage'))
const RequestsPage = lazy(() => import('./requests/RequestsPage'))
const WaitingTextsPage = lazy(() => import('./restricted/WaitingTextsPage'))
const UrgentFixesPage = lazy(() => import('./urgent/UrgentFixesPage'))
const UrgentFixPage = lazy(() => import('./urgent/UrgentFixPage'))
const MyWorkPage = lazy(() => import('./views/MyWorkPage'))
const EpicsPage = lazy(() => import('./plan/EpicsPage'))
const WorkItemsPage = lazy(() => import('./views/WorkItemsPage'))
const ParityPage = lazy(() => import('./parity/ParityPage'))
const CutoverPage = lazy(() => import('./cutover/CutoverPage'))
const MergePage = lazy(() => import('./merge/MergePage'))
const RecoveryPage = lazy(() => import('./recovery/RecoveryPage'))
const OldSystemPage = lazy(() => import('./old-system/OldSystemPage'))
const WordChangesPage = lazy(() => import('./word-changes/WordChangesPage'))
const PlacesPage = lazy(() => import('./places/PlacesPage'))
const CompareSystemsPage = lazy(() => import('./compare-systems/CompareSystemsPage'))
const ComparisonPage = lazy(() => import('./compare-systems/ComparisonPage'))
const SharedRequirementsPage = lazy(() => import('./shared-requirements/SharedRequirementsPage'))
const SharedRequirementPage = lazy(() => import('./shared-requirements/SharedRequirementPage'))
const PlatformUpgradesPage = lazy(() => import('./platform-upgrades/UpgradesPage'))
const PlatformUpgradePage = lazy(() => import('./platform-upgrades/UpgradePage'))
const MeasurementsPage = lazy(() => import('./measurements/MeasurementsPage'))
const ResultsPage = lazy(() => import('./results/ResultsPage'))
const OrgResultsPage = lazy(async () => ({ default: (await import('./results/ResultsPage')).OrgResultsPage }))
const LostProgramsPage = lazy(() => import('./lost-programs/LostProgramsPage'))
const LostProgramPage = lazy(() => import('./lost-programs/LostProgramPage'))
const WhatChangedPage = lazy(() => import('./what-changed/WhatChangedPage'))
const OldSpecsPage = lazy(() => import('./old-specs/OldSpecsPage'))
const ForksPage = lazy(() => import('./forks/ForksPage'))
const SecondLookPage = lazy(() => import('./second-look/SecondLookPage'))
const QualityEntriesPage = lazy(() => import('./quality/QualityEntriesPage'))
const OwnTopicsPage = lazy(() => import('./topics/OwnTopicsPage'))
const TopicsPage = lazy(() => import('./topics/TopicsPage'))
const QuestionSetsPage = lazy(() => import('./question-sets/QuestionSetsPage'))
const QuestionSetPage = lazy(() => import('./question-sets/QuestionSetPage'))
const AnswersPage = lazy(() => import('./question-sets/AnswersPage'))
const OrgControlsPage = lazy(() => import('./controls/OrgControlsPage'))
const ScopePage = lazy(() => import('./scope/ScopePage'))
const GoalsPage = lazy(() => import('./goals/GoalsPage'))
const KnowledgeFilePage = lazy(() => import('./knowledge/KnowledgeFilePage'))

export { matchSpecsRoute, type SpecsRoute } from './paths'

/**
 * The area: SPC-14's search box above pages that do not place it in their own layout,
 * then the page. AGT-1: the agent drawer beside a project's pages (it stays while the person moves between them; at
 * 1280 px and wider the page narrows beside it).
 */
export function SpecsArea({ params }: ShellPageProps) {
  const route = matchSpecsRoute(params['*'] ?? '')
  const hasOwnSearch = route.page === 'home' || route.page === 'start' || route.page === 'search' || route.page === 'knowledgeNote' || route.page === 'newProject' || route.page === 'newProgramme' || route.page === 'myWork'
    || route.page === 'connectAgent' || route.page === 'skillsLibrary' || route.page === 'standards' || route.page === 'qualityQuestions' || route.page === 'orgTopics' || route.page === 'orgControls' || route.page === 'compareSystems' || route.page === 'comparison' || route.page === 'orgResults' || 'key' in route
  return (
    <ScrollDialogBodyContext.Provider value={'key' in route || route.page === 'knowledgeNote' || route.page === 'sharedDocument'}>
      <div className="relative flex min-h-full min-w-0" data-specs-area="">
        <SpecsPageContext.Provider value={route.page}>
          <SpecsPageBoundary key={'key' in route ? route.key : 'organisation'} route={route} above={<>
            <SideSheetHost />
            {!hasOwnSearch && route.page !== 'notFound' && <SpecsSearchBar />}
          </>}>
            <SpecsPage route={route} />
          </SpecsPageBoundary>
        </SpecsPageContext.Provider>
        <AgentDrawerHost />
        <DocumentFileDialogHost place={params['*'] ?? ''} />
      </div>
    </ScrollDialogBodyContext.Provider>
  )
}

/** All tools is a page of the new screens only (SHL-1): with the switch off its address leads to the project. */
function ToProjectHome({ projectKey }: { projectKey: string }) {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(projectPath(org.slug, projectKey), { replace: true }), [org.slug, projectKey])
  return null
}

function ToSpecStart({ projectKey }: { projectKey: string }) {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(specStartPath(org.slug, projectKey), { replace: true }), [org.slug, projectKey])
  return null
}

/** Connect is a page of the new screens only (BTN-3): with the switch off its address leads to the settings of the form. */
function ToFormSettings({ projectKey }: { projectKey: string }) {
  const org = useCurrentOrg()
  useEffect(() => navigateShell(projectSettingsPath(org.slug, projectKey, 'feedback-form'), { replace: true }), [org.slug, projectKey])
  return null
}

function SpecsPage({ route }: { route: SpecsRoute }) {
  const newScreens = useNewScreens()
  switch (route.page) {
    case 'home':
      return <SpecsHomePage />
    case 'start':
      return <SpecStartPage />
    case 'search':
      return <SearchPage />
    case 'newProject':
      return <NewProjectPage key="project" />
    case 'newProgramme':
      return <NewProjectPage key="programme" kind="programme" />
    case 'programme':
      return <ProgrammePage key={`${route.key}/programme`} projectKey={route.key} />
    case 'programmeReleases':
      return <ProgrammeReleasesPage key={`${route.key}/programme/releases`} projectKey={route.key} />
    case 'programmeRelease':
      return <ProgrammeReleasePage key={`${route.key}/programme/releases/${route.releaseId}`} projectKey={route.key} releaseId={route.releaseId} />
    case 'programmeWeeks':
      return <ProgrammeWeeksPage key={`${route.key}/programme/weeks`} projectKey={route.key} />
    case 'programmeWeek':
      return <ProgrammeWeekPage key={`${route.key}/programme/weeks/${route.weekId}`} projectKey={route.key} weekId={route.weekId} />
    case 'myWork':
      return <MyWorkPage />
    case 'connectAgent':
      return <ConnectAgentPage />
    case 'skillsLibrary':
      return <SkillsLibraryPage />
    case 'orgResults':
      return <OrgResultsPage />
    case 'standards':
      return <StandardsPage />
    case 'qualityQuestions':
      return <QualityEntriesPage />
    case 'orgTopics':
      return <OwnTopicsPage />
    case 'orgControls':
      return <OrgControlsPage />
    case 'compareSystems':
      return <CompareSystemsPage />
    case 'comparison':
      return <ComparisonPage key={route.comparisonId} comparisonId={route.comparisonId} />
    case 'librarySkill':
      return <LibrarySkillPage key={route.skillId} skillId={route.skillId} />
    case 'sharedDocument':
      return <SharedDocumentPage key={route.documentId} documentId={route.documentId} />
    case 'knowledgeNote':
      return <KnowledgeNotePage key={route.documentId} documentId={route.documentId} />
    case 'project':
      return <ProjectHomePage key={route.key} projectKey={route.key} />
    case 'requirements':
      return newScreens ? <RequirementsPage key={`${route.key}/requirements`} projectKey={route.key} /> : <ProjectHomePage key={route.key} projectKey={route.key} />
    case 'newChange':
      return newScreens ? <NewChangePage key={`${route.key}/new`} projectKey={route.key} /> : <ToSpecStart projectKey={route.key} />
    case 'tools':
      return newScreens ? <AllToolsPage key={`${route.key}/tools`} projectKey={route.key} /> : <ToProjectHome projectKey={route.key} />
    case 'settings':
      return <ProjectSettingsPage key={route.key} projectKey={route.key} tab={route.tab} />
    case 'spec':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={route.documentKind} />
    case 'contract':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={null} contractId={route.documentId} />
    case 'specImpact':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={null} impact />
    case 'specPlan':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={null} plan />
    case 'product':
      return <ProductPage key={`${route.key}/product`} projectKey={route.key} />
    case 'projectDoc':
      return <ProjectDocPage key={`${route.key}/product/${route.name}`} projectKey={route.key} name={route.name} />
    case 'design':
      return <DesignPage key={`${route.key}/design`} projectKey={route.key} />
    case 'designDoc':
      return <ProjectDocPage key={`${route.key}/design/${route.name}`} projectKey={route.key} name={route.name} tab="design" />
    case 'skills':
      return <SkillsPage key={`${route.key}/skills`} projectKey={route.key} />
    case 'skill':
      return <ProjectDocPage key={`${route.key}/skills/${route.name}`} projectKey={route.key} name={route.name} tab="skills" />
    case 'contents':
      return <IndexPage key={`${route.key}/contents`} projectKey={route.key} folderId={route.folderId} />
    case 'features':
      return <FeaturesPage key={`${route.key}/features`} projectKey={route.key} />
    case 'feature':
      return <ProjectDocPage key={`${route.key}/features/${route.name}`} projectKey={route.key} name={route.name} tab="features" />
    case 'secondLook':
      return <SecondLookPage key={`${route.key}/features/${route.name}/second-look`} projectKey={route.key} name={route.name} />
    case 'designComponent':
      return <DesignComponentPage key={`${route.key}/design/components/${route.name}`} projectKey={route.key} name={route.name} />
    case 'databaseImport':
      return <DatabaseImportPage key={`${route.key}/database/${route.importId}`} projectKey={route.key} importId={route.importId} />
    case 'uploadedCode':
      return <UploadedCodePage key={`${route.key}/upload/${route.importId}`} projectKey={route.key} importId={route.importId} />
    case 'codeUses':
      return <CodeUsesPage key={`${route.key}/uses`} projectKey={route.key} />
    case 'unusedCode':
      return <UnusedCodePage key={`${route.key}/unused-code`} projectKey={route.key} />
    case 'configTables':
      return <ConfigTablesPage key={`${route.key}/config-tables`} projectKey={route.key} />
    case 'configTable':
      return <ConfigTablePage key={`${route.key}/config-tables/${route.tableId}`} projectKey={route.key} tableId={route.tableId} />
    case 'history':
      return <ProjectHistoryPage key={route.key} projectKey={route.key} />
    case 'knowledge':
      return newScreens ? <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} /> : <KnowledgePage key={route.key} projectKey={route.key} />
    case 'knowledgeFile':
      // on the new screens a file opens beside the others (KNW-1)
      return newScreens ? <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} fileId={route.fileId} /> : <KnowledgeFilePage key={`${route.key}/knowledge/${route.fileId}`} projectKey={route.key} fileId={route.fileId} />
    case 'drawings':
    case 'drawing':
      // KNW-5: beside the files in the same way; there is no such page on the screens of before
      return newScreens ? <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} drawingId={route.page === 'drawing' ? route.drawingId : null} /> : <NotFoundPage />
    case 'orgKnowledgeFile':
      return <KnowledgeFilePage key={route.fileId} projectKey={null} fileId={route.fileId} />
    case 'ask':
      return <AskAgentPage key={`${route.key}/ask`} projectKey={route.key} />
    case 'automations':
      return <AutomationsPage key={`${route.key}/automations`} projectKey={route.key} />
    case 'automation':
      return <AutomationPage key={`${route.key}/automations/${route.automationId ?? 'new'}`} projectKey={route.key} automationId={route.automationId} />
    case 'automationRuns':
      return <AutomationRunsPage key={`${route.key}/automations/runs`} projectKey={route.key} />
    case 'automationRun':
      return <AutomationRunPage key={`${route.key}/automations/runs/${route.runId}`} projectKey={route.key} runId={route.runId} />
    case 'items':
      return <WorkItemsPage key={route.key} projectKey={route.key} kind={route.view ?? 'table'} />
    case 'epics':
      return <EpicsPage key={`${route.key}/epics`} projectKey={route.key} />
    case 'item':
      return <WorkItemPage key={`${route.key}/${route.itemKey}`} projectKey={route.key} itemKey={route.itemKey} />
    case 'itemRun':
      // The screens of before have no page for a run: its item shows it
      return newScreens ? <CloudRunPage key={`${route.key}/${route.itemKey}/${route.runId}`} projectKey={route.key} itemKey={route.itemKey} runId={route.runId} /> : <WorkItemPage key={`${route.key}/${route.itemKey}`} projectKey={route.key} itemKey={route.itemKey} />
    case 'tests':
      return <TestCasesPage key={`${route.key}/tests`} projectKey={route.key} />
    case 'testCase':
      return <TestCasePage key={`${route.key}/tests/${route.number}`} projectKey={route.key} number={route.number} />
    case 'testRuns':
      return <TestRunsPage key={`${route.key}/tests/runs`} projectKey={route.key} />
    case 'testRun':
      return <TestRunPage key={`${route.key}/tests/runs/${route.runId}`} projectKey={route.key} runId={route.runId} />
    case 'testBugs':
      return <TestBugsPage key={`${route.key}/tests/bugs`} projectKey={route.key} />
    case 'testBug':
      return <TestBugPage key={`${route.key}/tests/bugs/${route.number}`} projectKey={route.key} number={route.number} />
    case 'aiTestSets':
      return <AiTestSetsPage key={`${route.key}/tests/ai`} projectKey={route.key} />
    case 'aiTestSet':
      return <AiTestSetPage key={`${route.key}/tests/ai/${route.setId}`} projectKey={route.key} setId={route.setId} />
    case 'testData':
      return <TestDataPage key={`${route.key}/tests/data`} projectKey={route.key} />
    case 'testDataSet':
      return <TestDataSetPage key={`${route.key}/tests/data/${route.setId}`} projectKey={route.key} setId={route.setId} />
    case 'testLinks':
      return <TestLinksPage key={`${route.key}/tests/links`} projectKey={route.key} />
    case 'documentFile':
      return <DocumentFilePage key={`${route.key}/files/${route.fileId}`} projectKey={route.key} fileId={route.fileId} />
    case 'securityFindings':
      return <SecurityFindingsPage key={`${route.key}/security`} projectKey={route.key} />
    case 'securityFinding':
      return <SecurityFindingPage key={`${route.key}/security/${route.findingId}`} projectKey={route.key} findingId={route.findingId} />
    case 'ruleChecks':
      return <RuleChecksPage key={`${route.key}/checks`} projectKey={route.key} />
    case 'ruleCheckProgress':
      return <CheckProgressPage key={`${route.key}/checks/progress`} projectKey={route.key} />
    case 'expertInterview':
      return <InterviewPage key={`${route.key}/checks/interviews/${route.interviewId}`} projectKey={route.key} interviewId={route.interviewId} />
    case 'sourcesToCheck':
      return <SourcesToCheckPage key={`${route.key}/sources-to-check`} projectKey={route.key} />
    case 'sourceQuestions':
      return <WaitingQuestionsPage key={`${route.key}/questions`} projectKey={route.key} />
    case 'requirementsWithoutSource':
      return <RequirementsWithoutSourcePage key={`${route.key}/requirements-without-source`} projectKey={route.key} />
    case 'stageList':
      return <StageListPage key={`${route.key}/progress/${route.stage}`} projectKey={route.key} stage={route.stage} />
    case 'waits':
      return <WaitsPage key={`${route.key}/waits`} projectKey={route.key} />
    case 'results':
      return <ResultsPage key={`${route.key}/results`} projectKey={route.key} />
    case 'openPoints':
      return <OpenPointsPage key={`${route.key}/open-points`} projectKey={route.key} />
    case 'oddities':
      return <OdditiesPage key={`${route.key}/oddities`} projectKey={route.key} />
    case 'differences':
      return <DifferencesPage key={`${route.key}/differences`} projectKey={route.key} />
    case 'difference':
      return <DifferencePage key={`${route.key}/differences/${route.number}`} projectKey={route.key} number={route.number} />
    case 'openPoint':
      return <OpenPointPage key={`${route.key}/open-points/${route.number}`} projectKey={route.key} number={route.number} />
    case 'parity':
      return <ParityPage key={`${route.key}/parity`} projectKey={route.key} />
    case 'merge':
      return <MergePage key={`${route.key}/merge`} projectKey={route.key} />
    case 'cutover':
      return <CutoverPage key={`${route.key}/switch-over`} projectKey={route.key} />
    case 'recovery':
      return <RecoveryPage key={`${route.key}/recovery`} projectKey={route.key} />
    case 'oldSystem':
      // before the switch the long recovery runs are the page of an old system
      return newScreens ? <OldSystemPage key={`${route.key}/old-system`} projectKey={route.key} /> : <RecoveryPage key={`${route.key}/recovery`} projectKey={route.key} />
    case 'wordChanges':
      return newScreens ? <WordChangesPage key={`${route.key}/old-system/words`} projectKey={route.key} /> : <RecoveryPage key={`${route.key}/recovery`} projectKey={route.key} />
    case 'sharedRequirements':
      return <SharedRequirementsPage key={`${route.key}/shared-requirements`} projectKey={route.key} />
    case 'sharedRequirement':
      return <SharedRequirementPage key={`${route.key}/shared-requirements/${route.sharedId}`} projectKey={route.key} sharedId={route.sharedId} />
    case 'platformUpgrades':
      return <PlatformUpgradesPage key={`${route.key}/upgrades`} projectKey={route.key} />
    case 'platformUpgrade':
      return <PlatformUpgradePage key={`${route.key}/upgrades/${route.upgradeId}`} projectKey={route.key} upgradeId={route.upgradeId} />
    case 'measurements':
      return <MeasurementsPage key={`${route.key}/measurements`} projectKey={route.key} />
    case 'lostPrograms':
      return <LostProgramsPage key={`${route.key}/lost-programs`} projectKey={route.key} />
    case 'lostProgram':
      return <LostProgramPage key={route.programId} projectKey={route.key} programId={route.programId} />
    case 'places':
      return <PlacesPage key={`${route.key}/places`} projectKey={route.key} />
    case 'topics':
      return <TopicsPage key={`${route.key}/topics`} projectKey={route.key} />
    case 'questionSets':
      return <QuestionSetsPage key={`${route.key}/question-sets`} projectKey={route.key} />
    case 'questionAnswers':
      return <AnswersPage key={`${route.key}/question-sets/answers`} projectKey={route.key} />
    // one key for all of them: a new set that is stored gets its own address and keeps the form
    case 'questionSet':
      return <QuestionSetPage key={`${route.key}/question-set`} projectKey={route.key} setId={route.setId} />
    case 'whatChanged':
      return <WhatChangedPage key={`${route.key}/what-changed`} projectKey={route.key} />
    case 'oldSpecs':
      return <OldSpecsPage key={`${route.key}/old-specs`} projectKey={route.key} planId={route.plan} />
    case 'forks':
      return <ForksPage key={`${route.key}/forks`} projectKey={route.key} />
    case 'scope':
      return <ScopePage key={`${route.key}/scope`} projectKey={route.key} />
    case 'goals':
      return <GoalsPage key={`${route.key}/goals`} projectKey={route.key} />
    case 'demands':
      return <DemandsPage key={`${route.key}/demands`} projectKey={route.key} />
    case 'releases':
      return <ReleasesPage key={`${route.key}/releases`} projectKey={route.key} />
    case 'release':
      return <ReleasePage key={`${route.key}/releases/${route.releaseId}`} projectKey={route.key} releaseId={route.releaseId} documentId={route.documentId} />
    case 'releaseCompare':
      return <ReleaseComparePage key={`${route.key}/releases/${route.releaseId}/compare`} projectKey={route.key} releaseId={route.releaseId} />
    case 'changes':
      return <ChangeRequestsPage key={`${route.key}/changes`} projectKey={route.key} />
    case 'change':
      return <ChangeRequestPage key={`${route.key}/changes/${route.number ?? 'new'}`} projectKey={route.key} number={route.number} />
    case 'projectRequests':
      return <RequestsPage key={`${route.key}/requests`} projectKey={route.key} />
    case 'projectRequest':
      return <RequestPage key={`${route.key}/requests/${route.requestId}`} projectKey={route.key} requestId={route.requestId} />
    case 'waitingTexts':
      return <WaitingTextsPage key={`${route.key}/waiting-texts`} projectKey={route.key} />
    case 'urgentFixes':
      return <UrgentFixesPage key={`${route.key}/urgent-fixes`} projectKey={route.key} />
    case 'urgentFix':
      return <UrgentFixPage key={`${route.key}/urgent-fixes/${route.fixId}`} projectKey={route.key} fixId={route.fixId} />
    // on the new screens a theme and a message open beside the same list (FDB-2)
    case 'feedback':
      return newScreens ? <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={null} /> : <FeedbackInboxPage key={`${route.key}/feedback`} projectKey={route.key} />
    case 'feedbackItem':
      return newScreens ? <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={{ kind: 'item', key: route.itemKey }} /> : <FeedbackItemPage key={`${route.key}/${route.itemKey}`} projectKey={route.key} itemKey={route.itemKey} />
    case 'feedbackConnect':
      return newScreens ? <FeedbackConnectPage key={`${route.key}/feedback/connect`} projectKey={route.key} /> : <ToFormSettings projectKey={route.key} />
    case 'themes':
      return <ThemesPage key={`${route.key}/themes`} projectKey={route.key} />
    case 'compareCases':
      return <CompareCasesPage key={`${route.key}/themes/compare`} projectKey={route.key} />
    case 'theme':
      return newScreens ? <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={{ kind: 'theme', key: route.themeKey }} /> : <ThemePage key={`${route.key}/${route.themeKey}`} projectKey={route.key} themeKey={route.themeKey} />
    case 'notFound':
      return <NotFoundPage />
  }
}

export default SpecsArea
