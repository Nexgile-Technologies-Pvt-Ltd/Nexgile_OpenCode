/**
 * Page titles of the shell (WEB-12 step 5). `document.title` is `<page> · <organisation> · <product>` (Proposed
 * format; D6 may rename the product), without the organisation outside an organisation's pages.
 *
 * Every route has a title. `ROUTE_TITLE_KEYS` gives most of them: `ShellApp` renders `ShellTitle` with the route's
 * key next to the page. A page whose title says more than its route (a settings page, an account tab, the not-found
 * page shown for a missing organisation) calls `useShellTitle` itself, and a page's own title wins over the route's.
 * The workspace page keeps WEB-05's `<workspace> · <organisation>` (`useWholeTitle`), to which WEB-02 adds its unread
 * `(N) `, and the legal pages and the guides keep the title of their text: their routes have no key here.
 *
 * Each new title also goes to the route announcer (`RouteAnnouncer.tsx`), so a screen reader that does not read a
 * focus move still names the new page. The first title of a page load is not announced: the screen reader reads the
 * page as it loads.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { apart } from './display'
import { useOptionalCurrentOrg } from './OrgRoute'
import type { ShellRouteName } from './routes'

/** The key of each route's title; null where the page sets its own. */
export const ROUTE_TITLE_KEYS: Readonly<Record<ShellRouteName | 'notFound', string | null>> = {
  root: 'web.titles.loading',
  signIn: 'web.titles.signIn',
  signUp: 'web.titles.signUp',
  welcome: 'web.titles.welcome',
  orgNew: 'web.titles.newOrg',
  oauthDone: 'web.titles.oauthDone',
  invite: 'web.titles.invite',
  wayBack: 'web.titles.wayBack',
  guestInvite: 'web.titles.guestInvite',
  setupStep: 'web.titles.setupStep',
  preview: 'web.titles.preview',
  publishedCreation: 'web.titles.publishedCreation',
  guestHome: 'web.titles.shared',
  // The document's own title, once it is read: GuestDocumentPage
  guestDocument: 'web.titles.sharedDocument',
  // The request's own title, once it is read: GuestChangePage
  guestChangeRequest: 'web.titles.sharedChange',
  // The title of the questions, once they are read: AnswerSheet
  guestQuestions: 'web.titles.questions',
  answerQuestions: 'web.titles.answerQuestions',
  // Only sends the tab on, or says that it cannot: RunLinkPage
  runLink: null,
  // The list, or the connection that is open: TriesPage
  connectionTries: null,
  connectionTry: null,
  // The same: TryLinkPage, ImproveLinkPage
  tryLink: null,
  improveLink: null,
  // The same: ReadyProjectRedirect
  readyProject: null,
  // The list or the project that is open: GivenProjectsPage
  givenProjects: null,
  // HostedRuntimesPage
  hostedRuntimes: null,
  // The tab's name: AccountLayout
  account: null,
  accountTab: null,
  inbox: 'web.titles.inbox',
  unsubscribe: 'web.titles.unsubscribe',
  agents: 'web.titles.agents',
  security: 'web.titles.security',
  incidents: 'web.titles.incidents',
  searches: 'web.titles.searches',
  attackTests: 'web.titles.attackTests',
  wiki: 'web.titles.wiki',
  dataAnswers: 'web.titles.dataPages',
  pullRequests: 'web.titles.pullRequests',
  allWork: 'web.titles.allWork',
  talk: 'web.titles.talk',
  published: 'web.titles.published',
  sharedChats: 'web.titles.sharedChats',
  ownComputers: 'web.titles.ownComputers',
  connectChat: 'web.titles.connectChat',
  home: 'web.titles.home',
  cowork: 'web.titles.cowork',
  agentsNew: 'web.titles.newWorkspace',
  // WEB-05's own title
  workspace: null,
  workspaceCreation: null,
  // The page's name: OrgSettingsPage
  orgSettings: null,
  // Addresses that only send the tab on (OrgRedirect): the page they lead to has the title
  orgHome: null,
  orgSettingsHome: null,
  specs: 'web.titles.specs',
  studio: 'web.titles.studio',
  companyMap: 'web.titles.companyMap',
  oauthConsent: 'web.titles.oauthConsent',
  oauthDevice: 'web.titles.oauthDevice',
  oauthError: 'web.titles.oauthError',
  feedbackForm: 'web.titles.feedback',
  // OPS-14's own title
  legal: null,
  // The page's own: confirm or unsubscribe (SubprocessorListPage)
  subprocessorList: null,
  // The guide's own title (GuidePage)
  guide: null,
  // Development only
  devRunner: null,
  devRunnerCreation: null,
  devPieces: null,
  devMap: null,
  notFound: 'web.titles.notFound',
}

