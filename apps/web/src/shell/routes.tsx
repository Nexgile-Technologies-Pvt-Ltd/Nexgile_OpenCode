/**
 * The web shell's route table (WEB-01): one row per page, with its path pattern, the page
 * (loaded when first shown) and whether it needs a signed-in person (WEB-03's `SignedInRoute`;
 * every `/o/:orgSlug/…` row is also inside `OrgRoute`, see `ShellApp.tsx`).
 *
 * Every route an issue has not built yet shows `PlaceholderPage`, which names the route and the
 * issue that fills it; that issue replaces its row's `page`. Organisation pages always start with
 * `/o/<orgSlug>` (#367, "Web routes"). Anything else is the not-found page.
 */
import type { ComponentType, LazyExoticComponent } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { lazyCode as lazy } from '@nexgile/ui/lazy-part'
import type { FlagKey } from '@nexgile/platform-client'
import { loadAppStrings, loadStudioStrings, withCoworkStrings, withMapStrings, withSettingsStrings, withSpecsStrings, withStudioStrings } from '../app-strings'
import { DEV_RUNNER_PATH } from '../../build/dev-proxy'
import { GUEST_INVITE_PATH } from '../guest/paths'
import { SETUP_STEP_PATH } from '../setup-step/steps'
import { withEditorStyles } from '../specs/editor/editor-styles'
import { startReadAhead } from './read-ahead'

/**
 * The part of the product a page belongs to. Crash reports carry it as the `area` tag (with the
 * route pattern and the release), which is how on-call filters the web's errors per feature;
 * later issues report with their own area.
 */
export const SHELL_AREAS = ['shell', 'auth', 'home', 'agents', 'workspace', 'settings', 'account', 'files', 'security', 'frames', 'specs', 'studio', 'map'] as const
export type ShellArea = (typeof SHELL_AREAS)[number]

export type ShellRouteName =
  | 'root'
  | 'signIn'
  | 'signUp'
  | 'welcome'
  | 'orgNew'
  | 'oauthDone'
  | 'invite'
  | 'preview'
  | 'publishedCreation'
  | 'guestInvite'
  | 'guestHome'
  | 'guestDocument'
  | 'guestChangeRequest'
  | 'guestQuestions'
  | 'answerQuestions'
  | 'runLink'
  | 'connectionTries'
  | 'connectionTry'
  | 'tryLink'
  | 'readyProject'
  | 'improveLink'
  | 'givenProjects'
  | 'hostedRuntimes'
  | 'setupStep'
  | 'wayBack'
  | 'account'
  | 'accountTab'
  | 'inbox'
  | 'unsubscribe'
  | 'orgHome'
  | 'home'
  | 'agents'
  | 'cowork'
  | 'agentsNew'
  | 'workspace'
  | 'workspaceCreation'
  | 'security'
  | 'searches'
  | 'attackTests'
  | 'incidents'
  | 'wiki'
  | 'dataAnswers'
  | 'pullRequests'
  | 'allWork'
  | 'talk'
  | 'published'
  | 'sharedChats'
  | 'ownComputers'
  | 'connectChat'
  | 'orgSettingsHome'
  | 'orgSettings'
  | 'specs'
  | 'studio'
  | 'companyMap'
  | 'oauthConsent'
  | 'oauthDevice'
  | 'oauthError'
  | 'feedbackForm'
  | 'legal'
  | 'subprocessorList'
  | 'guide'
  | 'devRunner'
  | 'devRunnerCreation'
  | 'devPieces'
  | 'devMap'

export interface ShellPageProps {
  /** The values of the pattern's `:name` parts (and `*` for the rest of a `/*` pattern). */
  params: Record<string, string>
}

export interface ShellRouteDefinition {
  name: ShellRouteName
  pattern: string
  /** The page, loaded the first time the route shows. */
  page: LazyExoticComponent<ComponentType<ShellPageProps>> | ComponentType<ShellPageProps>
  /** Whether the page needs a signed-in person (WEB-03). */
  signIn: boolean
  /** The area its crash reports are tagged with. */
  area: ShellArea
  /** The issue that builds the page, while it is a placeholder. */
  owner?: string
  /** A page that is the whole screen (the shared app), not inside `ShellFrame`. */
  fullScreen?: boolean
  /**
   * The feature flag (OPS-16) the page belongs to: while it is off for the person (in the page's
   * organisation), `FlagGate` shows `web.flags.disabled` instead of the page.
   */
  flag?: FlagKey
  /** The flag is off by default: the page waits for the platform's answer before it shows (`FlagGate`). */
  flagOffByDefault?: boolean
  /** A part of the page has a flag of its own, also off by default: the page shows as soon as one of the two is on. */
  flagOr?: FlagKey
}

