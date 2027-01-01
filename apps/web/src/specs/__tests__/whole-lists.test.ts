/**
 * QAL (#1865): a list that is not whole says so. The server gives its lists in pages, and a page that reads the first one
 * and forgets that there are more shows 100 of 130 repositories as if they were all: nobody can choose the 101st, and
 * nothing says why. So each request for a list that has pages, in the Specs pages, either names the page it wants (with
 * `cursor`: "Show more", or `everyPage`), or stands below with the reason why its first page is enough.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import * as platform from '@nexgile/platform-client'

const root = join(import.meta.dir, '..')
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__tests__' ? [] : sources(join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))

interface Shaped {
  shape?: Record<string, unknown>
  def?: { innerType?: Shaped }
}
/** The routes whose answer names the next page. */
const paged = new Set(
  Object.entries(platform)
    .filter(([name, value]) => /ROUTES$/.test(name) && value !== null && typeof value === 'object')
    .flatMap(([, routes]) => Object.values(routes as unknown as Record<string, { id: string; response?: Shaped }>))
    .filter(({ response }) => 'nextCursor' in (response?.shape ?? response?.def?.innerType?.shape ?? {}))
    .map((r) => r.id),
)

/** The requests of a source file: the route, and all that is written between the brackets. */
function requestsIn(text: string): { route: string; asks: string }[] {
  return [...text.matchAll(/\bcall\(\s*'([\w.]+)'/g)].map((m) => {
    const from = m.index + m[0].indexOf('(')
    let end = from
    for (let depth = 0; end < text.length; end++) {
      if (text[end] === '(') depth++
      else if (text[end] === ')' && --depth === 0) break
    }
    return { route: m[1]!, asks: text.slice(from, end + 1) }
  })
}

const ASKS_MORE = 'the first page; the button below the list reads the next one, in a request of its own'
const ONE = 'asks for one, to know whether there is any, or to find it by its key'
const SEARCH = 'what fits the words that are typed; more words narrow it down'
const PASSES_ON = 'the query comes from the caller, with the page in it'

const FIRST_PAGE_IS_ENOUGH: Readonly<Record<string, string>> = {
  'agent/chat/store.ts specs.agentChats.list': PASSES_ON,
  'agent/chat/store.ts specs.testCases.list': ONE,
  'agent/sources.ts specs.knowledge.org.list': SEARCH,
  'agent/sources.ts specs.knowledge.project.list': SEARCH,
  'agent/sources.ts specs.search.query': SEARCH,
  'approvals/BegunWork.tsx specs.workItems.list': 'names three items and says that there are others',
  'automations/use-proposals.ts specs.skillProposals.list': 'as many as can wait in a project, and those of one night',
  'change-requests/ChangeRequestPage.tsx specs.suggestions.list': 'as many as a change request holds; the form says when it is full',
  'change-requests/PlacesField.tsx specs.suggestions.list': 'as many as a change request holds; the form says when it is full',
  'components/DeletedSpecs.tsx specs.projectDocs.listDeleted': PASSES_ON,
  'components/DeletedSpecs.tsx specs.specs.listDeleted': PASSES_ON,
  'components/RepositoryPicker.tsx repositories.list': SEARCH,
  'connections/ConnectionDetail.tsx specs.themeAnswers.reports': 'a few of the messages, in the short view of a theme; its page, which the view opens, has all',
  'connections/ConnectionProof.tsx specs.sources.list': 'the sources of one requirement: 50 at most, and a page holds 500',
  'connections/ConnectionProof.tsx specs.testCases.executions': 'finds the last result among the newest 50',
  'controls/ControlSection.tsx specs.controls.list': ONE,
  'demands/DemandDialog.tsx specs.demands.list': ONE,
  'differences/useOverview.ts specs.differences.overview': ASKS_MORE,
  'drift/DriftSettings.tsx specs.drift.checks': ASKS_MORE,
  'features/FeatureFacts.tsx specs.releases.list': 'names one release and says how many more there are',
  'feedback/AlarmIncidents.tsx incidents.list': 'the newest of one alarm, beside it: all of them stand on the page Alerts and incidents',
  'feedback/FeedbackInboxPage.tsx specs.feedback.list': PASSES_ON,
  'feedback/ThemePage.tsx specs.feedback.list': ASKS_MORE,
  'feedback/connect/ConnectPage.tsx specs.repositories.list': ONE,
  'feedback/desk/FeedbackDeskPage.tsx specs.feedback.list': ONE,
  'feedback/lookups.ts specs.feedback.list': ONE,
  'home/WaitsPage.tsx specs.projects.waits': PASSES_ON,
  'items/DeleteItemDialog.tsx specs.workItems.comments': 'counts whether somebody wrote one since the dialog opened: with a hundred there already, nobody takes the item for an empty one',
  'items/ItemKeyChoices.tsx specs.workItems.list': SEARCH,
  'items/ItemOnScreen.tsx specs.testCases.list': SEARCH,
  'items/done-waits.ts specs.workItems.list': PASSES_ON,
  'items/done-waits.ts specs.workItems.myWork': PASSES_ON,
  'items/past/CameToBe.tsx specs.workItems.list': 'names eight and leads to the page with all of them',
  'knowledge/KnowledgePanel.tsx specs.knowledge.org.list': PASSES_ON,
  'knowledge/KnowledgePanel.tsx specs.knowledge.project.list': PASSES_ON,
  'knowledge/KnowledgeSources.tsx specs.knowledge.sources.notCopied': ASKS_MORE,
  'knowledge/KnowledgeWindows.tsx specs.knowledge.project.list': SEARCH,
  'knowledge/PlanFromFiles.tsx specs.repositories.list': ONE,
  'knowledge/useFileActions.tsx specs.knowledge.org.list': PASSES_ON,
  'knowledge/useFileActions.tsx specs.knowledge.project.list': PASSES_ON,
  'merge/dialogs.tsx specs.productMerges.rows': 'finds the row that was just changed by the title of its feature; not found, the page says that somebody changed it',
  'new-change/NewChangePage.tsx specs.repositories.list': ONE,
  'old-system/Pieces.tsx specs.codeSorts.pieces': 'decided one after the other: what is decided leaves the list, and it is read again',
  'open-points/PointsOfDocument.tsx specs.openPoints.list': 'names a few of them; the number comes with the answer, and a link leads to all',
  'parity/dialogs.tsx specs.testCases.list': SEARCH,
  'parity/runs/dialogs.tsx specs.parity.items': SEARCH,
  'programmes/ProgrammeWeeksPage.tsx specs.programmeWeeks.list': ASKS_MORE,
  'recovery/WholeProductLink.tsx specs.repositories.list': ONE,
  'releases/ReleaseForm.tsx repositories.branches.list': SEARCH,
  'requests/RequestSettings.tsx specs.projectRequests.list': ONE,
  'requests/SpecRequestsField.tsx specs.projectRequests.list': 'the newest 20, and says so when there are more',
  'rule-checks/RuleCode.tsx specs.sources.list': 'the sources of one requirement: 50 at most, and a page holds 500',
  'rule-checks/useRuleQueue.ts specs.ruleChecks.mine': 'answered one after the other: what is answered leaves the list, and it is read again',
  'rule-samples/GradeCard.tsx specs.sources.list': 'the sources of one requirement: 50 at most, and a page holds 500',
  'rule-samples/verdicts/dialogs.tsx specs.ruleSamples.bringFile': 'only which file it is now: its page reads the rows',
  'search/useSpecsSearch.ts specs.search.query': SEARCH,
  'sources/choices.ts specs.knowledge.org.list': SEARCH,
  'sources/choices.ts specs.knowledge.project.list': SEARCH,
  'sources/choices.ts specs.search.query': SEARCH,
  'suggestions/SuggestionsPanel.tsx specs.suggestions.list': 'the newest, with a button for more of them, and says so when it holds no more',
  'suggestions/records.ts specs.suggestions.list': 'as many as can wait in a document',
  'tests/RunWithAgent.tsx specs.testRuns.executions': 'as many as an agent takes at once; the window says how many are left',
  'tests/TestBugPage.tsx specs.testBugs.list': ONE,
  'tests/TestCasePage.tsx specs.testCases.list': ONE,
  'tests/TestCasesPage.tsx specs.testCases.list': PASSES_ON,
  'tests/TestRunPage.tsx specs.testRuns.executions': PASSES_ON,
  'tests/TestRunsPage.tsx specs.testRuns.list': PASSES_ON,
  'tests/data/dialogs.tsx specs.testCases.list': SEARCH,
  'urgent/FinishForm.tsx specs.testCases.list': SEARCH,
  'urgent/RecordUrgentFix.tsx specs.urgentFixes.list': ONE,
  'urgent/UrgentFixSettings.tsx specs.urgentFixes.list': ONE,
  'versions/ProjectHistoryPage.tsx specs.versions.timeline': ASKS_MORE,
  'versions/RestoreNotice.tsx specs.versions.list': ONE,
  'versions/compare-last.ts specs.versions.list': 'the last two are what it compares',
  'versions/seen-history.ts specs.versions.list': 'counts what is new up to a number, and shows "50+" from there',
  'versions/store.ts specs.versions.list': ASKS_MORE,
  'views/model/table-store.ts specs.workItems.list': PASSES_ON,
  'views/model/table-store.ts specs.workItems.myWork': PASSES_ON,
}

test('each request for a list that has pages names the page, or says why the first one is enough', () => {
  // what is looked for is there at all
  expect(paged.has('specs.repositories.list') && paged.has('specs.members.list') && paged.size > 80).toBe(true)
  const found = new Set<string>()
  let requests = 0
  for (const file of sources(root)) {
    for (const { route, asks } of requestsIn(readFileSync(file, 'utf8'))) {
      if (!paged.has(route)) continue
      requests++
      if (!/cursor|pageAt\(/i.test(asks)) found.add(`${relative(root, file).replaceAll('\\', '/')} ${route}`)
    }
  }
  expect(requests).toBeGreaterThan(150)
  // A list to choose from: `allRepositories`, `allMembers`, `allSpecs` or `everyPage` of every-page.ts. One to read: "Show more".
  expect([...found].filter((at) => !(at in FIRST_PAGE_IS_ENOUGH)).sort()).toEqual([])
  expect(Object.keys(FIRST_PAGE_IS_ENOUGH).filter((at) => !found.has(at))).toEqual([])
})
