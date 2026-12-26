/**
 * The Studio area (STU-1, docs/adr/0033-studio-runtime-and-adk.md): the shell renders it for `/o/:orgSlug/studio/*`, inside
 * `SignedInRoute`, `OrgRoute` and the switch `studio.enabled`. It loads with its strings when it is first opened; nothing of
 * it is in what the app loads at its start (`studioAtStart` in build/guards.ts fails the build).
 *
 * A page that is not the start page goes into `matchStudioRoute` (`paths.ts`) and loads by itself with `lazy()`.
 */
import { lazy, Suspense, useEffect, useRef } from 'react'
import NotFoundPage from '../shell/NotFoundPage'
import type { ShellPageProps } from '../shell/routes'
import { speakFor } from '../shell/voice'
import { watchForms } from './first-wrong'
import { useKeptPlaces } from './kept-place'
import { matchStudioRoute, type StudioRoute } from './paths'
import StudioHomePage from './StudioHomePage'

const ProjectPage = lazy(() => import('./project/ProjectPage'))
const RuntimesPage = lazy(() => import('./runtimes/RuntimesPage'))

function StudioPage({ route }: { route: StudioRoute }) {
  switch (route.page) {
    case 'home':
      return <StudioHomePage />
    case 'runtimes':
      return <Suspense fallback={null}><RuntimesPage /></Suspense>
    case 'project':
      return <Suspense fallback={null}><ProjectPage key={route.projectId} projectId={route.projectId} view={route.view} /></Suspense>
    case 'notFound':
      return <NotFoundPage />
  }
}

export function StudioArea({ params }: ShellPageProps) {
  const route = matchStudioRoute(params['*'] ?? '')
  useKeptPlaces()
  const area = useRef<HTMLDivElement>(null)
  useEffect(watchForms, [])
  useEffect(() => speakFor(area.current!), [])
  return (
    // A project fills the window, and what is in it scrolls by itself
    <div ref={area} className={route.page === 'project' ? 'h-full min-w-0' : 'min-h-full min-w-0'} data-studio-area="">
      <StudioPage route={route} />
    </div>
  )
}

export default StudioArea
