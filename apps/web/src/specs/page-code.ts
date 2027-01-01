/**
 * Where the code of each page of the area is (PRF, #2286): the area draws its pages with it (`routes.tsx`), and the shell asks for that of
 * the page at the address together with the area's own code (`shell/routes.tsx`). Without that a page came in two steps: the code of the
 * area arrived and ran, only then did it ask for the page, and only then for what the page shows.
 *
 * A file of its own, since the shell reads it before the area is there: it must import no page and no part of one. With it the client
 * hears where the area's routes are (`route-parts.ts`), before the first call of one.
 */
import { addRouteParts } from '../shell/platform'
import { matchSpecsRoute, type SpecsRoute } from './paths'
import { SPECS_ROUTE_PARTS } from './route-parts'

addRouteParts(SPECS_ROUTE_PARTS)

// one for several addresses: what came ahead for one of them is there for each (`pageHere`)
const newProjectPage = () => import('./pages/NewProjectPage')
const resultsPage = () => import('./results/ResultsPage')
const documentPage = () => import('./editor/SpecPage')
const projectDocPage = () => import('./product-docs/ProjectDocPage')
const knowledgePage = () => import('./knowledge/KnowledgeScreen')
const feedbackPage = () => import('./feedback/desk/FeedbackDeskPage')