const PlaceholderPage = lazy(() => import('./PlaceholderPage'))

/** A row whose page is not built yet: shows the route pattern and the issue that builds it. */
function placeholder(name: ShellRouteName, pattern: string, owner: string, signIn: boolean, area: ShellArea, flag?: FlagKey): ShellRouteDefinition {
  const page = (props: ShellPageProps) => <PlaceholderPage {...props} pattern={pattern} owner={owner} />
  page.displayName = `Placeholder(${name})`
  return { name, pattern, page, signIn, area, owner, ...(flag ? { flag } : {}) }
}

const AccountLayout = lazy(withSettingsStrings(i18n, () => import('../account/AccountLayout')))
const AgentsHomePage = lazy(() => import('../cloud/agents/AgentsHomePage'))
const NewWorkspacePage = lazy(() => import('../cloud/agents/NewWorkspacePage'))
const loadHome = () => import('../home/HomePage')
const HomePage = lazy(loadHome)
const loadCowork = () => import('../cloud/agents/CoworkPage')
const CoworkPage = lazy(loadCowork)
const SecurityPage = lazy(withCoworkStrings(i18n, () => import('../cloud/security/SecurityPage')))
const SearchesPage = lazy(withCoworkStrings(i18n, () => import('../cloud/searches/SearchesPage')))
const AttackTestsPage = lazy(withCoworkStrings(i18n, () => import('../cloud/attack-tests/AttackTestsPage')))
const IncidentsPage = lazy(withCoworkStrings(i18n, () => import('../cloud/incidents/IncidentsPage')))
const WikiPage = lazy(withCoworkStrings(i18n, () => import('../cloud/wiki/WikiPage')))
const AnswersPage = lazy(withCoworkStrings(i18n, () => import('../cloud/data/AnswersPage')))
const ConnectChatPage = lazy(withCoworkStrings(i18n, () => import('../cloud/chat-programs/ConnectChatPage')))
const AllWorkPage = lazy(withCoworkStrings(i18n, () => import('../cloud/all-work/AllWorkPage')))
const TalkPage = lazy(withCoworkStrings(i18n, () => import('../talk/TalkPage')))
const PullRequestsPage = lazy(withCoworkStrings(i18n, () => import('../cloud/pull-requests/PullRequestsPage')))
const ComputersPage = lazy(withCoworkStrings(i18n, () => import('../cloud/computers/ComputersPage')))
const PublishedPagesPage = lazy(withCoworkStrings(i18n, () => import('../cloud/published/PublishedPagesPage')))
const PublishedCreationPage = lazy(withCoworkStrings(i18n, () => import('../cloud/published/PublishedCreationPage')))
const SharedChatsPage = lazy(withCoworkStrings(i18n, () => import('../cloud/shared/SharedChatsPage')))
const WorkspacePage = lazy(() => import('../cloud/agents/WorkspacePage'))
const WorkspaceCreationPage = lazy(() => import('../cloud/agents/WorkspacePage').then(module => ({ default: module.WorkspaceCreationPage })))

/**
 * The Specs area with its strings and the styles of its documents, which the shell does not load at its start (build/locale-split.ts).
 * At the address of a project its first answers, and at every address of the area the page too, come at the same time, not after the area
 * (`read-ahead.ts`, `specs/page-code.ts`).
 */
