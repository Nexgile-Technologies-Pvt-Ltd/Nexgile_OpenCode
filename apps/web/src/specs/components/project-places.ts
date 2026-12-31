/**
 * The places of a project: every page that a person goes to by a link of the project itself, with its words, its symbol, its
 * address and who has it (SHL-1, plan #1848). The side menu, All tools and the pages of a place all read this list, so nobody
 * has a place in one of them and not in the other.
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
  ArrowLeftRight, BadgeCheck, BookOpen, BookOpenCheck, Bot, Boxes, ChartLine, ChartNoAxesCombined, CircleHelp, ClipboardCheck, ClipboardList, Cloud, FileCheck2, FileQuestion, Files, FileText, FlaskConical, GitCompare, GitCompareArrows,
  GitFork, GitMerge, GitPullRequestArrow, History, House, Layers3, LayoutGrid, ListChecks, ListTodo, MapPin, MessageCircle, MessageCircleQuestion, MessageSquareQuote, MessageSquareText, Network, Package, Palette, RefreshCw, Scale,
  ScanSearch, Settings2, ShieldAlert, Sparkles, SquareArrowOutUpRight, SquareKanban, Zap, type LucideIcon,
} from 'lucide-react'
import type { FlagKey, SpecProjectDetail } from '@nexgile/platform-client'
import { GUEST_TABS, PART_TABS } from '../areas/places'
import { LOST_PROGRAMS_FLAG } from '../lost-programs/flag'
import { MEASUREMENTS_FLAG } from '../measurements/flag'
import {
  askPath, automationsPath, changesPath, compareSystemsPath, cutoverPath, demandsPath, designPath, differencesPath, featuresPath, feedbackPath, forksPath, knowledgePath, lostProgramsPath, measurementsPath, mergePath, openPointsPath, outsideActionsPath,
  parityPath, placesPath, platformUpgradesPath, productPath, programmePath, projectHistoryPath, projectPath, projectSettingsPath, questionSetsPath, oldSystemPath, recoveryPath, releasesPath, requirementsPath, resultsPath, ruleCheckProgressPath,
  ruleChecksPath, ruleReasonsPath, scopePath, securityFindingsPath, sharedRequirementsPath, skillsPath, sourcesToCheckPath, testsPath, toolsPath, topicsPath, whatChangedPath, workItemsPath,
} from '../paths'
import { OUTSIDE_ACTIONS_FLAG } from '../outside-actions/flag'
import { projectAllows, seesLess, visibleSettingsTabs } from '../permissions'
import { PLATFORM_UPGRADES_FLAG } from '../platform-upgrades/flag'
import { PROGRAMMES_FLAG } from '../programmes/model'
import { START_SAYS, START_TITLE } from '../recovery/start-words'
import { SHARED_REQUIREMENTS_FLAG } from '../shared-requirements/flag'

/** The places that were tabs, by which each page of a project says where it belongs. */
export type ProjectTab = 'programme' | 'specs' | 'items' | 'tests' | 'feedback' | 'product' | 'features' | 'design' | 'skills' | 'knowledge' | 'ask' | 'automations' | 'security' | 'openPoints' | 'questionSets' | 'topics' | 'sourcesToCheck' | 'demands' | 'scope' | 'releases' | 'changes' | 'history' | 'settings'
/** EAS-1: the pages that stood as thirteen tiles below the list of features; with `specs.full_depth` they are tools (parity was one before). */
export const FEATURE_TOOLS = ['cutover', 'merge', 'places', 'measurements', 'sharedRequirements', 'lostPrograms', 'upgrades', 'whatChanged', 'forks', 'compareSystems', 'ruleChecks', 'ruleCheckProgress'] as const
export type FeatureTool = (typeof FEATURE_TOOLS)[number]
export type PlaceId = ProjectTab | 'home' | 'tools' | 'differences' | 'recovery' | 'wholeProduct' | 'parity' | 'results' | 'ruleReasons' | 'outsideActions' | FeatureTool
/** The numbers of `specs.projects.counts`. */
export type PlaceCounter = 'requirements' | 'work' | 'feedback'

type PlaceProject = Pick<SpecProjectDetail, 'key' | 'kind' | 'allowed' | 'myRole' | 'areas' | 'guest' | 'securityFindings'>

export interface PlaceAccess {
  project: PlaceProject
  isOn(flag: FlagKey): boolean
  /** The person has no agent here: a guest whose organisation wants it so (SGN-10), or everybody where no AI is used. */
  agentOff: boolean
}