export const PAGE_CODE = {
  // comes with the area
  home: null,
  start: () => import('./start/SpecStartPage'),
  search: () => import('./search/SearchPage'),
  newProject: newProjectPage,
  newProgramme: newProjectPage,
  programme: () => import('./programmes/ProgrammePage'),
  programmeReleases: () => import('./programmes/ProgrammeReleasesPage'),
  programmeRelease: () => import('./programmes/ProgrammeReleasePage'),
  programmeWeeks: () => import('./programmes/ProgrammeWeeksPage'),
  programmeWeek: () => import('./programmes/ProgrammeWeekPage'),
  myWork: () => import('./views/MyWorkPage'),
  connectAgent: () => import('./connect-agent/ConnectAgentPage'),
  skillsLibrary: () => import('./skills-library/SkillsLibraryPage'),
  orgResults: resultsPage,
  standards: () => import('./standards/StandardsPage'),
  qualityQuestions: () => import('./quality/QualityEntriesPage'),
  orgTopics: () => import('./topics/OwnTopicsPage'),
  orgControls: () => import('./controls/OrgControlsPage'),
  compareSystems: () => import('./compare-systems/CompareSystemsPage'),
  comparison: () => import('./compare-systems/ComparisonPage'),
  librarySkill: () => import('./skills-library/LibrarySkillPage'),
  sharedDocument: () => import('./shares/SharedDocumentPage'),
  knowledgeNote: () => import('./knowledge/KnowledgeNotePage'),
  project: () => import('./pages/ProjectHomePage'),
  requirements: () => import('./pages/RequirementsPage'),
  newChange: () => import('./new-change/NewChangePage'),
  tools: () => import('./pages/AllToolsPage'),
  settings: () => import('./pages/ProjectSettingsPage'),
  spec: documentPage,
  contract: documentPage,
  specImpact: documentPage,
  specPlan: documentPage,
  product: () => import('./product-docs/ProductPage'),
  projectDoc: projectDocPage,
  design: () => import('./design-docs/DesignPage'),
  designDoc: projectDocPage,
  skills: () => import('./skills/SkillsPage'),
  skill: projectDocPage,
  contents: () => import('./contents/IndexPage'),
  features: () => import('./features/FeaturesPage'),
  feature: projectDocPage,
  secondLook: () => import('./second-look/SecondLookPage'),
  designComponent: () => import('./design-docs/DesignComponentPage'),
  databaseImport: () => import('./database/DatabaseImportPage'),
  uploadedCode: () => import('./uploads/UploadedCodePage'),
  codeUses: () => import('./code-uses/CodeUsesPage'),
  unusedCode: () => import('./unused-code/UnusedCodePage'),
  configTables: () => import('./config-tables/ConfigTablesPage'),
  configTable: () => import('./config-tables/ConfigTablePage'),
  history: () => import('./versions/ProjectHistoryPage'),
  knowledge: knowledgePage,
  knowledgeFile: knowledgePage,
  drawings: knowledgePage,
  drawing: knowledgePage,
  orgKnowledgeFile: () => import('./knowledge/KnowledgeFilePage'),
  ask: () => import('./agent/chat/AskAgentPage'),
  automations: () => import('./automations/AutomationsPage'),
  automation: () => import('./automations/AutomationPage'),
  automationRuns: () => import('./automations/AutomationRunsPage'),
  automationRun: () => import('./automations/AutomationRunPage'),
  items: () => import('./views/WorkItemsPage'),
  epics: () => import('./plan/EpicsPage'),
  pastWork: () => import('./items/past/PastWorkPage'),
  item: () => import('./items/WorkItemPage'),
  itemRun: () => import('./items/run/CloudRunPage'),
  tests: () => import('./tests/TestCasesPage'),
  testCase: () => import('./tests/TestCasePage'),
  testRuns: () => import('./tests/TestRunsPage'),
  testRun: () => import('./tests/TestRunPage'),
  testBugs: () => import('./tests/TestBugsPage'),
  testBug: () => import('./tests/TestBugPage'),
  aiTestSets: () => import('./tests/ai/AiTestSetsPage'),
  aiTestSet: () => import('./tests/ai/AiTestSetPage'),
  testData: () => import('./tests/data/TestDataPage'),
  testDataSet: () => import('./tests/data/TestDataSetPage'),
  testLinks: () => import('./tests/TestLinksPage'),
  documentFile: () => import('./doc-files/DocumentFilePage'),
  securityFindings: () => import('./security/SecurityFindingsPage'),
  securityFinding: () => import('./security/SecurityFindingPage'),
  ruleChecks: () => import('./rule-checks/RuleChecksPage'),
  ruleReasons: () => import('./rule-reasons/RuleReasonsPage'),
  ruleCheckProgress: () => import('./rule-checks/CheckProgressPage'),
  expertInterview: () => import('./expert-interviews/InterviewPage'),
  sourcesToCheck: () => import('./sources-to-check/SourcesToCheckPage'),
  sourceQuestions: () => import('./source-questions/WaitingQuestionsPage'),
  requirementsWithoutSource: () => import('./without-source/RequirementsWithoutSourcePage'),
  stageList: () => import('./home/StageListPage'),
  waits: () => import('./home/WaitsPage'),
  results: resultsPage,
  openPoints: () => import('./open-points/OpenPointsPage'),
  oddities: () => import('./open-points/OdditiesPage'),
  outsideActions: () => import('./outside-actions/OutsideActionsPage'),
  outsideList: () => import('./outside-actions/OutsideListPage'),
  differences: () => import('./differences/DifferencesPage'),
  severalAnswers: () => import('./agent/several/SeveralAnswersPage'),
  difference: () => import('./differences/DifferencePage'),
  openPoint: () => import('./open-points/OpenPointPage'),
  parity: () => import('./parity/ParityPage'),
  merge: () => import('./merge/MergePage'),
  cutover: () => import('./cutover/CutoverPage'),
  takeOver: () => import('./take-over/TakeOverPage'),
  recovery: () => import('./recovery/RecoveryPage'),
  runReport: () => import('./recovery/RunReportPage'),
  oldSystem: () => import('./old-system/OldSystemPage'),
  verdictFile: () => import('./rule-samples/verdicts/VerdictFilePage'),
  wordChanges: () => import('./word-changes/WordChangesPage'),
  sharedRequirements: () => import('./shared-requirements/SharedRequirementsPage'),
  sharedRequirement: () => import('./shared-requirements/SharedRequirementPage'),
  platformUpgrades: () => import('./platform-upgrades/UpgradesPage'),
  platformUpgrade: () => import('./platform-upgrades/UpgradePage'),
  measurements: () => import('./measurements/MeasurementsPage'),
  lostPrograms: () => import('./lost-programs/LostProgramsPage'),
  lostProgram: () => import('./lost-programs/LostProgramPage'),
  places: () => import('./places/PlacesPage'),
  topics: () => import('./topics/TopicsPage'),
  questionSets: () => import('./question-sets/QuestionSetsPage'),
  questionAnswers: () => import('./question-sets/AnswersPage'),
  questionSet: () => import('./question-sets/QuestionSetPage'),
  whatChanged: () => import('./what-changed/WhatChangedPage'),
  oldSpecs: () => import('./old-specs/OldSpecsPage'),
  forks: () => import('./forks/ForksPage'),
  scope: () => import('./scope/ScopePage'),
  goals: () => import('./goals/GoalsPage'),
  demands: () => import('./demands/DemandsPage'),
  releases: () => import('./releases/ReleasesPage'),
  release: () => import('./releases/ReleasePage'),
  releaseCompare: () => import('./releases/ReleaseComparePage'),
  changes: () => import('./change-requests/ChangeRequestsPage'),
  change: () => import('./change-requests/ChangeRequestPage'),
  projectRequests: () => import('./requests/RequestsPage'),
  projectRequest: () => import('./requests/RequestPage'),
  waitingTexts: () => import('./restricted/WaitingTextsPage'),
  urgentFixes: () => import('./urgent/UrgentFixesPage'),
  urgentFix: () => import('./urgent/UrgentFixPage'),
  feedback: feedbackPage,
  feedbackItem: feedbackPage,
  feedbackConnect: () => import('./feedback/connect/ConnectPage'),
  themes: () => import('./feedback/ThemesPage'),
  compareCases: () => import('./feedback/CompareCasesPage'),
  theme: feedbackPage,
  notFound: null,
} as const satisfies Record<SpecsRoute['page'], (() => Promise<unknown>) | null>

/** The code of the page at an address of the area; null when it comes with the area, or when the address is of another one. */
export function codeOfPage(pathname: string): (() => Promise<unknown>) | null {
  const at = /^\/o\/[^/]+\/specs(?:\/(.*))?$/.exec(pathname)
  return at ? PAGE_CODE[matchSpecsRoute(at[1] ?? '').page] : null
}

const here = new Map<() => Promise<unknown>, unknown>()

/** Asks for the code of the page at `pathname`. When it does not come, the area asks for it again and says so. */
export async function fetchPageAhead(pathname: string): Promise<void> {
  const load = codeOfPage(pathname)
  if (load && !here.has(load)) here.set(load, await load())
}

/** The code that came ahead: the area draws the page with it at once (`components/lazy-page.tsx`). */
export const pageHere = <Code>(load: () => Promise<Code>): Code | null => (here.get(load) as Code | undefined) ?? null