const loadPageCode = withSpecsStrings(i18n, () => import('../specs/page-code'))
const loadArea = withEditorStyles(withSpecsStrings(i18n, () => import('../specs/routes')))
/** The code of the area and of the page at this address. The area asks for the page again, and says it when it does not come. */
const loadSpecsCode = (pathname: string) => {
  loadPageCode().then((code) => code.fetchPageAhead(pathname)).catch(() => undefined)
  return loadArea()
}
const loadSpecs = () => {
  const { pathname } = window.location
  startReadAhead(pathname)
  return loadSpecsCode(pathname)
}
const SpecsArea = lazy(loadSpecs)
const loadStudioProject = withStudioStrings(i18n, () => import('../studio/project/ProjectPage'))
/**
 * What the page of a project asks for once the area is there, asked for with it: its code, and the schemas of its first two questions to the
 * server. One after the other these were two more steps, each about a tenth of a second. Who asks for them again says it when they do not come.
 */
function fetchStudioAhead(pathname: string): void {
  if (!/^\/o\/[^/]+\/studio\/projects\/./.test(pathname)) return
  for (const code of [loadStudioProject(), import('@nexgile/platform-client/schemas/studio-projects'), import('@nexgile/platform-client/schemas/studio-progress')]) code.catch(() => undefined)
}
/** The Studio area (STU-1) with its strings: neither is in what the shell loads at its start (build/guards.ts holds that). */
async function loadStudio() {
  fetchStudioAhead(window.location.pathname)
  const [page] = await Promise.all([import('../studio/routes'), loadStudioStrings(i18n)])
  return page
}
/** The company map (#2424) with its strings. It asks for the code of its open tab itself (`company-map/tabs.ts`). */
const loadMap = withMapStrings(i18n, () => import('../company-map/MapPage'))
const loadMapEntries = withMapStrings(i18n, () => import('../company-map/EntriesPage'))
const loadMapEntry = withMapStrings(i18n, () => import('../company-map/open-entry'))
/**
 * People come to the tab Entries with a link to an entry. What its page asks first is asked as soon as it is known who is there (`company-map/entries-ahead.ts`), and its
 * code comes beside the map's page, which would ask for it only once it is there itself (`company-map/tabs.ts`).
 */
function fetchMapAhead(pathname: string): void {
  if (!/^\/o\/[^/]+\/map\/entries\/?$/.test(pathname)) return
  // the few files that ask, and then the two hundred that show: a browser runs them in the order in which they come
  const page = () => {
    loadMapEntries().catch(() => undefined)
    if (/[?&]entry=/.test(window.location.search)) loadMapEntry().catch(() => undefined)
  }
  import('../company-map/entries-ahead').then(({ startEntriesAhead }) => startEntriesAhead()).then(page, page)
}
/**
 * The code of a page of Specs, of Studio or of the company map is asked for as the app starts (`main.tsx`), not once the session has answered: it is most of what
 * such a page waits for. Whoever has to sign in first comes back to this address and has it then. What the page asks the server waits for the
 * session.
 */
export function startAreaCode(pathname: string): void {
  const area = /^\/o\/[^/]+\/(specs|studio|map)(?:\/|$)/.exec(pathname)?.[1]
  if (area === 'specs') loadSpecsCode(pathname).catch(() => undefined)
  if (area === 'studio') loadStudio().catch(() => undefined)
  if (area === 'map') {
    loadMap().catch(() => undefined)
    fetchMapAhead(pathname)
  }
}
const StudioArea = lazy(loadStudio)
const MapPage = lazy(loadMap)
const TryLinkPage = lazy(async () => ({ default: (await loadStudio()).TryLinkPage }))
const ImproveLinkPage = lazy(async () => ({ default: (await loadStudio()).ImproveLinkPage }))
const GivenProjectsPage = lazy(async () => ({ default: (await loadStudio()).GivenProjectsPage }))
const HostedRuntimesPage = lazy(async () => ({ default: (await loadStudio()).HostedRuntimesPage }))

// Code and translations only. No project reads, workspace creation or runner
// connections until the chosen product actually renders.
const productLoaders = {
  home: loadHome,
  agents: () => Promise.all([loadCowork(), import('../pages/WorkspaceAppPage'), loadAppStrings(i18n)]),
  specs: loadSpecs,
  studio: loadStudio,
  map: loadMap,
}
const warmed = new Set<keyof typeof productLoaders>()
export function warmProduct(area: keyof typeof productLoaders): void {
  if (warmed.has(area)) return
  warmed.add(area)
  void productLoaders[area]().catch(() => warmed.delete(area))
}
/** A guest's pages show documents with the Specs area's parts, and need its strings. */
const GuestPages = lazy(withEditorStyles(withSpecsStrings(i18n, () => import('../guest/GuestPages'))))
/** Pages of the area that stand at an address of their own, outside of every organisation or for whoever has the link. */
const RunLinkPage = lazy(withSpecsStrings(i18n, () => import('../specs/items/run/RunLinkPage')))
/** SWI-2: for the people who run the product; for everybody else the page says that it is not there. */
const TriesPage = lazy(withSpecsStrings(i18n, () => import('../specs/connection-tries/TriesPage')))
const MemberAnswerPage = lazy(withSpecsStrings(i18n, () => import('../specs/question-sets/MemberAnswerPage')))

