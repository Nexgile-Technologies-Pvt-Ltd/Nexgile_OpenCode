/**
 * The web shell's route table (WEB-01): one row per page, with its path pattern, the page
 * (loaded when first shown) and whether it needs a signed-in person (WEB-03's `SignedInRoute`;
 * every `/o/:orgSlug/…` row is also inside `OrgRoute`, see `ShellApp.tsx`).
 *
 * Every route an issue has not built yet shows `PlaceholderPage`, which names the route and the
 * issue that fills it; that issue replaces its row's `page`. Organisation pages always start with
 * `/o/<orgSlug>` (#367, "Web routes"). Anything else is the not-found page.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { FlagKey } from '@nexgile/platform-client'
import { DEV_RUNNER_PATH } from '../../build/dev-proxy'

/**
 * The part of the product a page belongs to. Crash reports carry it as the `area` tag (with the
 * route pattern and the release), which is how on-call filters the web's errors per feature;
 * later issues report with their own area.
 */
export const SHELL_AREAS = ['shell', 'auth', 'agents', 'workspace', 'settings', 'account', 'files', 'security', 'frames'] as const
export type ShellArea = (typeof SHELL_AREAS)[number]

export type ShellRouteName =
  | 'root'
  | 'signIn'
  | 'signUp'
  | 'welcome'
  | 'orgNew'
  | 'oauthDone'
  | 'invite'
  | 'account'
  | 'accountTab'
  | 'inbox'
  | 'unsubscribe'
  | 'agents'
  | 'agentsNew'
  | 'workspace'
  | 'workspaceCreation'
  | 'orgSettings'
  | 'specs'
  | 'oauthConsent'
  | 'oauthError'
  | 'feedbackForm'
  | 'legal'
  | 'devRunner'
  | 'devRunnerCreation'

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
}

const PlaceholderPage = lazy(() => import('./PlaceholderPage'))

/** A row whose page is not built yet: shows the route pattern and the issue that builds it. */
function placeholder(name: ShellRouteName, pattern: string, owner: string, signIn: boolean, area: ShellArea, flag?: FlagKey): ShellRouteDefinition {
  const page = (props: ShellPageProps) => <PlaceholderPage {...props} pattern={pattern} owner={owner} />
  page.displayName = `Placeholder(${name})`
  return { name, pattern, page, signIn, area, owner, ...(flag ? { flag } : {}) }
}

const AgentsHomePage = lazy(() => import('../cloud/agents/AgentsHomePage'))
const GitInstallReturnPage = lazy(() => import('../cloud/agents/GitInstallReturnPage'))
const NewWorkspacePage = lazy(() => import('../cloud/agents/NewWorkspacePage'))
const WorkspacePage = lazy(() => import('../cloud/agents/WorkspacePage'))
const WorkspaceCreationPage = lazy(() => import('../cloud/agents/WorkspacePage').then(module => ({ default: module.WorkspaceCreationPage })))

/**
 * `/o/:orgSlug/settings/:page` (WEB-07's row): WEB-04's Git page on `settings/git`, where PLT-05's install callback
 * returns the person; every other settings page is still WEB-07's placeholder. WEB-07 replaces the whole row.
 */
function orgSettingsRow(): ShellRouteDefinition {
  const row = placeholder('orgSettings', '/o/:orgSlug/settings/:page', 'WEB-07', true, 'settings')
  const Placeholder = row.page
  const page = (props: ShellPageProps) => (props.params.page === 'git' ? <GitInstallReturnPage {...props} /> : <Placeholder {...props} />)
  // Still WEB-07's placeholder for every page but git, so it keeps the placeholder's name and owner
  page.displayName = `${(Placeholder as { displayName?: string }).displayName}+git`
  return { ...row, page }
}

