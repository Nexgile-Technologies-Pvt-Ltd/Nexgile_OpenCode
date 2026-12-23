/**
 * The Specs area (SPC-16 step 1): WEB-01's shell reserves `/o/:orgSlug/specs/*` and renders `SpecsArea` (loaded the
 * first time a Specs page shows, inside `SignedInRoute`, `OrgRoute` and the `specs.enabled` flag), which reads the
 * rest of the address with `matchSpecsRoute` (`paths.ts`) and shows its page. An address that cannot exist is
 * WEB-01's not-found page without a request; a key or slug that does not resolve is the same page after the request.
 *
 * It also registers the `specs.` inbox links (`notification-links.ts`), which `notifications/runtime.ts` imports too.
 */
import { lazy, Suspense } from 'react'
import NotFoundPage from '../shell/NotFoundPage'
import type { ShellPageProps } from '../shell/routes'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import './notification-links'
import { matchSpecsRoute, type SpecsRoute } from './paths'
import { SpecsSearchBar } from './search/SearchBox'
import SearchPage from './search/SearchPage'
import { AgentDrawerHost } from './agent/chat/AgentDrawer'
import AskAgentPage from './agent/chat/AskAgentPage'
import AutomationPage from './automations/AutomationPage'
import AutomationRunPage from './automations/AutomationRunPage'
import AutomationsPage from './automations/AutomationsPage'
import ConnectAgentPage from './connect-agent/ConnectAgentPage'
import FeedbackInboxPage from './feedback/FeedbackInboxPage'
import FeedbackItemPage from './feedback/FeedbackItemPage'
import ThemePage from './feedback/ThemePage'
import CompareCasesPage from './feedback/CompareCasesPage'
import ThemesPage from './feedback/ThemesPage'
import KnowledgePage from './knowledge/KnowledgePage'
import LibrarySkillPage from './skills-library/LibrarySkillPage'
import SkillsLibraryPage from './skills-library/SkillsLibraryPage'
import StandardsPage from './standards/StandardsPage'
import OpenPointPage from './open-points/OpenPointPage'
import OpenPointsPage from './open-points/OpenPointsPage'
import CheckProgressPage from './rule-checks/CheckProgressPage'
import RuleChecksPage from './rule-checks/RuleChecksPage'
import WaitingQuestionsPage from './source-questions/WaitingQuestionsPage'
import SourcesToCheckPage from './sources-to-check/SourcesToCheckPage'
import ChangeRequestPage from './change-requests/ChangeRequestPage'
import ChangeRequestsPage from './change-requests/ChangeRequestsPage'
import RequirementsWithoutSourcePage from './without-source/RequirementsWithoutSourcePage'
import DemandsPage from './demands/DemandsPage'
import ReleaseComparePage from './releases/ReleaseComparePage'
import ReleasePage from './releases/ReleasePage'
import ReleasesPage from './releases/ReleasesPage'
import NewProjectPage from './pages/NewProjectPage'
import ProjectHomePage from './pages/ProjectHomePage'
import ProjectSettingsPage from './pages/ProjectSettingsPage'
import SpecPage from './editor/SpecPage'
import SharedDocumentPage from './shares/SharedDocumentPage'
import KnowledgeNotePage from './knowledge/KnowledgeNotePage'
import SpecsHomePage from './pages/SpecsHomePage'
import ProductPage from './product-docs/ProductPage'
import ProjectDocPage from './product-docs/ProjectDocPage'
import DesignComponentPage from './design-docs/DesignComponentPage'
import CodeUsesPage from './code-uses/CodeUsesPage'
import DatabaseImportPage from './database/DatabaseImportPage'
import DesignPage from './design-docs/DesignPage'
import SkillsPage from './skills/SkillsPage'
import FeaturesPage from './features/FeaturesPage'
import ProjectHistoryPage from './versions/ProjectHistoryPage'
import WorkItemPage from './items/WorkItemPage'
import TestCasePage from './tests/TestCasePage'
import TestCasesPage from './tests/TestCasesPage'
import TestBugPage from './tests/TestBugPage'
import TestBugsPage from './tests/TestBugsPage'
import TestRunPage from './tests/TestRunPage'
import TestRunsPage from './tests/TestRunsPage'
import { DocumentFileDialogHost } from './doc-files/DocumentFileDialog'
import DocumentFilePage from './doc-files/DocumentFilePage'
import SecurityFindingPage from './security/SecurityFindingPage'
import SecurityFindingsPage from './security/SecurityFindingsPage'
import ProgrammePage from './programmes/ProgrammePage'
import ProgrammeReleasePage from './programmes/ProgrammeReleasePage'
import ProgrammeReleasesPage from './programmes/ProgrammeReleasesPage'
import ProgrammeWeekPage from './programmes/ProgrammeWeekPage'
import ProgrammeWeeksPage from './programmes/ProgrammeWeeksPage'
import RequestPage from './requests/RequestPage'
import RequestsPage from './requests/RequestsPage'
import UrgentFixesPage from './urgent/UrgentFixesPage'
import UrgentFixPage from './urgent/UrgentFixPage'
import MyWorkPage from './views/MyWorkPage'
import WorkItemsPage from './views/WorkItemsPage'