export interface Place {
  id: PlaceId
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
  /** The name it had when the places were a line of tabs, by which people still look for it. */
  tab?: { words: string; icon: LucideIcon }
}

const on = (flag: FlagKey) => ({ isOn }: PlaceAccess) => isOn(flag)
/** EAS-1: a tool that is one with `specs.full_depth` only; without it the page of the features leads there. */
const inDepth = (flag: FlagKey, may: (project: PlaceProject) => boolean = () => true) => ({ project, isOn }: PlaceAccess) => isOn('specs.full_depth') && isOn(flag) && may(project)

/** In the order of All tools. */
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
    tab: { words: 'specs.project.tabs.specs', icon: FileText },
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
  { id: 'skills', name: 'specs.project.tabs.skills', icon: Sparkles, letter: 's', path: (org, { key }) => skillsPath(org, key), shownWhen: on('cloud.ai'), tab: { words: 'specs.project.tabs.skills', icon: Sparkles } },
  // SAG-09: the person's own chats with the project's agent, and those shared with them
  {
    id: 'ask', name: 'specs.menu.tool.ask', says: 'specs.menu.tool.askSays', also: 'specs.menu.tool.askAlso', icon: MessageCircle, path: (org, { key }) => askPath(org, key),
    shownWhen: ({ project, isOn, agentOff }) => isOn('cloud.ai') && !(agentOff && seesLess(project)),
    tab: { words: 'specs.project.tabs.ask', icon: Bot },
  },
  // SAG-04: the project's automations
  { id: 'automations', name: 'specs.project.tabs.automations', icon: Zap, letter: 'a', path: (org, { key }) => automationsPath(org, key), shownWhen: on('cloud.ai'), tab: { words: 'specs.project.tabs.automations', icon: Zap } },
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
  // WHL-6: the one start over the whole product; what an old system does has a page of its own above
  {
    id: 'wholeProduct', name: START_TITLE, says: START_SAYS, also: 'specs.wholeProduct.also', icon: BookOpenCheck, path: (org, { key }) => recoveryPath(org, key),
    shownWhen: ({ project, isOn }) => isOn('specs.full_depth') && isOn('specs.recovery_runs') && isOn('cloud.ai') && project.kind !== 'programme',
  },
  // SHL-5: what somebody asks who pays for the work. A programme has none of its own: its projects have them
  { id: 'results', name: 'specs.results.title', says: 'specs.menu.tool.resultsSays', also: 'specs.menu.tool.resultsAlso', icon: ChartLine, path: (org, { key }) => resultsPath(org, key), shownWhen: ({ project }) => project.kind !== 'programme' },
  { id: 'parity', name: 'specs.menu.tool.parity', says: 'specs.menu.tool.paritySays', also: 'specs.menu.tool.parityAlso', icon: BadgeCheck, path: (org, { key }) => parityPath(org, key), shownWhen: on('specs.parity') },
  // NXT-1: what follows from a meeting, a run or a decision in the other systems
  { id: 'outsideActions', name: 'specs.outsideActions.lists.title', says: 'specs.menu.tool.outsideActionsSays', also: 'specs.menu.tool.outsideActionsAlso', icon: SquareArrowOutUpRight, path: (org, { key }) => outsideActionsPath(org, key), shownWhen: on(OUTSIDE_ACTIONS_FLAG) },
  // EAS-1: what stood below the list of features
  { id: 'cutover', name: 'specs.cutover.link', says: 'specs.menu.tool.cutoverSays', also: 'specs.menu.tool.cutoverAlso', icon: ArrowLeftRight, path: (org, { key }) => cutoverPath(org, key), shownWhen: inDepth('specs.cutover') },
  { id: 'measurements', name: 'specs.measurements.link', says: 'specs.menu.tool.measurementsSays', also: 'specs.menu.tool.measurementsAlso', icon: ChartNoAxesCombined, path: (org, { key }) => measurementsPath(org, key), shownWhen: inDepth(MEASUREMENTS_FLAG) },
  { id: 'lostPrograms', name: 'specs.lostPrograms.title', says: 'specs.menu.tool.lostProgramsSays', icon: FileQuestion, path: (org, { key }) => lostProgramsPath(org, key), shownWhen: inDepth(LOST_PROGRAMS_FLAG) },
  { id: 'upgrades', name: 'specs.upgrades.link', says: 'specs.menu.tool.upgradesSays', also: 'specs.menu.tool.upgradesAlso', icon: Cloud, path: (org, { key }) => platformUpgradesPath(org, key), shownWhen: inDepth(PLATFORM_UPGRADES_FLAG) },
  { id: 'whatChanged', name: 'specs.whatChanged.link', says: 'specs.menu.tool.whatChangedSays', icon: RefreshCw, path: (org, { key }) => whatChangedPath(org, key), shownWhen: inDepth('specs.feature_rechecks') },
  { id: 'ruleChecks', name: 'specs.ruleChecks.title', says: 'specs.menu.tool.ruleChecksSays', icon: ClipboardCheck, path: (org, { key }) => ruleChecksPath(org, key), shownWhen: inDepth('specs.rule_checks', (project) => projectAllows(project, 'document.suggest')) },
  { id: 'ruleCheckProgress', name: 'specs.ruleChecks.overview.title', says: 'specs.menu.tool.ruleCheckProgressSays', icon: ListChecks, path: (org, { key }) => ruleCheckProgressPath(org, key), shownWhen: inDepth('specs.rule_checks', (project) => projectAllows(project, 'document.edit')) },
  { id: 'ruleReasons', name: 'specs.ruleReasons.title', says: 'specs.menu.tool.ruleReasonsSays', also: 'specs.menu.tool.ruleReasonsAlso', icon: MessageSquareQuote, path: (org, { key }) => ruleReasonsPath(org, key), shownWhen: on('specs.full_depth') },
  { id: 'sharedRequirements', name: 'specs.shared.title', says: 'specs.menu.tool.sharedRequirementsSays', icon: Files, path: (org, { key }) => sharedRequirementsPath(org, key), shownWhen: inDepth(SHARED_REQUIREMENTS_FLAG) },
  { id: 'places', name: 'specs.places.link', says: 'specs.menu.tool.placesSays', also: 'specs.menu.tool.placesAlso', icon: MapPin, path: (org, { key }) => placesPath(org, key), shownWhen: inDepth('specs.places') },
  { id: 'forks', name: 'specs.forks.title', says: 'specs.menu.tool.forksSays', icon: GitFork, path: (org, { key }) => forksPath(org, key), shownWhen: inDepth('specs.product_forks') },
  { id: 'merge', name: 'specs.productMerge.title', says: 'specs.menu.tool.mergeSays', also: 'specs.menu.tool.mergeAlso', icon: GitMerge, path: (org, { key }) => mergePath(org, key), shownWhen: inDepth('specs.product_merge') },
  { id: 'compareSystems', name: 'specs.compareSystems.linkFromFeatures', says: 'specs.menu.tool.compareSystemsSays', icon: GitCompare, path: (org, { key }) => compareSystemsPath(org, [key]), shownWhen: inDepth('specs.compare_systems') },
]