/** The development runner (`/__dev/runner`) and the shared pieces of the Specs pages: in a development build only, never in production. */
export const DEV_ROUTES: readonly ShellRouteDefinition[] = import.meta.env.DEV
  ? [
      { name: 'devRunner', pattern: DEV_RUNNER_PATH, page: lazy(() => import('../dev/DevRunnerPage')), signIn: false, area: 'workspace', fullScreen: true },
      // A creation's own tab (WEB-09's Open in browser) on the development server
      { name: 'devRunnerCreation', pattern: `${DEV_RUNNER_PATH}/creation`, page: lazy(() => import('../dev/DevRunnerPage').then(module => ({ default: module.DevCreationPage }))), signIn: false, area: 'frames', fullScreen: true },
      // UIK-3: every shared piece in all its states, light and dark (docs/specs/screen-pieces.md)
      { name: 'devPieces', pattern: '/dev/pieces', page: lazy(withSpecsStrings(i18n, () => import('../dev/PiecesPage'))), signIn: false, area: 'specs', fullScreen: true },
      // GRF-1: the graph of the company map with made-up entries of any number (docs/cloud/company-map-graph.md)
      { name: 'devMap', pattern: '/dev/map', page: lazy(withMapStrings(i18n, () => import('../dev/MapPage'))), signIn: false, area: 'map', fullScreen: true },
    ]
  : []

