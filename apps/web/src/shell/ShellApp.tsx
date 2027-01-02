/**
 * The web shell (WEB-01): the page for the current path, in its frame, inside the crash
 * boundary. The path decides the page (`routes.tsx`); the shared app owns the query string.
 *
 * WEB-03's guards wrap the page: a row with `signIn: true` is inside `SignedInRoute` (signed out,
 * the tab goes to `/sign-in?returnTo=…`), and every `/o/:orgSlug/…` row also inside `OrgRoute`
 * (not a member: the not-found page; else the organisation is made current first). The header
 * carries the organisation switcher, and the re-authentication notice shows above any page. A row
 * with a feature flag (OPS-16) is inside `FlagGate`, which shows `web.flags.disabled` while it is off.
 *
 * WEB-15: the header's bell, and the notification runtime (stream, alerts and, on the shell's own pages, the
 * toaster), all loaded once someone is signed in (`notifications/shell-parts.tsx`).
 *
 * WEB-12: each page's title (`titles.ts`: the route's, or the page's own) and the route announcer, which reads the new
 * title after a route change.
 */
import { watchMovedUnder } from '@nexgile/ui/moved-under'
import { watchSecondClick } from '@nexgile/ui/second-click'
import { Suspense, useEffect, useLayoutEffect, type ReactElement, type ReactNode } from 'react'
import { CoworkFallback } from '../cloud/agents/HomeChatFrame'
import { DictationFields } from '../dictation/DictationFields'
import { webCrashReporter } from '../host/shell-host'
import { crashRouteOf } from '../host/crash'
import { AppLanguage } from '../languages/AppLanguage'
import { NotificationsRuntime } from '../notifications/shell-parts'
import { AddressGate } from './AddressGate'
import { KeyGate } from './KeyGate'
import { AskHost, AsksFirst } from './AskHost'
import { ShellErrorBoundary } from './CrashFallback'
import { FlagGate } from './FlagGate'
import { LoadingScreen } from './LoadingScreen'
import NotFoundPage from './NotFoundPage'
import { OrgRoute } from './OrgRoute'
import { KeptTyping } from './KeptTyping'
import { LeaveQuestion } from './LeaveQuestion'
import { NewerApp } from './NewerApp'
import { ReauthNotice } from './ReauthNotice'
import { RouteAnnouncer } from './RouteAnnouncer'
import { matchShellRoute, retainedWorkspacePath, trackWorkspaceEntry, useShellPath, useShellRoute, type ShellRoute } from './router'
import { SHELL_ROUTES, type ShellPageProps, type ShellRouteDefinition } from './routes'
import { useKnownSession } from './session'
import { ShellFrame } from './ShellFrame'
import { ShellHeaderEnd } from './ShellHeaderEnd'
import { SignedInRoute } from './SignedInRoute'
import { bySlug } from './slug-of-today'
import { useShellTheme } from './theme'
import { ROUTE_TITLE_KEYS, ShellTitle } from './titles'
import { useDrawnEachMinute } from './use-now'

/** The prefix of every organisation page (#367, "Web routes"). */
export const ORG_PATTERN_PREFIX = '/o/:orgSlug'

function reportShellCrash(routes: readonly ShellRouteDefinition[], error: unknown, componentStack: string) {
  const { area } = crashRouteOf(window.location.pathname, routes)
  webCrashReporter.captureException(error, { tags: { area }, extra: { componentStack } })
}

/** The page inside the guards its row asks for. */
export function guardPage(definition: ShellRouteDefinition, params: Record<string, string>, page: ReactNode, visible = true): ReactNode {
  let content = page
  // Inside `OrgRoute`, so an organisation page's flag is read for that organisation
  if (definition.flag) content = <FlagGate flag={definition.flag} offByDefault={definition.flagOffByDefault ?? false} or={definition.flagOr}>{content}</FlagGate>
  // WEB-12: the route's title, inside OrgRoute for the organisation's name; a page's own title wins (titles.ts)
  content = <><ShellTitle titleKey={visible ? ROUTE_TITLE_KEYS[definition.name] : null} />{content}</>
  // CTL-4, CTL-9: also the pages of a guest and the questions of a colleague, which name the organisation in their address
  if (params.orgSlug !== undefined) content = <AddressGate slug={params.orgSlug}><KeyGate slug={params.orgSlug}>{content}</KeyGate></AddressGate>
  const orgPage = definition.pattern === ORG_PATTERN_PREFIX || definition.pattern.startsWith(`${ORG_PATTERN_PREFIX}/`)
  if (orgPage) content = <OrgRoute slug={params.orgSlug ?? ''}>{content}</OrgRoute>
  if (definition.signIn || orgPage) content = <SignedInRoute>{content}</SignedInRoute>
  return content
}

