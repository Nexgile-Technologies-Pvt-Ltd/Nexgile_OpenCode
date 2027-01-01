/**
 * The Specs area (SPC-16 step 1): WEB-01's shell reserves `/o/:orgSlug/specs/*` and renders `SpecsArea` (loaded the
 * first time a Specs page shows, inside `SignedInRoute`, `OrgRoute` and the `specs.enabled` flag), which reads the
 * rest of the address with `matchSpecsRoute` (`paths.ts`) and shows its page. An address that cannot exist is
 * WEB-01's not-found page without a request; a key or slug that does not resolve is the same page after the request.
 *
 * It also registers the `specs.` inbox links (`notification-links.ts`), which `notifications/runtime.ts` imports too.
 */
import { useLayoutEffect, useRef, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { useFlag } from '../shell/flags'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import { useKeptPlaces } from '../shell/kept-place'
import type { ShellPageProps } from '../shell/routes'
import { UsesNoAiPage } from '../shell/UsesNoAiPage'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import './notification-links'
import './components/segments.css'
import { SpecsPageContext } from './areas/places'
import { lazyPage } from './components/lazy-page'
import { SpecsPageBoundary } from './components/SpecsPageBoundary'
import { PAGE_CODE, pageHere } from './page-code'
import { matchSpecsRoute, type SpecsRoute } from './paths'
import { HeaderSearch } from './search/HeaderSearch'
import { SpecsSearchBar } from './search/SearchBox'
import { AgentDrawerHost } from './agent/chat/AgentDrawer'
import { SideSheetHost } from './components/SideSheet'
import SpecsHomePage from './pages/SpecsHomePage'
import { DocumentFileDialogHost } from './doc-files/DocumentFileDialogHost'

// Each page loads when it is first opened (`page-code.ts`), so that no page waits for the code of all the others. Only the area's home
// comes with this file.
const pageOf = <Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) => lazyPage(load, () => pageHere(load))
const SpecStartPage = pageOf(PAGE_CODE.start)
const SearchPage = pageOf(PAGE_CODE.search)
const AskAgentPage = pageOf(PAGE_CODE.ask)
const AutomationPage = pageOf(PAGE_CODE.automation)
const AutomationRunPage = pageOf(PAGE_CODE.automationRun)
const AutomationRunsPage = pageOf(PAGE_CODE.automationRuns)
const AutomationsPage = pageOf(PAGE_CODE.automations)
const ConnectAgentPage = pageOf(PAGE_CODE.connectAgent)
const FeedbackDeskPage = pageOf(PAGE_CODE.feedback)
const FeedbackConnectPage = pageOf(PAGE_CODE.feedbackConnect)
const CompareCasesPage = pageOf(PAGE_CODE.compareCases)
const ThemesPage = pageOf(PAGE_CODE.themes)
const KnowledgeScreen = pageOf(PAGE_CODE.knowledge)
const LibrarySkillPage = pageOf(PAGE_CODE.librarySkill)
const SkillsLibraryPage = pageOf(PAGE_CODE.skillsLibrary)
const StandardsPage = pageOf(PAGE_CODE.standards)
const OdditiesPage = pageOf(PAGE_CODE.oddities)
const OutsideActionsPage = pageOf(PAGE_CODE.outsideActions)
const OutsideListPage = pageOf(PAGE_CODE.outsideList)
const OpenPointPage = pageOf(PAGE_CODE.openPoint)
const SeveralAnswersPage = pageOf(PAGE_CODE.severalAnswers)
const DifferencePage = pageOf(PAGE_CODE.difference)
const DifferencesPage = pageOf(PAGE_CODE.differences)
const OpenPointsPage = pageOf(PAGE_CODE.openPoints)
const RuleReasonsPage = pageOf(PAGE_CODE.ruleReasons)
const CheckProgressPage = pageOf(PAGE_CODE.ruleCheckProgress)
const InterviewPage = pageOf(PAGE_CODE.expertInterview)
const RuleChecksPage = pageOf(PAGE_CODE.ruleChecks)
const WaitingQuestionsPage = pageOf(PAGE_CODE.sourceQuestions)
const SourcesToCheckPage = pageOf(PAGE_CODE.sourcesToCheck)
const ChangeRequestPage = pageOf(PAGE_CODE.change)
const ChangeRequestsPage = pageOf(PAGE_CODE.changes)
const StageListPage = pageOf(PAGE_CODE.stageList)
const WaitsPage = pageOf(PAGE_CODE.waits)
const RequirementsWithoutSourcePage = pageOf(PAGE_CODE.requirementsWithoutSource)
const DemandsPage = pageOf(PAGE_CODE.demands)
const ReleaseComparePage = pageOf(PAGE_CODE.releaseCompare)
const ReleasePage = pageOf(PAGE_CODE.release)
const ReleasesPage = pageOf(PAGE_CODE.releases)
const AllToolsPage = pageOf(PAGE_CODE.tools)
const NewProjectPage = pageOf(PAGE_CODE.newProject)
const ProjectHomePage = pageOf(PAGE_CODE.project)
const ProjectSettingsPage = pageOf(PAGE_CODE.settings)
const NewChangePage = pageOf(PAGE_CODE.newChange)
const RequirementsPage = pageOf(PAGE_CODE.requirements)
const SpecPage = pageOf(PAGE_CODE.spec)
const SharedDocumentPage = pageOf(PAGE_CODE.sharedDocument)
const KnowledgeNotePage = pageOf(PAGE_CODE.knowledgeNote)
const ProductPage = pageOf(PAGE_CODE.product)
const ProjectDocPage = pageOf(PAGE_CODE.projectDoc)
const DesignComponentPage = pageOf(PAGE_CODE.designComponent)
const CodeUsesPage = pageOf(PAGE_CODE.codeUses)
const ConfigTablePage = pageOf(PAGE_CODE.configTable)
const ConfigTablesPage = pageOf(PAGE_CODE.configTables)
const UnusedCodePage = pageOf(PAGE_CODE.unusedCode)
const DatabaseImportPage = pageOf(PAGE_CODE.databaseImport)
const UploadedCodePage = pageOf(PAGE_CODE.uploadedCode)
const DesignPage = pageOf(PAGE_CODE.design)
const SkillsPage = pageOf(PAGE_CODE.skills)
const IndexPage = pageOf(PAGE_CODE.contents)
const FeaturesPage = pageOf(PAGE_CODE.features)
const ProjectHistoryPage = pageOf(PAGE_CODE.history)
const WorkItemPage = pageOf(PAGE_CODE.item)
const CloudRunPage = pageOf(PAGE_CODE.itemRun)
const TestCasePage = pageOf(PAGE_CODE.testCase)
const TestCasesPage = pageOf(PAGE_CODE.tests)
const TestBugPage = pageOf(PAGE_CODE.testBug)
const TestBugsPage = pageOf(PAGE_CODE.testBugs)
const TestLinksPage = pageOf(PAGE_CODE.testLinks)
const AiTestSetsPage = pageOf(PAGE_CODE.aiTestSets)
const AiTestSetPage = pageOf(PAGE_CODE.aiTestSet)
const TestDataPage = pageOf(PAGE_CODE.testData)
const TestDataSetPage = pageOf(PAGE_CODE.testDataSet)
const TestRunPage = pageOf(PAGE_CODE.testRun)
const TestRunsPage = pageOf(PAGE_CODE.testRuns)
const DocumentFilePage = pageOf(PAGE_CODE.documentFile)
const SecurityFindingPage = pageOf(PAGE_CODE.securityFinding)
const SecurityFindingsPage = pageOf(PAGE_CODE.securityFindings)
const ProgrammePage = pageOf(PAGE_CODE.programme)
const ProgrammeReleasePage = pageOf(PAGE_CODE.programmeRelease)
const ProgrammeReleasesPage = pageOf(PAGE_CODE.programmeReleases)
const ProgrammeWeekPage = pageOf(PAGE_CODE.programmeWeek)
const ProgrammeWeeksPage = pageOf(PAGE_CODE.programmeWeeks)
const RequestPage = pageOf(PAGE_CODE.projectRequest)
const RequestsPage = pageOf(PAGE_CODE.projectRequests)
const WaitingTextsPage = pageOf(PAGE_CODE.waitingTexts)
const UrgentFixesPage = pageOf(PAGE_CODE.urgentFixes)
const UrgentFixPage = pageOf(PAGE_CODE.urgentFix)
const MyWorkPage = pageOf(PAGE_CODE.myWork)
const EpicsPage = pageOf(PAGE_CODE.epics)
const PastWorkPage = pageOf(PAGE_CODE.pastWork)
const WorkItemsPage = pageOf(PAGE_CODE.items)
const ParityPage = pageOf(PAGE_CODE.parity)
const CutoverPage = pageOf(PAGE_CODE.cutover)
const MergePage = pageOf(PAGE_CODE.merge)
const TakeOverPage = pageOf(PAGE_CODE.takeOver)
const RecoveryPage = pageOf(PAGE_CODE.recovery)
const RunReportPage = pageOf(PAGE_CODE.runReport)
const OldSystemPage = pageOf(PAGE_CODE.oldSystem)
const WordChangesPage = pageOf(PAGE_CODE.wordChanges)
const VerdictFilePage = pageOf(PAGE_CODE.verdictFile)
const PlacesPage = pageOf(PAGE_CODE.places)
const CompareSystemsPage = pageOf(PAGE_CODE.compareSystems)
const ComparisonPage = pageOf(PAGE_CODE.comparison)
const SharedRequirementsPage = pageOf(PAGE_CODE.sharedRequirements)
const SharedRequirementPage = pageOf(PAGE_CODE.sharedRequirement)
const PlatformUpgradesPage = pageOf(PAGE_CODE.platformUpgrades)
const PlatformUpgradePage = pageOf(PAGE_CODE.platformUpgrade)
const MeasurementsPage = pageOf(PAGE_CODE.measurements)
const ResultsPage = pageOf(PAGE_CODE.results)
const OrgResultsPage = lazyPage(async () => ({ default: (await PAGE_CODE.orgResults()).OrgResultsPage }))
const LostProgramsPage = pageOf(PAGE_CODE.lostPrograms)
const LostProgramPage = pageOf(PAGE_CODE.lostProgram)
const WhatChangedPage = pageOf(PAGE_CODE.whatChanged)
const OldSpecsPage = pageOf(PAGE_CODE.oldSpecs)
const ForksPage = pageOf(PAGE_CODE.forks)
const SecondLookPage = pageOf(PAGE_CODE.secondLook)
const QualityEntriesPage = pageOf(PAGE_CODE.qualityQuestions)
const OwnTopicsPage = pageOf(PAGE_CODE.orgTopics)
const TopicsPage = pageOf(PAGE_CODE.topics)
const QuestionSetsPage = pageOf(PAGE_CODE.questionSets)
const QuestionSetPage = pageOf(PAGE_CODE.questionSet)
const AnswersPage = pageOf(PAGE_CODE.questionAnswers)
const OrgControlsPage = pageOf(PAGE_CODE.orgControls)
const ScopePage = pageOf(PAGE_CODE.scope)
const GoalsPage = pageOf(PAGE_CODE.goals)
const KnowledgeFilePage = pageOf(PAGE_CODE.orgKnowledgeFile)