export const SHELL_ROUTES: readonly ShellRouteDefinition[] = [
  { name: 'root', pattern: '/', page: lazy(() => import('./RootRedirect')), signIn: false, area: 'shell' },
  // WEB-03's pages: sign-in, sign-up, the first organisation, invitations and the account
  { name: 'signIn', pattern: '/sign-in', page: lazy(() => import('../pages/SignInPage')), signIn: false, area: 'auth' },
  { name: 'signUp', pattern: '/sign-up', page: lazy(() => import('../pages/SignUpPage')), signIn: false, area: 'auth' },
  { name: 'welcome', pattern: '/welcome', page: lazy(() => import('../pages/WelcomePage')), signIn: true, area: 'auth' },
  { name: 'orgNew', pattern: '/orgs/new', page: lazy(() => import('../pages/CreateOrgPage')), signIn: true, area: 'auth' },
  // WEB-16: where the hosted source callback sends the sign-in's popup; no session needed (`signed_out` is a result)
  { name: 'oauthDone', pattern: '/oauth/done', page: lazy(() => import('../pages/OAuthDonePage')), signIn: false, area: 'auth' },
  // The invitation token is in the fragment (#token=…), as PLT-04's acceptUrl builds it
  // Signed out, it keeps the token and offers the sign-in itself (WEB-03 step 9)
  { name: 'invite', pattern: '/invite', page: lazy(() => import('../pages/InvitePage')), signIn: false, area: 'auth' },
  // SGN-2.2: a guest's invitation (it handles the sign-in itself), and what an organisation shared with a guest
  { name: 'guestInvite', pattern: GUEST_INVITE_PATH, page: lazy(() => import('../guest/GuestInvitePage')), signIn: false, area: 'auth' },
  { name: 'guestHome', pattern: '/shared/:orgSlug', page: GuestPages, signIn: true, area: 'specs' },
  { name: 'guestDocument', pattern: '/shared/:orgSlug/:documentId', page: GuestPages, signIn: true, area: 'specs' },
  // SCP-3: a change request a guest is to decide
  { name: 'guestChangeRequest', pattern: '/shared/:orgSlug/changes/:requestId', page: GuestPages, signIn: true, area: 'specs' },
  // SCP-6: the questions somebody was asked, a guest and a member of the organisation
  { name: 'guestQuestions', pattern: '/shared/:orgSlug/questions/:setId', page: GuestPages, signIn: true, area: 'specs' },
  { name: 'answerQuestions', pattern: '/answer/:orgSlug/:setId', page: MemberAnswerPage, signIn: true, area: 'specs' },
  // CWK-5: the link of a pull request to the film of a run, which names nothing but the run
  { name: 'connectionTries', pattern: '/operate/connections', page: TriesPage, signIn: true, area: 'specs' },
  { name: 'connectionTry', pattern: '/operate/connections/:place', page: TriesPage, signIn: true, area: 'specs' },
  { name: 'runLink', pattern: '/run/:runId', page: RunLinkPage, signIn: true, area: 'specs' },
  // MDL-4: from the models of a Runtime to a conversation with them, which names the package and not the project
  { name: 'tryLink', pattern: '/try-models', page: TryLinkPage, signIn: true, area: 'studio' },
  // APP-1: from the Console of a Runtime to a ready project, for whoever is in one organisation or in several
  { name: 'readyProject', pattern: '/ready-projects/:readyId', page: lazy(() => import('./ReadyProjectRedirect')), signIn: true, area: 'studio' },
  // EVA-4: from the low marks of a round of judging to what goes wrong most with the agents of a package
  { name: 'improveLink', pattern: '/improve-agent', page: ImproveLinkPage, signIn: true, area: 'studio' },
  // LIB-4: what organisations sent for all others, for the people at Nexgile who check it. For everybody else there is no such page
  { name: 'givenProjects', pattern: '/given-projects', page: GivenProjectsPage, signIn: true, area: 'studio' },
  // RDY-8: the hosted Runtimes of all organisations, for the people of Nexgile who run and support them. For everybody else there is no such page
  { name: 'hostedRuntimes', pattern: '/hosted-runtimes', page: HostedRuntimesPage, signIn: true, area: 'studio' },
  // A step of an organisation's setup handed to a colleague (docs/cloud/setup.md): the link of the email
  { name: 'setupStep', pattern: SETUP_STEP_PATH, page: lazy(() => import('../setup-step/SetupStepPage')), signIn: false, area: 'settings' },
  // CTL-4: the link of the email to an Owner whom the list of allowed addresses refuses
  { name: 'wayBack', pattern: '/way-back', page: lazy(() => import('../pages/WayBackPage')), signIn: false, area: 'auth' },
  // SHW-1: the way to an app that runs in somebody's workspace; signed out it offers the sign-in itself
  { name: 'preview', pattern: '/previews/:name', page: lazy(() => import('../previews/PreviewPage')), signIn: false, area: 'workspace' },
  // SHW-3: a creation that somebody published; without an account it opens when it is for everybody with the link
  { name: 'publishedCreation', pattern: '/p/:name', page: PublishedCreationPage, signIn: false, area: 'workspace' },
  // WEB-15's account area: WEB-03's page is its first tab (profile); the other tabs are /account/<tab>
  { name: 'account', pattern: '/account', page: AccountLayout, signIn: true, area: 'account' },
  { name: 'accountTab', pattern: '/account/:tab', page: AccountLayout, signIn: true, area: 'account' },
  { name: 'inbox', pattern: '/inbox', page: lazy(() => import('../notifications/InboxPage')), signIn: true, area: 'account' },
  // An email's unsubscribe link (#t=…): works signed out, changes nothing until confirmed
  { name: 'unsubscribe', pattern: '/unsubscribe', page: lazy(() => import('../notifications/UnsubscribePage')), signIn: false, area: 'account' },
  // The organisation's own address, as its General settings show it: its first page
  { name: 'orgHome', pattern: '/o/:orgSlug', page: lazy(() => import('./OrgRedirect').then(module => ({ default: module.OrgHomeRedirect }))), signIn: true, area: 'shell' },
  // The first page after a sign-in (docs/cloud/home.md)
  { name: 'home', pattern: '/o/:orgSlug/home', page: HomePage, signIn: true, area: 'home' },
  // A chat begins with its first message, not with a workspace
  // Cowork opens the personal app. The switcher and old links still reach the workspace list.
  { name: 'agents', pattern: '/o/:orgSlug/agents', page: AgentsHomePage, signIn: true, area: 'agents' },
  { name: 'cowork', pattern: '/o/:orgSlug/agents/open', page: CoworkPage, signIn: true, area: 'workspace' },
  // OPS-16: creating a workspace and the Specs area each have their flag
  { name: 'agentsNew', pattern: '/o/:orgSlug/agents/new', page: NewWorkspacePage, signIn: true, area: 'agents', flag: 'cloud.workspace.create' },
  // WEB-05: both startup and the connected app stay under the product header
  { name: 'workspace', pattern: '/o/:orgSlug/agents/w/:workspaceId', page: WorkspacePage, signIn: true, area: 'workspace' },
  // A creation's own tab (WEB-09's Open in browser): the workspace page above with only the creation's view, on the
  // same runner connection (on the development server: /__dev/runner/creation)
  { name: 'workspaceCreation', pattern: '/o/:orgSlug/agents/w/:workspaceId/creation', page: WorkspaceCreationPage, signIn: true, area: 'frames', fullScreen: true },
  // SCN-1: what is weak in the code, and one finding (docs/cloud/security-findings.md)
  { name: 'security', pattern: '/o/:orgSlug/agents/security/*', page: SecurityPage, signIn: true, area: 'agents', flag: 'cloud.findings', flagOffByDefault: true },
  // SCN-2: whole repositories searched for weaknesses, and one search (docs/cloud/code-searches.md); SCN-7: new code against public code (docs/cloud/public-code-check.md)
  { name: 'searches', pattern: '/o/:orgSlug/agents/searches/*', page: SearchesPage, signIn: true, area: 'agents', flag: 'cloud.weakness_search', flagOr: 'cloud.public_code_check', flagOffByDefault: true },
  // SCN-6: a safe agent breaks into a target you own in a test environment, and one run (docs/cloud/attack-tests.md)
  { name: 'attackTests', pattern: '/o/:orgSlug/agents/attack-tests/*', page: AttackTestsPage, signIn: true, area: 'agents', flag: 'cloud.attack_tests', flagOffByDefault: true },
  // AUT-6: what an agent found out about the alarms, one incident, and the form of the agent (docs/cloud/alerts-and-incidents.md)
  { name: 'incidents', pattern: '/o/:orgSlug/agents/incidents/*', page: IncidentsPage, signIn: true, area: 'agents', flag: 'cloud.incident_agent', flagOffByDefault: true },
  // WIS-3: the wikis of the repositories, one of them, and one of its pages (docs/cloud/repository-wiki.md)
  { name: 'wiki', pattern: '/o/:orgSlug/agents/wiki/*', page: WikiPage, signIn: true, area: 'agents', flag: 'cloud.repository_wiki', flagOffByDefault: true },
  // WIS-5: the answers about data that people kept, and one of them (docs/cloud/data-questions.md)
  { name: 'dataAnswers', pattern: '/o/:orgSlug/agents/data/*', page: AnswersPage, signIn: true, area: 'agents', flag: 'cloud.data_agent', flagOffByDefault: true },
  // PRQ-4: the open pull requests of the connected repositories, and a page to read one of them (docs/cloud/read-pull-requests.md)
  { name: 'pullRequests', pattern: '/o/:orgSlug/agents/pull-requests/*', page: PullRequestsPage, signIn: true, area: 'agents', flag: 'cloud.pull_request_page', flagOffByDefault: true },
  // CLI-8: every chat and thread of all workspaces that the person may open (docs/cloud/all-work.md)
  { name: 'allWork', pattern: '/o/:orgSlug/agents/work', page: AllWorkPage, signIn: true, area: 'agents', flag: 'cloud.handoff', flagOffByDefault: true },
  // EVR-4: a talk with the agent, by voice (docs/cloud/talk-with-the-agent.md)
  { name: 'talk', pattern: '/o/:orgSlug/agents/talk', page: TalkPage, signIn: true, area: 'agents', flag: 'cloud.voice_talk', flagOffByDefault: true },
  // SHW-3: the creations with an address, and one of them for who looks after it (docs/cloud/published-creations.md)
  { name: 'published', pattern: '/o/:orgSlug/agents/published/*', page: PublishedPagesPage, signIn: true, area: 'agents', flag: 'cloud.published_creations', flagOffByDefault: true },
  // SHW-4: the chats that are shared alone, and one of them for whom it is shared with (docs/cloud/share-a-chat.md)
  { name: 'sharedChats', pattern: '/o/:orgSlug/agents/shared/*', page: SharedChatsPage, signIn: true, area: 'agents', flag: 'cloud.shared_chats', flagOffByDefault: true },
  // CLI-7: the computers of which a person lets their own chats use folders (docs/desktop/share-a-folder.md)
  { name: 'ownComputers', pattern: '/o/:orgSlug/agents/computers', page: ComputersPage, signIn: true, area: 'agents', flag: 'cloud.local_folder', flagOffByDefault: true },
  // DOR-4: the link that the bot of a chat program sends into somebody's own chat. Its secret stands behind `#`
  { name: 'connectChat', pattern: '/o/:orgSlug/connect-chat', page: ConnectChatPage, signIn: true, area: 'settings', flag: 'cloud.chat_programs', flagOffByDefault: true },
  // WEB-07's settings frame: its pages register in settings/pages/index.ts (WEB-07, WEB-16, WEB-17, WEB-18, OPS-07
  // data, PLT-18 sso, SPC pages); PLT-05's install callback lands on its Git page
  { name: 'orgSettingsHome', pattern: '/o/:orgSlug/settings', page: lazy(() => import('./OrgRedirect').then(module => ({ default: module.OrgSettingsRedirect }))), signIn: true, area: 'settings' },
  { name: 'orgSettings', pattern: '/o/:orgSlug/settings/:page', page: lazy(withSettingsStrings(i18n, () => import('../settings/OrgSettingsPage'))), signIn: true, area: 'settings' },
  // SPC-16's Specs area: the rest of the address is the area's own (specs/routes.tsx)
  { name: 'specs', pattern: '/o/:orgSlug/specs/*', page: SpecsArea, signIn: true, area: 'specs', flag: 'specs.enabled' },
  // STU-1's Studio area: the rest of the address is the area's own (studio/routes.tsx)
  { name: 'studio', pattern: '/o/:orgSlug/studio/*', page: StudioArea, signIn: true, area: 'studio', flag: 'studio.enabled', flagOffByDefault: true },
  // GRF-1, CMP-4: the company map, a page with a tab for each way to look at it; the rest of the address is the page's own (docs/cloud/company-map-graph.md)
  { name: 'companyMap', pattern: '/o/:orgSlug/map/*', page: MapPage, signIn: true, area: 'map', flag: 'cloud.company_map', flagOffByDefault: true },
  // HND-06: an app's OAuth sign-in asks the signed-in person; the error page needs no session
  { name: 'oauthConsent', pattern: '/oauth/consent', page: lazy(() => import('../oauth/ConsentPage')), signIn: true, area: 'auth' },
  { name: 'oauthDevice', pattern: '/oauth/device', page: lazy(() => import('../oauth/DevicePage')), signIn: true, area: 'auth' },
  { name: 'oauthError', pattern: '/oauth/error', page: lazy(() => import('../oauth/OAuthErrorPage')), signIn: false, area: 'auth' },
  // SAG-05: a project's public feedback form, signed out (a form that needs a sign-in asks for it on the page)
  { name: 'feedbackForm', pattern: '/f/:orgId/:token', page: lazy(() => import('../specs/feedback/PublicFormPage')), signIn: false, area: 'specs' },
  // OPS-14: the terms, acceptable use policy, privacy notice, subprocessors, cookies, DPA and notices, without signing in
  { name: 'legal', pattern: '/legal/:document', page: lazy(() => import('../legal/LegalPage')), signIn: false, area: 'shell' },
  // OPS-14: the links of the subprocessor-change list's emails (#t=…): work signed out, change nothing until pressed
  { name: 'subprocessorList', pattern: '/legal/subprocessors/:action', page: lazy(() => import('../legal/SubprocessorListPage')), signIn: false, area: 'shell' },
  // SRC-2: the guides a person sends to their IT (docs/specs/connect-*.md), without signing in
  { name: 'guide', pattern: '/guides/:guide', page: lazy(() => import('../guides/GuidePage')), signIn: false, area: 'specs' },
  ...DEV_ROUTES,
]
