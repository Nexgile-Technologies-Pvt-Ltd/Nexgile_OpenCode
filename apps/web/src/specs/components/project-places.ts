/**
 * The places of a project: every page that a person goes to by a link of the project itself, with its words, its symbol, its
 * address and who has it (SHL-1, plan #1848). The line of tabs of before and the side menu of the new screens both read this
 * list, so nobody has a place in one of them and not in the other.
 *
 * - Eight places stand in the side menu, in four groups after Home (`MENU_GROUPS`): Requirements, Designs, Work, Tests, Feedback,
 *   Knowledge, Automations and Skills. Requirements holds what was three tabs: the specs, the features and the product documents
 *   (`REQUIREMENT_PLACES`).
 * - The others are tools (`TOOL_GROUPS`): they stand on the page All tools, and a person pins those they need to the menu
 *   (`menu-choices.ts`). Settings stands at the end of the menu.
 * - `shownWhen` says which switch, right or fact of the project a place needs. Somebody with a part of the project only (SGN-7),
 *   and a guest (SGN-10), has the places of `areas/places.ts` alone.
 *
 * When a place is added: its entry here, its page in `pageTabs` of `SpecsPageBoundary.tsx`, and its group below.
 */
import {
  BadgeCheck, BookOpen, Bot, Boxes, ChartLine, CircleHelp, ClipboardList, FileCheck2, FileText, FlaskConical, GitCompareArrows, GitPullRequestArrow, History, House, Layers3, LayoutGrid,
  ListChecks, ListTodo, MessageCircle, MessageCircleQuestion, MessageSquareText, Network, Package, Palette, Scale, ScanSearch, Settings2, ShieldAlert, Sparkles, SquareKanban, Zap, type LucideIcon,
} from 'lucide-react'
import type { FlagKey, SpecProjectDetail } from '@nexgile/platform-client'
import { GUEST_TABS, PART_TABS } from '../areas/places'
import {
  askPath, automationsPath, changesPath, demandsPath, designPath, differencesPath, featuresPath, feedbackPath, knowledgePath, openPointsPath, parityPath, productPath, programmePath, projectHistoryPath, projectPath,
  projectSettingsPath, questionSetsPath, oldSystemPath, releasesPath, requirementsPath, resultsPath, scopePath, securityFindingsPath, skillsPath, sourcesToCheckPath, testsPath, toolsPath, topicsPath, workItemsPath,
} from '../paths'
import { projectAllows, seesLess, visibleSettingsTabs } from '../permissions'
import { PROGRAMMES_FLAG } from '../programmes/model'

/** The tabs of before, by which each page of a project says where it belongs. */
export type ProjectTab = 'programme' | 'specs' | 'items' | 'tests' | 'feedback' | 'product' | 'features' | 'design' | 'skills' | 'knowledge' | 'ask' | 'automations' | 'security' | 'openPoints' | 'questionSets' | 'topics' | 'sourcesToCheck' | 'demands' | 'scope' | 'releases' | 'changes' | 'history' | 'settings'
export type PlaceId = ProjectTab | 'home' | 'tools' | 'differences' | 'recovery' | 'parity' | 'results'
/** The numbers of `specs.projects.counts`. */
export type PlaceCounter = 'requirements' | 'work' | 'feedback'

type PlaceProject = Pick<SpecProjectDetail, 'key' | 'kind' | 'allowed' | 'myRole' | 'areas' | 'guest' | 'securityFindings'>

export interface PlaceAccess {
  project: PlaceProject
  isOn(flag: FlagKey): boolean
  /** SGN-10: the organisation does not let its guests use the agent. */
  agentOff: boolean
}

export interface Place {
  id: PlaceId
  /** Its name on the new screens. */
  name: string
  icon: LucideIcon
  path(orgSlug: string, project: PlaceProject): string
  /** Everybody has it who sees the whole project, when this is missing. */
  shownWhen?(at: PlaceAccess): boolean
  counter?: PlaceCounter
  /** Of a tool: what it is for, in one line. */
  says?: string
  /** Other words that people look for it by, beside the name of its tab. */
  also?: string
  /** `G`, then this letter, opens it. */
  letter?: string
  /** As it stands in the line of tabs of before; a place without one is new. */
  tab?: { words: string; icon: LucideIcon; path?(orgSlug: string, project: PlaceProject): string }
}