/**
 * `<page> · <organisation> · <product>`, without the organisation when there is none. Two names in Arabic or Hebrew beside each other, such as a
 * page's and its project's, would change places in the tab: each of them is held (`apart`).
 */
export function shellTitle(page: string, product: string, organisation?: string | null): string {
  return [page, organisation, product].filter(part => !!part).join(' · ').split(' · ').map(part => apart(part)).join(' · ')
}

/** A title's place: a page's own (1) wins over its route's (0); among equals the one that showed last. */
interface Entry {
  id: number
  priority: 0 | 1
  title: string
}

let nextId = 1
let entries: Entry[] = []
let applied: string | null = null
let announced = ''
const listeners = new Set<() => void>()

/** The document the titles go to (a test passes its own). */
let target: { title: string } | null = typeof document === 'undefined' ? null : document

function apply(): void {
  const top = [...entries].sort((a, b) => a.priority - b.priority || a.id - b.id).at(-1)
  if (!top) {
    // The page that shows now names the tab itself (a guide, a creation): the next title is set and read again, even
    // when it is the one from before that page
    if (applied !== null) applied = ''
    return
  }
  if (!target || top.title === applied) return
  const first = applied === null
  applied = top.title
  target.title = top.title
  if (first) return
  announced = top.title
  for (const listener of listeners) listener()
}

function put(entry: Entry): void {
  entries = [...entries.filter(item => item.id !== entry.id), entry]
  apply()
}

function remove(id: number): void {
  entries = entries.filter(item => item.id !== id)
  apply()
}

/**
 * Sets the tab's title to the page's while it shows: `key` translated with `params`, then the current organisation's
 * name (on an organisation's pages) and the product. A null key sets nothing.
 */
export function useShellTitle(key: string | null, params?: Record<string, string>, priority: 0 | 1 = 1): void {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  useWholeTitle(key ? shellTitle(t(key, params), t('web.shell.productName'), org?.name) : null, priority)
}

/** Sets the tab's title to `title`, word for word, while the page shows: a workspace's `<workspace> · <organisation>`. */
export function useWholeTitle(title: string | null, priority: 0 | 1 = 1): void {
  // One id for the life of the component: a changed title keeps its place among the others
  const id = useRef(0)
  if (id.current === 0) id.current = nextId++
  useEffect(() => {
    if (title === null) remove(id.current)
    else put({ id: id.current, priority, title })
  }, [title, priority])
  useEffect(() => () => remove(id.current), [])
}

/** The route's title (`ShellApp`): below any title its page sets itself. */
export function ShellTitle({ titleKey }: { titleKey: string | null }): null {
  useShellTitle(titleKey, undefined, 0)
  return null
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The last title announced: empty until the first route change. */
export function useAnnouncedTitle(): string {
  return useSyncExternalStore(subscribe, () => announced, () => '')
}

/** For tests: a fresh store writing to `doc`. */
export function resetShellTitlesForTests(doc: { title: string } | null): void {
  entries = []
  applied = null
  announced = ''
  target = doc
}
