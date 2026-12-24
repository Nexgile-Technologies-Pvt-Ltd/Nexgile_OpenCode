/**
 * What somebody with a role on a part of a project only can open (SGN-7, docs/specs/areas.md): the pages whose content the
 * server filters for them. Every other page of the project is about all of it, and is the not-found page for them, as it is
 * for somebody without a role (the server answers its requests the same way: `authz/area-routes.ts` of platform-api).
 */
import { createContext } from 'react'
import type { ProjectTab } from '../components/ProjectFrame'
import type { SpecsRoute } from '../paths'

export const PART_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>([
  'project', 'spec', 'contract', 'features', 'feature', 'items', 'item', 'tests', 'testCase', 'knowledge', 'knowledgeFile', 'documentFile', 'ask',
])

export const PART_TABS: ReadonlySet<ProjectTab> = new Set<ProjectTab>(['specs', 'items', 'tests', 'features', 'knowledge', 'ask'])

/** The same for a guest with a role on the whole project (SGN-10, `authz/guest-project-routes.ts`): also its test runs, bugs and open points. */
export const GUEST_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>([...PART_PAGES, 'testRuns', 'testRun', 'testBugs', 'testBug', 'openPoints', 'openPoint'])

export const GUEST_TABS: ReadonlySet<ProjectTab> = new Set<ProjectTab>([...PART_TABS, 'openPoints'])

/**
 * The pages with a text that is written live. When the person's access ends they stay open: the editor says so itself and
 * keeps the words it could not save, for copying. Every other page of the project becomes the not-found page.
 */
export const LIVE_TEXT_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>(['spec', 'contract', 'projectDoc', 'designDoc', 'designComponent', 'feature', 'skill'])

/** The page that shows, for `WithProject`, which knows the project; null outside the Specs area (tests). */
export const SpecsPageContext = createContext<SpecsRoute['page'] | null>(null)