const on = (flag: FlagKey) => ({ isOn }: PlaceAccess) => isOn(flag)

/** In the order of the tabs of before. */
export const PLACES: readonly Place[] = [
  { id: 'home', name: 'specs.menu.place.home', icon: House, letter: 'h', path: (org, { key }) => projectPath(org, key) },
  // SGN-4: the projects of a programme, before what is its own
  {
    id: 'programme', name: 'specs.programmes.page.projects', icon: Network, path: (org, { key }) => programmePath(org, key),
    shownWhen: ({ project, isOn }) => project.kind === 'programme' && isOn(PROGRAMMES_FLAG),
    tab: { words: 'specs.programmes.page.projects', icon: Network },
  },
  {
    id: 'specs', name: 'specs.menu.place.requirements', icon: FileText, letter: 'r', counter: 'requirements', path: (org, { key }) => requirementsPath(org, key),
    tab: { words: 'specs.project.tabs.specs', icon: FileText, path: (org, { key }) => projectPath(org, key) },
  },
  {
    id: 'items', name: 'specs.menu.place.work', icon: SquareKanban, letter: 'w', counter: 'work', path: (org, { key }) => workItemsPath(org, key),
    tab: { words: 'specs.project.tabs.items', icon: ListTodo },
  },
  // SAG-02: the project's knowledge files
  { id: 'knowledge', name: 'specs.project.tabs.knowledge', also: 'specs.menu.tool.knowledgeAlso', icon: BookOpen, letter: 'k', path: (org, { key }) => knowledgePath(org, key), tab: { words: 'specs.project.tabs.knowledge', icon: BookOpen } },
  // TST-1: the project's test cases
  { id: 'tests', name: 'specs.project.tabs.tests', icon: FlaskConical, letter: 't', path: (org, { key }) => testsPath(org, key), shownWhen: on('specs.tests'), tab: { words: 'specs.project.tabs.tests', icon: FlaskConical } },
  { id: 'feedback', name: 'specs.project.tabs.feedback', icon: MessageSquareText, letter: 'f', counter: 'feedback', path: (org, { key }) => feedbackPath(org, key), tab: { words: 'specs.project.tabs.feedback', icon: MessageSquareText } },
  { id: 'product', name: 'specs.project.tabs.product', icon: Boxes, path: (org, { key }) => productPath(org, key), tab: { words: 'specs.project.tabs.product', icon: Boxes } },
  // DOC-1: the project's living feature documents
  { id: 'features', name: 'specs.project.tabs.features', icon: Layers3, path: (org, { key }) => featuresPath(org, key), tab: { words: 'specs.project.tabs.features', icon: Layers3 } },
  { id: 'design', name: 'specs.menu.place.designs', icon: Network, letter: 'd', path: (org, { key }) => designPath(org, key), tab: { words: 'specs.project.tabs.design', icon: Palette } },
  // SSK-1: the project's skills for its agent
  { id: 'skills', name: 'specs.project.tabs.skills', icon: Sparkles, letter: 's', path: (org, { key }) => skillsPath(org, key), tab: { words: 'specs.project.tabs.skills', icon: Sparkles } },
  // SAG-09: the person's own chats with the project's agent, and those shared with them
  {
    id: 'ask', name: 'specs.menu.tool.ask', says: 'specs.menu.tool.askSays', also: 'specs.menu.tool.askAlso', icon: MessageCircle, path: (org, { key }) => askPath(org, key),
    shownWhen: ({ project, agentOff }) => !(agentOff && seesLess(project)),
    tab: { words: 'specs.project.tabs.ask', icon: Bot },
  },
  // SAG-04: the project's automations
  { id: 'automations', name: 'specs.project.tabs.automations', icon: Zap, letter: 'a', path: (org, { key }) => automationsPath(org, key), tab: { words: 'specs.project.tabs.automations', icon: Zap } },
  // IMP-10: for the people who may see one, or whom new ones go to
  {
    id: 'security', name: 'specs.project.tabs.security', says: 'specs.menu.tool.securitySays', icon: ShieldAlert, path: (org, { key }) => securityFindingsPath(org, key),
    shownWhen: ({ project }) => project.securityFindings === true,
    tab: { words: 'specs.project.tabs.security', icon: ShieldAlert },
  },
  // REG-1: what is not settled in the project
  { id: 'openPoints', name: 'specs.project.tabs.openPoints', says: 'specs.menu.tool.openPointsSays', icon: CircleHelp, path: (org, { key }) => openPointsPath(org, key), shownWhen: on('specs.open_points'), tab: { words: 'specs.project.tabs.openPoints', icon: CircleHelp } },
  // SCP-6: what people were asked and what they said
  {
    id: 'questionSets', name: 'specs.menu.tool.questionSets', says: 'specs.menu.tool.questionSetsSays', icon: MessageCircleQuestion, path: (org, { key }) => questionSetsPath(org, key),
    shownWhen: ({ project, isOn }) => isOn('specs.question_sets') && projectAllows(project, 'document.edit'),
    tab: { words: 'specs.project.tabs.questionSets', icon: MessageCircleQuestion },
  },
  // SCP-12: what its documents speak of and what is missing
  { id: 'topics', name: 'specs.project.tabs.topics', says: 'specs.menu.tool.topicsSays', icon: ListChecks, path: (org, { key }) => topicsPath(org, key), shownWhen: on('specs.missing_topics'), tab: { words: 'specs.project.tabs.topics', icon: ListChecks } },
  // TRC-2: the sources of requirements that changed since somebody looked
  {
    id: 'sourcesToCheck', name: 'specs.project.tabs.sourcesToCheck', says: 'specs.menu.tool.sourcesToCheckSays', icon: FileCheck2, path: (org, { key }) => sourcesToCheckPath(org, key),
    shownWhen: ({ isOn }) => isOn('specs.requirement_sources') && (isOn('specs.source_changes') || isOn('specs.rule_evidence')),
    tab: { words: 'specs.project.tabs.sourcesToCheck', icon: FileCheck2 },
  },
  // SCP-1: what tenders, contracts and regulations ask for
  { id: 'demands', name: 'specs.menu.tool.demands', says: 'specs.menu.tool.demandsSays', icon: ClipboardList, path: (org, { key }) => demandsPath(org, key), shownWhen: on('specs.demands'), tab: { words: 'specs.project.tabs.demands', icon: ClipboardList } },
  // SCP-11: what its requirements are worth and take, and what fits before a date
  { id: 'scope', name: 'specs.project.tabs.scope', says: 'specs.menu.tool.scopeSays', icon: Scale, path: (org, { key }) => scopePath(org, key), shownWhen: on('specs.scope'), tab: { words: 'specs.project.tabs.scope', icon: Scale } },
  // SCP-4: the project frozen as releases and baselines
  { id: 'releases', name: 'specs.project.tabs.releases', says: 'specs.menu.tool.releasesSays', icon: Package, path: (org, { key }) => releasesPath(org, key), shownWhen: on('specs.releases'), tab: { words: 'specs.project.tabs.releases', icon: Package } },
  // SCP-3: what was asked for after the scope was agreed
  { id: 'changes', name: 'specs.menu.tool.changes', says: 'specs.menu.tool.changesSays', icon: GitPullRequestArrow, path: (org, { key }) => changesPath(org, key), shownWhen: on('specs.change_requests'), tab: { words: 'specs.project.tabs.changes', icon: GitPullRequestArrow } },
  { id: 'history', name: 'specs.menu.tool.history', says: 'specs.menu.tool.historySays', icon: History, path: (org, { key }) => projectHistoryPath(org, key), tab: { words: 'specs.project.tabs.history', icon: History } },
  {
    id: 'settings', name: 'specs.project.tabs.settings', icon: Settings2, path: (org, project) => projectSettingsPath(org, project.key, visibleSettingsTabs(project)[0] ?? 'members'),
    tab: { words: 'specs.project.tabs.settings', icon: Settings2 },
  },
  { id: 'tools', name: 'specs.menu.place.tools', icon: LayoutGrid, path: (org, { key }) => toolsPath(org, key) },
  // Pages that stood behind a link of another page: RPO-7.3; RPL-1. DFT-6: what the drift checks of SAG-06 find
  {
    id: 'differences', name: 'specs.menu.tool.differences', says: 'specs.menu.tool.differencesSays', also: 'specs.menu.tool.differencesAlso', icon: GitCompareArrows, path: (org, { key }) => differencesPath(org, key),
    shownWhen: ({ project, isOn }) => isOn('specs.drift_differences') && projectAllows(project, 'project.view'),
  },
  { id: 'recovery', name: 'specs.menu.tool.recovery', says: 'specs.menu.tool.recoverySays', also: 'specs.menu.tool.recoveryAlso', icon: ScanSearch, path: (org, { key }) => oldSystemPath(org, key), shownWhen: ({ isOn }) => isOn('specs.recovery_runs') || isOn('specs.code_sorts') },
  // SHL-5: what somebody asks who pays for the work. A programme has none of its own: its projects have them
  { id: 'results', name: 'specs.results.title', says: 'specs.menu.tool.resultsSays', also: 'specs.menu.tool.resultsAlso', icon: ChartLine, path: (org, { key }) => resultsPath(org, key), shownWhen: ({ project }) => project.kind !== 'programme' },
  { id: 'parity', name: 'specs.menu.tool.parity', says: 'specs.menu.tool.paritySays', also: 'specs.menu.tool.parityAlso', icon: BadgeCheck, path: (org, { key }) => parityPath(org, key), shownWhen: on('specs.parity') },
]