export { matchSpecsRoute, type SpecsRoute } from './paths'

/**
 * The area: SPC-14's search box above pages that do not place it in their own layout, or in the window's header
 * (`HeaderSearch`), then the page. AGT-1: the agent drawer beside a project's pages (it stays while the person moves between them; at
 * 1280 px and wider the page narrows beside it).
 */
export function SpecsArea({ params }: ShellPageProps) {
  useKeptPlaces()
  const route = matchSpecsRoute(params['*'] ?? '')
  const area = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => fillsFromAbove(area.current!), [])
  const hasOwnSearch = route.page === 'home' || route.page === 'start' || route.page === 'search' || route.page === 'knowledgeNote' || route.page === 'newProject' || route.page === 'newProgramme' || route.page === 'myWork'
    || route.page === 'connectAgent' || route.page === 'skillsLibrary' || route.page === 'standards' || route.page === 'qualityQuestions' || route.page === 'orgTopics' || route.page === 'orgControls' || route.page === 'compareSystems' || route.page === 'comparison' || route.page === 'orgResults' || 'key' in route
  return (
    <ScrollDialogBodyContext.Provider value={'key' in route || route.page === 'knowledgeNote' || route.page === 'sharedDocument'}>
      <div className="relative flex min-h-full min-w-0" data-specs-area="" ref={area}>
        {route.page !== 'search' && <HeaderSearch projectKey={'key' in route ? route.key : null} />}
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




/** The pages that are for agents only: in an organisation that uses no AI their links are gone, and a kept one says why. */
const AGENT_PAGES: ReadonlySet<SpecsRoute['page']> = new Set(['connectAgent', 'skillsLibrary', 'librarySkill', 'skills', 'automations', 'automation', 'automationRuns'])

function SpecsPage({ route }: { route: SpecsRoute }) {
  const { t } = useTranslation()
  const usesAi = useFlag('cloud.ai', useCurrentOrg().orgId)
  return !usesAi && AGENT_PAGES.has(route.page) ? <UsesNoAiPage text={t('web.noAi.page')} /> : <PageOfRoute route={route} />
}

function PageOfRoute({ route }: { route: SpecsRoute }) {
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
      return <RequirementsPage key={`${route.key}/requirements`} projectKey={route.key} />
    case 'newChange':
      return <NewChangePage key={`${route.key}/new`} projectKey={route.key} />
    case 'tools':
      return <AllToolsPage key={`${route.key}/tools`} projectKey={route.key} />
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
      return <IndexPage key={`${route.key}/contents/${route.folderId ?? ''}`} projectKey={route.key} folderId={route.folderId} />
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
      return <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} />
    case 'knowledgeFile':
      // a file opens beside the others (KNW-1)
      return <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} fileId={route.fileId} />
    case 'drawings':
    case 'drawing':
      // KNW-5: beside the files in the same way
      return <KnowledgeScreen key={`${route.key}/knowledge`} projectKey={route.key} drawingId={route.page === 'drawing' ? route.drawingId : null} />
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
    case 'pastWork':
      return <PastWorkPage key={`${route.key}/past-work`} projectKey={route.key} />
    case 'item':
      // one page for all: it goes from one to the next (EAS-3)
      return <WorkItemPage key={`${route.key}/item`} projectKey={route.key} itemKey={route.itemKey} />
    case 'itemRun':
      return <CloudRunPage key={`${route.key}/${route.itemKey}/${route.runId}`} projectKey={route.key} itemKey={route.itemKey} runId={route.runId} />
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
    case 'ruleReasons':
      return <RuleReasonsPage key={`${route.key}/requirements/reasons`} projectKey={route.key} />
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
    case 'outsideActions':
      return <OutsideActionsPage key={`${route.key}/actions`} projectKey={route.key} />
    case 'outsideList':
      return <OutsideListPage key={`${route.key}/actions/${route.listId}`} projectKey={route.key} listId={route.listId} />
    case 'differences':
      return <DifferencesPage key={`${route.key}/differences`} projectKey={route.key} />
    case 'severalAnswers':
      return <SeveralAnswersPage key={`${route.key}/answers/${route.severalId}`} projectKey={route.key} severalId={route.severalId} />
    case 'difference':
      return <DifferencePage key={`${route.key}/differences/${route.number}`} projectKey={route.key} number={route.number} />
    case 'openPoint':
      // one page for all: it goes from one to the next (EAS-3)
      return <OpenPointPage key={`${route.key}/open-point`} projectKey={route.key} number={route.number} />
    case 'parity':
      return <ParityPage key={`${route.key}/parity`} projectKey={route.key} />
    case 'merge':
      return <MergePage key={`${route.key}/merge`} projectKey={route.key} />
    case 'cutover':
      return <CutoverPage key={`${route.key}/switch-over`} projectKey={route.key} />
    case 'takeOver':
      return <TakeOverPage key={`${route.key}/take-over`} projectKey={route.key} />
    case 'recovery':
      return <RecoveryPage key={`${route.key}/recovery`} projectKey={route.key} />
    case 'runReport':
      return <RunReportPage key={`${route.key}/recovery/report`} projectKey={route.key} />
    case 'oldSystem':
      // before the switch the long recovery runs are the page of an old system
      return <OldSystemPage key={`${route.key}/old-system`} projectKey={route.key} />
    case 'verdictFile':
      return <VerdictFilePage key={`${route.key}/old-system/verdicts/${route.fileId}`} projectKey={route.key} sampleId={route.sampleId} fileId={route.fileId} />
    case 'wordChanges':
      return <WordChangesPage key={`${route.key}/old-system/words`} projectKey={route.key} />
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
    // a theme and a message open beside the same list (FDB-2)
    case 'feedback':
      return <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={null} />
    case 'feedbackItem':
      return <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={{ kind: 'item', key: route.itemKey }} />
    case 'feedbackConnect':
      return <FeedbackConnectPage key={`${route.key}/feedback/connect`} projectKey={route.key} />
    case 'themes':
      return <ThemesPage key={`${route.key}/themes`} projectKey={route.key} />
    case 'compareCases':
      return <CompareCasesPage key={`${route.key}/themes/compare`} projectKey={route.key} />
    case 'theme':
      return <FeedbackDeskPage key={`${route.key}/feedback`} projectKey={route.key} open={{ kind: 'theme', key: route.themeKey }} />
    case 'notFound':
      return <NotFoundPage />
  }
}

export default SpecsArea
