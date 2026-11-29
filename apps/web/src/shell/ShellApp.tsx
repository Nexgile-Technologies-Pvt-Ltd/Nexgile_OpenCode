/**
 * The web shell (WEB-01): the page for the current path, in its frame, inside the crash
 * boundary. The path decides the page (`routes.tsx`); the shared app owns the query string.
 */
import { Suspense } from 'react'
import { webCrashReporter } from '../host/shell-host'
import { crashRouteOf } from '../host/crash'
import { ShellErrorBoundary } from './CrashFallback'
import { LoadingScreen } from './LoadingScreen'
import NotFoundPage from './NotFoundPage'
import { useShellRoute } from './router'
import { SHELL_ROUTES, type ShellRouteDefinition } from './routes'
import { ShellFrame } from './ShellFrame'

function reportShellCrash(routes: readonly ShellRouteDefinition[], error: unknown, componentStack: string) {
  const { area } = crashRouteOf(window.location.pathname, routes)
  webCrashReporter.captureException(error, { tags: { area }, extra: { componentStack } })
}

export function ShellApp({ routes = SHELL_ROUTES }: { routes?: readonly ShellRouteDefinition[] }) {
  const route = useShellRoute(routes)
  const definition = route.name === 'notFound' ? undefined : routes.find(item => item.name === route.name)
  const Page = definition?.page
  const page = Page ? <Page params={route.params} /> : <NotFoundPage />
  const content = (
    <ShellErrorBoundary key={route.pattern ?? route.path} onError={(error, stack) => reportShellCrash(routes, error, stack)}>
      <Suspense fallback={<LoadingScreen />}>{page}</Suspense>
    </ShellErrorBoundary>
  )
  return definition?.fullScreen ? <div className="h-full">{content}</div> : <ShellFrame>{content}</ShellFrame>
}