// (with the catalogue of quality targets, which no other page of the area needs at once)
const ParityPage = lazy(() => import('./parity/ParityPage'))
const CutoverPage = lazy(() => import('./cutover/CutoverPage'))
const MergePage = lazy(() => import('./merge/MergePage'))
const RecoveryPage = lazy(() => import('./recovery/RecoveryPage'))
const PlacesPage = lazy(() => import('./places/PlacesPage'))
const WhatChangedPage = lazy(() => import('./what-changed/WhatChangedPage'))
const SecondLookPage = lazy(() => import('./second-look/SecondLookPage'))
const QualityEntriesPage = lazy(() => import('./quality/QualityEntriesPage'))
const OwnTopicsPage = lazy(() => import('./topics/OwnTopicsPage'))
const TopicsPage = lazy(() => import('./topics/TopicsPage'))
const QuestionSetsPage = lazy(() => import('./question-sets/QuestionSetsPage'))
const QuestionSetPage = lazy(() => import('./question-sets/QuestionSetPage'))
const AnswersPage = lazy(() => import('./question-sets/AnswersPage'))
const OrgControlsPage = lazy(() => import('./controls/OrgControlsPage'))
const ScopePage = lazy(() => import('./scope/ScopePage'))
const KnowledgeFilePage = lazy(() => import('./knowledge/KnowledgeFilePage'))

export { matchSpecsRoute, type SpecsRoute } from './paths'

/**
 * The area: SPC-14's search box above pages that do not place it in their own layout,
 * then the page. AGT-1: the agent drawer beside a project's pages (it stays while the person moves between them; at
 * 1280 px and wider the page narrows beside it).
 */
export function SpecsArea({ params }: ShellPageProps) {
  const route = matchSpecsRoute(params['*'] ?? '')
  const hasOwnSearch = route.page === 'home' || route.page === 'search' || route.page === 'newProject' || route.page === 'newProgramme' || route.page === 'myWork'
    || route.page === 'connectAgent' || route.page === 'skillsLibrary' || route.page === 'standards' || route.page === 'qualityQuestions' || route.page === 'orgTopics' || route.page === 'orgControls' || 'key' in route
  return (
    <ScrollDialogBodyContext.Provider value={'key' in route || route.page === 'knowledgeNote' || route.page === 'sharedDocument'}>
      <div className="flex min-h-full min-w-0" data-specs-area="">
        <div className="min-w-0 flex-1">
          {!hasOwnSearch && route.page !== 'notFound' && <SpecsSearchBar />}
          <SpecsPage route={route} />
        </div>
        <AgentDrawerHost />
        <DocumentFileDialogHost place={params['*'] ?? ''} />
      </div>
    </ScrollDialogBodyContext.Provider>
  )
}