/** The development runner (`/__dev/runner`): in a development build only, never in production. */
const DEV_ROUTES: ShellRouteDefinition[] = import.meta.env.DEV
  ? [
      { name: 'devRunner', pattern: DEV_RUNNER_PATH, page: lazy(() => import('../dev/DevRunnerPage')), signIn: false, area: 'workspace', fullScreen: true },
      // A creation's own tab (WEB-09's Open in browser) on the development server
      { name: 'devRunnerCreation', pattern: `${DEV_RUNNER_PATH}/creation`, page: lazy(() => import('../dev/DevRunnerPage').then(module => ({ default: module.DevCreationPage }))), signIn: false, area: 'frames', fullScreen: true },
    ]
  : []

export const SHELL_ROUTES: readonly ShellRouteDefinition[] = [
  { name: 'root', pattern: '/', page: lazy(() => import('./RootRedirect')), signIn: false, area: 'shell' },
  // WEB-03's pages: sign-in, sign-up, the first organisation, invitations and the account
  { name: 'signIn', pattern: '/sign-in', page: lazy(() => import('../pages/SignInPage')), signIn: false, area: 'auth' },
  { name: 'signUp', pattern: '/sign-up', page: lazy(() => import('../pages/SignUpPage')), signIn: false, area: 'auth' },
  { name: 'welcome', pattern: '/welcome', page: lazy(() => import('../pages/WelcomePage')), signIn: true, area: 'auth' },
  { name: 'orgNew', pattern: '/orgs/new', page: lazy(() => import('../pages/CreateOrgPage')), signIn: true, area: 'auth' },
  placeholder('oauthDone', '/oauth/done', 'WEB-16', true, 'auth'),
  // The invitation token is in the fragment (#token=…), as PLT-04's acceptUrl builds it
  // Signed out, it keeps the token and offers the sign-in itself (WEB-03 step 9)
  { name: 'invite', pattern: '/invite', page: lazy(() => import('../pages/InvitePage')), signIn: false, area: 'auth' },
  // WEB-15 turns it into /account/:tab, with this page as its first tab (profile)
  { name: 'account', pattern: '/account', page: lazy(() => import('../pages/AccountPage')), signIn: true, area: 'account' },
  placeholder('accountTab', '/account/:tab', 'WEB-15', true, 'account'),
  placeholder('inbox', '/inbox', 'WEB-15', true, 'account'),
  placeholder('unsubscribe', '/unsubscribe', 'WEB-15', false, 'account'),
  { name: 'agents', pattern: '/o/:orgSlug/agents', page: AgentsHomePage, signIn: true, area: 'agents' },
  // OPS-16: creating a workspace and the Specs area each have their flag
  { name: 'agentsNew', pattern: '/o/:orgSlug/agents/new', page: NewWorkspacePage, signIn: true, area: 'agents', flag: 'cloud.workspace.create' },
  // WEB-05: the shared app on the workspace's runner (the start-up view draws its own frame)
  { name: 'workspace', pattern: '/o/:orgSlug/agents/w/:workspaceId', page: WorkspacePage, signIn: true, area: 'workspace', fullScreen: true },
  // A creation's own tab (WEB-09's Open in browser): the workspace page above with only the creation's view, on the
  // same runner connection (on the development server: /__dev/runner/creation)
  { name: 'workspaceCreation', pattern: '/o/:orgSlug/agents/w/:workspaceId/creation', page: WorkspaceCreationPage, signIn: true, area: 'frames', fullScreen: true },
  // Pages from WEB-04, WEB-07, WEB-16, WEB-17, WEB-18, OPS-07 (data), PLT-18 (sso), PLT-05 (git), PLT-16 (billing)
  orgSettingsRow(),
  placeholder('specs', '/o/:orgSlug/specs/*', 'SPC-03', true, 'shell', 'specs.enabled'),
  placeholder('oauthConsent', '/oauth/consent', 'HND-06', true, 'auth'),
  placeholder('oauthError', '/oauth/error', 'HND-06', false, 'auth'),
  placeholder('feedbackForm', '/f/:orgId/:token', 'SAG-05', false, 'shell'),
  placeholder('legal', '/legal/:document', 'OPS-14', false, 'shell'),
  ...DEV_ROUTES,
]