export interface PlaceGroup {
  id: 'plan' | 'build' | 'learn' | 'agents' | 'quality' | 'planning' | 'oldSystems' | 'history'
  name: string
  places: readonly PlaceId[]
}

/** The eight places of the side menu, after Home. */
export const MENU_GROUPS: readonly PlaceGroup[] = [
  { id: 'plan', name: 'specs.menu.group.plan', places: ['specs', 'design'] },
  { id: 'build', name: 'specs.menu.group.build', places: ['items', 'tests'] },
  { id: 'learn', name: 'specs.menu.group.learn', places: ['feedback', 'knowledge'] },
  { id: 'agents', name: 'specs.menu.group.agents', places: ['automations', 'skills'] },
]

/** What stands on All tools. */
export const TOOL_GROUPS: readonly PlaceGroup[] = [
  { id: 'quality', name: 'specs.menu.group.quality', places: ['differences', 'security', 'openPoints', 'sourcesToCheck', 'questionSets', 'topics'] },
  { id: 'planning', name: 'specs.menu.group.planning', places: ['results', 'releases', 'demands', 'scope', 'changes'] },
  { id: 'oldSystems', name: 'specs.menu.group.oldSystems', places: ['recovery', 'parity'] },
  { id: 'history', name: 'specs.menu.group.history', places: ['history', 'ask'] },
]