function SpecsPage({ route }: { route: SpecsRoute }) {
  switch (route.page) {
    case 'home':
      return <SpecsHomePage />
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
    case 'standards':
      return <StandardsPage />
    case 'qualityQuestions':
      return <Suspense fallback={null}><QualityEntriesPage /></Suspense>
    case 'orgTopics':
      return <Suspense fallback={null}><OwnTopicsPage /></Suspense>
    case 'orgControls':
      return <Suspense fallback={null}><OrgControlsPage /></Suspense>
    case 'librarySkill':
      return <LibrarySkillPage key={route.skillId} skillId={route.skillId} />
    case 'sharedDocument':
      return <SharedDocumentPage key={route.documentId} documentId={route.documentId} />
    case 'knowledgeNote':
      return <KnowledgeNotePage key={route.documentId} documentId={route.documentId} />
    case 'project':
      return <ProjectHomePage key={route.key} projectKey={route.key} />
    case 'settings':
      return <ProjectSettingsPage key={route.key} projectKey={route.key} tab={route.tab} />
    case 'spec':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={route.documentKind} />
    case 'contract':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={null} contractId={route.documentId} />
    case 'specImpact':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={null} impact />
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
    case 'features':
      return <FeaturesPage key={`${route.key}/features`} projectKey={route.key} />
    case 'feature':
      return <ProjectDocPage key={`${route.key}/features/${route.name}`} projectKey={route.key} name={route.name} tab="features" />
    case 'secondLook':
      return <Suspense fallback={null}><SecondLookPage key={`${route.key}/features/${route.name}/second-look`} projectKey={route.key} name={route.name} /></Suspense>
    case 'designComponent':
      return <DesignComponentPage key={`${route.key}/design/components/${route.name}`} projectKey={route.key} name={route.name} />
    case 'databaseImport':
      return <DatabaseImportPage key={`${route.key}/database/${route.importId}`} projectKey={route.key} importId={route.importId} />
    case 'codeUses':
      return <CodeUsesPage key={`${route.key}/uses`} projectKey={route.key} />
    case 'history':
      return <ProjectHistoryPage key={route.key} projectKey={route.key} />
    case 'knowledge':
      return <KnowledgePage key={route.key} projectKey={route.key} />
    case 'knowledgeFile':
      return <Suspense fallback={null}><KnowledgeFilePage key={`${route.key}/knowledge/${route.fileId}`} projectKey={route.key} fileId={route.fileId} /></Suspense>
    case 'orgKnowledgeFile':
      return <Suspense fallback={null}><KnowledgeFilePage key={route.fileId} projectKey={null} fileId={route.fileId} /></Suspense>
    case 'ask':
      return <AskAgentPage key={`${route.key}/ask`} projectKey={route.key} />
    case 'automations':
      return <AutomationsPage key={`${route.key}/automations`} projectKey={route.key} />
    case 'automation':
      return <AutomationPage key={`${route.key}/automations/${route.automationId ?? 'new'}`} projectKey={route.key} automationId={route.automationId} />
    case 'automationRun':
      return <AutomationRunPage key={`${route.key}/automations/runs/${route.runId}`} projectKey={route.key} runId={route.runId} />
    case 'items':
      return <WorkItemsPage key={`${route.key}/${route.view ?? 'table'}`} projectKey={route.key} kind={route.view ?? 'table'} />
    case 'item':
      return <WorkItemPage key={`${route.key}/${route.itemKey}`} projectKey={route.key} itemKey={route.itemKey} />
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
    case 'sourcesToCheck':
      return <SourcesToCheckPage key={`${route.key}/sources-to-check`} projectKey={route.key} />
    case 'sourceQuestions':
      return <WaitingQuestionsPage key={`${route.key}/questions`} projectKey={route.key} />
    case 'requirementsWithoutSource':
      return <RequirementsWithoutSourcePage key={`${route.key}/requirements-without-source`} projectKey={route.key} />
    case 'openPoints':
      return <OpenPointsPage key={`${route.key}/open-points`} projectKey={route.key} />
    case 'openPoint':
      return <OpenPointPage key={`${route.key}/open-points/${route.number}`} projectKey={route.key} number={route.number} />
    case 'parity':
      return <Suspense fallback={null}><ParityPage key={`${route.key}/parity`} projectKey={route.key} /></Suspense>
    case 'merge':
      return <Suspense fallback={null}><MergePage key={`${route.key}/merge`} projectKey={route.key} /></Suspense>
    case 'cutover':
      return <Suspense fallback={null}><CutoverPage key={`${route.key}/switch-over`} projectKey={route.key} /></Suspense>
    case 'recovery':
      return <Suspense fallback={null}><RecoveryPage key={`${route.key}/recovery`} projectKey={route.key} /></Suspense>
    case 'places':
      return <Suspense fallback={null}><PlacesPage key={`${route.key}/places`} projectKey={route.key} /></Suspense>
    case 'topics':
      return <Suspense fallback={null}><TopicsPage key={`${route.key}/topics`} projectKey={route.key} /></Suspense>
    case 'questionSets':
      return <Suspense fallback={null}><QuestionSetsPage key={`${route.key}/question-sets`} projectKey={route.key} /></Suspense>
    case 'questionAnswers':
      return <Suspense fallback={null}><AnswersPage key={`${route.key}/question-sets/answers`} projectKey={route.key} /></Suspense>
    // one key for all of them: a new set that is stored gets its own address and keeps the form
    case 'questionSet':
      return <Suspense fallback={null}><QuestionSetPage key={`${route.key}/question-set`} projectKey={route.key} setId={route.setId} /></Suspense>
    case 'whatChanged':
      return <Suspense fallback={null}><WhatChangedPage key={`${route.key}/what-changed`} projectKey={route.key} /></Suspense>
    case 'scope':
      return <Suspense fallback={null}><ScopePage key={`${route.key}/scope`} projectKey={route.key} /></Suspense>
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
    case 'urgentFixes':
      return <UrgentFixesPage key={`${route.key}/urgent-fixes`} projectKey={route.key} />
    case 'urgentFix':
      return <UrgentFixPage key={`${route.key}/urgent-fixes/${route.fixId}`} projectKey={route.key} fixId={route.fixId} />
    case 'feedback':
      return <FeedbackInboxPage key={`${route.key}/feedback`} projectKey={route.key} />
    case 'feedbackItem':
      return <FeedbackItemPage key={`${route.key}/${route.itemKey}`} projectKey={route.key} itemKey={route.itemKey} />
    case 'themes':
      return <ThemesPage key={`${route.key}/themes`} projectKey={route.key} />
    case 'compareCases':
      return <CompareCasesPage key={`${route.key}/themes/compare`} projectKey={route.key} />
    case 'theme':
      return <ThemePage key={`${route.key}/${route.themeKey}`} projectKey={route.key} themeKey={route.themeKey} />
    case 'notFound':
      return <NotFoundPage />
  }
}

export default SpecsArea