/**
 * A page that is left open goes on with the time: "2 hours ago" and "today" are drawn again each minute, and when somebody comes back to it, also where
 * nothing else changes. A part that remembers what it drew (`memo`), or that is drawn apart from its page, asks for it itself (`use-now.ts`).
 */
function PageOfNow({ of: Page, params }: ShellPageProps & { of: ShellRouteDefinition['page'] }): ReactElement {
  useDrawnEachMinute()
  return <Page params={params} />
}

export function ShellApp({ routes = SHELL_ROUTES }: { routes?: readonly ShellRouteDefinition[] }) {
  const route = useShellRoute(routes)
  // Nexgile's light palette where an account is entered
  useShellTheme(route.name === 'signIn' || route.name === 'signUp')

  const definition = route.name === 'notFound' ? undefined : routes.find(item => item.name === route.name)
  function renderPage(target: ShellRoute, visible = true) {
    const row = routes.find(item => item.name === target.name)
    const Page = row?.page
    const page = Page && row ? guardPage(row, target.params, <PageOfNow of={Page} params={target.params} />, visible) : <NotFoundPage />
    const fallback = (target.name === 'cowork' || target.name === 'workspace') && session && membership && !membership.suspended
      ? <CoworkFallback orgId={membership.orgId} userId={session.user.id} />
      : <LoadingScreen />
    return (
      <ShellErrorBoundary key={target.pattern ?? target.path} onError={(error, stack) => reportShellCrash(routes, error, stack)}>
        <Suspense fallback={fallback}>{page}</Suspense>
      </ShellErrorBoundary>
    )
  }
  // A mounted Cowork has a second React root and a single host. Keep its
  // position stable while the other products own the visible page.
  const inWorkspace = route.name === 'cowork' || route.name === 'workspace'
  const { session } = useKnownSession()
  const path = useShellPath()
  const retained = retainedWorkspacePath(path)
  const workspace = inWorkspace ? route : retained ? matchShellRoute(retained, routes) : null
  const membership = bySlug(session?.memberships, workspace?.params.orgSlug)
  const entryPath = membership && !membership.suspended ? (inWorkspace ? path : retained) : undefined
  const here = bySlug(session?.memberships, route.params.orgSlug)
  useEffect(() => watchSecondClick(), [])
  useEffect(() => watchMovedUnder(), [])
  // CTL-10: a company's own installation sends nothing home, from its browsers neither
  const isOwnInstallation = !!session?.isSingleOrg
  useLayoutEffect(() => { if (isOwnInstallation) webCrashReporter.forbid() }, [isOwnInstallation])
  useLayoutEffect(() => {
    if (entryPath) return trackWorkspaceEntry(entryPath)
  }, [entryPath])
  return (
    <>
      {definition?.fullScreen ? <div className="h-full">{renderPage(route)}</div> : (
        <ShellFrame headerEnd={<ShellHeaderEnd />}>
          {workspace && (inWorkspace || (membership && !membership.suspended)) && (
            <div key={`${session?.user.id}/${membership?.orgId}/${membership?.role}/${inWorkspace ? path : retained}`}
              className="h-full" hidden={!inWorkspace} data-app-covered={inWorkspace ? undefined : ''}>
              {renderPage(workspace, inWorkspace)}
            </div>
          )}
          {!inWorkspace && renderPage(route)}
        </ShellFrame>
      )}
      <AppLanguage route={route} area={definition?.area} />
      <ReauthNotice />
      <NewerApp />
      <KeptTyping />
      {here && !here.suspended && <DictationFields orgId={here.orgId} inWorkspace={inWorkspace} />}
      <LeaveQuestion />
      <AskHost />
      {here && !here.suspended && <AsksFirst orgId={here.orgId} />}
      <RouteAnnouncer />
      <NotificationsRuntime toaster={!definition?.fullScreen && definition?.area !== 'workspace'} />
    </>
  )
}