/** Requirements: three tabs of before, as three pages with links between them. */
export const REQUIREMENT_PLACES: readonly PlaceId[] = ['specs', 'features', 'product']

/** The places that the person has, in the order of `PLACES`. */
export function placesFor(at: PlaceAccess): Place[] {
  const isPart = seesLess(at.project)
  const lists: ReadonlySet<PlaceId> = at.project.guest ? GUEST_TABS : PART_TABS
  return PLACES.filter(place => (place.shownWhen?.(at) ?? true) && (!isPart || place.id === 'home' || lists.has(place.id)))
}

export interface ShownGroup {
  id: PlaceGroup['id']
  name: string
  places: Place[]
}

/** The groups with the places that the person has; a group without any is left out. */
export function groupsOf(groups: readonly PlaceGroup[], places: readonly Place[]): ShownGroup[] {
  return groups
    .map(({ id, name, places: ids }) => ({ id, name, places: ids.flatMap(id => places.find(place => place.id === id) ?? []) }))
    .filter(group => group.places.length > 0)
}

/** The place of the menu that a page belongs to, by the tab it names itself with: the features and the product documents are in Requirements. */
export function menuPlaceOf(tab: PlaceId | null): PlaceId | null {
  return tab !== null && REQUIREMENT_PLACES.includes(tab) ? 'specs' : tab
}
