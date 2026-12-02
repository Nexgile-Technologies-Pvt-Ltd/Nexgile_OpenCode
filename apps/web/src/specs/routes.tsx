/**
 * The Specs area (SPC-16 step 1): WEB-01's shell reserves `/o/:orgSlug/specs/*` and renders `SpecsArea` (loaded the
 * first time a Specs page shows, inside `SignedInRoute`, `OrgRoute` and the `specs.enabled` flag), which reads the
 * rest of the address with `matchSpecsRoute` (`paths.ts`) and shows its page. An address that cannot exist is
 * WEB-01's not-found page without a request; a key or slug that does not resolve is the same page after the request.
 *
 * It also registers the `specs.` inbox links (`notification-links.ts`), which `notifications/runtime.ts` imports too.
 */
import NotFoundPage from '../shell/NotFoundPage'
import PlaceholderPage from '../shell/PlaceholderPage'
import type { ShellPageProps } from '../shell/routes'
import './notification-links'
import { matchSpecsRoute } from './paths'
import NewProjectPage from './pages/NewProjectPage'
import ProjectHomePage, { WithProject } from './pages/ProjectHomePage'
import ProjectSettingsPage from './pages/ProjectSettingsPage'
import SpecPage from './editor/SpecPage'
import SpecsHomePage from './pages/SpecsHomePage'
import ProductPage from './product-docs/ProductPage'
import ProjectDocPage from './product-docs/ProjectDocPage'
import ProjectHistoryPage from './versions/ProjectHistoryPage'

export { matchSpecsRoute, type SpecsRoute } from './paths'

/** The work item page's route while SPC-10 has not built it (the project must still resolve). */
export const WORK_ITEM_PATTERN = '/o/:orgSlug/specs/:projectKey/items/:itemKey'

export function SpecsArea({ params }: ShellPageProps) {
  const route = matchSpecsRoute(params['*'] ?? '')
  switch (route.page) {
    case 'home':
      return <SpecsHomePage />
    case 'newProject':
      return <NewProjectPage />
    case 'project':
      return <ProjectHomePage key={route.key} projectKey={route.key} />
    case 'settings':
      return <ProjectSettingsPage key={route.key} projectKey={route.key} tab={route.tab} />
    case 'spec':
      return <SpecPage key={`${route.key}/${route.specSlug}`} projectKey={route.key} specSlug={route.specSlug} documentKind={route.documentKind} />
    case 'product':
      return <ProductPage key={`${route.key}/product`} projectKey={route.key} />
    case 'projectDoc':
      return <ProjectDocPage key={`${route.key}/product/${route.name}`} projectKey={route.key} name={route.name} />
    case 'history':
      return <ProjectHistoryPage key={route.key} projectKey={route.key} />
    case 'item':
      return <WithProject key={route.key} projectKey={route.key} render={() => <PlaceholderPage params={params} pattern={WORK_ITEM_PATTERN} owner="SPC-10" />} />
    case 'notFound':
      return <NotFoundPage />
  }
}

export default SpecsArea