export interface PlaceGroup {
  id: 'plan' | 'build' | 'learn' | 'agents' | 'quality' | 'planning' | 'oldSystems' | 'products' | 'history'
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
  { id: 'quality', name: 'specs.menu.group.quality', places: ['differences', 'security', 'openPoints', 'sourcesToCheck', 'questionSets', 'topics', 'ruleReasons', 'ruleChecks', 'ruleCheckProgress', 'whatChanged'] },
  { id: 'planning', name: 'specs.menu.group.planning', places: ['wholeProduct', 'results', 'outsideActions', 'releases', 'demands', 'scope', 'changes'] },
  { id: 'oldSystems', name: 'specs.menu.group.oldSystems', places: ['recovery', 'parity', 'cutover', 'measurements', 'lostPrograms', 'upgrades'] },
  { id: 'products', name: 'specs.menu.group.products', places: ['sharedRequirements', 'places', 'forks', 'merge', 'compareSystems'] },
  { id: 'history', name: 'specs.menu.group.history', places: ['history', 'ask'] },
]

/** Requirements: what were three tabs, as three pages with links between them. */
export const REQUIREMENT_PLACES: readonly PlaceId[] = ['specs', 'features', 'product']

/** The places that the person has, in the order of `PLACES`. */
export function placesFor(at: PlaceAccess): Place[] {
  const isPart = seesLess(at.project)
  const lists: ReadonlySet<PlaceId> = at.project.guest ? GUEST_TABS : PART_TABS
  return PLACES.filter(place => (place.shownWhen?.(at) ?? true) && (!isPart || place.id === 'home' || lists.has(place.id) || (place.id === 'design' && at.isOn('specs.full_depth'))))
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
