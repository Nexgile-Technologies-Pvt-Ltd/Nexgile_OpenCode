/**
 * The Studio area (STU-1, docs/adr/0033-studio-runtime-and-adk.md): the shell renders it for `/o/:orgSlug/studio/*`, inside
 * `SignedInRoute`, `OrgRoute` and the switch `studio.enabled`. It loads with its strings when it is first opened; nothing of
 * it is in what the app loads at its start (`studioAtStart` in build/guards.ts fails the build).
 *
 * A page that is not the start page goes into `matchStudioRoute` (`paths.ts`) and loads by itself with `lazy()`.
 */
import NotFoundPage from '../shell/NotFoundPage'
import type { ShellPageProps } from '../shell/routes'
import { matchStudioRoute, type StudioRoute } from './paths'
import StudioHomePage from './StudioHomePage'

function StudioPage({ route }: { route: StudioRoute }) {
  switch (route.page) {
    case 'home':
      return <StudioHomePage />
    case 'notFound':
      return <NotFoundPage />
  }
}

export function StudioArea({ params }: ShellPageProps) {
  return (
    <div className="min-h-full min-w-0" data-studio-area="">
      <StudioPage route={matchStudioRoute(params['*'] ?? '')} />
    </div>
  )
}

export default StudioArea
