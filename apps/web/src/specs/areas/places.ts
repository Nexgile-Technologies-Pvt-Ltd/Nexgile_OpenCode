/**
 * What somebody with a role on a part of a project only can open (SGN-7, docs/specs/areas.md): the pages whose content the
 * server filters for them. Every other page of the project is about all of it, and is the not-found page for them, as it is
 * for somebody without a role (the server answers its requests the same way: `authz/area-routes.ts` of platform-api).
 */
import { createContext } from 'react'
import type { ProjectTab } from '../components/project-places'
import type { SpecsRoute } from '../paths'

export const PART_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>([
  'project', 'requirements', 'contents', 'spec', 'contract', 'specPlan', 'features', 'feature', 'items', 'epics', 'item', 'tests', 'testCase', 'knowledge', 'knowledgeFile', 'drawings', 'drawing', 'documentFile', 'ask', 'takeOver', 'runReport', 'stageList', 'waits', 'differences', 'difference',
])

export const PART_TABS: ReadonlySet<ProjectTab> = new Set<ProjectTab>(['specs', 'items', 'tests', 'features', 'knowledge', 'ask'])

/**
 * DGN-4, with `specs.full_depth`: also the map, on which only the parts of their own features have a name (`design-map/PartMap.tsx`), and the design of a
 * feature of theirs, or its place (DGN-5). Every other document of the design is the not-found page: the server answers so.
 */
export const PART_PAGES_IN_DEPTH: typeof PART_PAGES = new Set<SpecsRoute['page']>([...PART_PAGES, 'design', 'designDoc'])

/**
 * The same for a guest with a role on the whole project (SGN-10, `authz/guest-project-routes.ts`): also its test runs, bugs,
 * open points and every document. The page of a skill has no tab for them: the search and the project's home lead to it.
 */
export const GUEST_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>([
  ...PART_PAGES, 'newChange', 'product', 'projectDoc', 'design', 'designDoc', 'skill', 'testRuns', 'testRun', 'testBugs', 'testBug', 'openPoints', 'openPoint', 'oddities',
])

export const GUEST_TABS: ReadonlySet<ProjectTab> = new Set<ProjectTab>([...PART_TABS, 'product', 'design', 'openPoints'])

/** The pages of the project that open for the reader (`WithProject` says it), so that no link leads to one that does not; null: all of them. */
export const OpenPagesContext = createContext<ReadonlySet<SpecsRoute['page']> | null>(null)

/**
 * The pages with a text that is written live. When the person's access ends they stay open: the editor says so itself and
 * keeps the words it could not save, for copying. Every other page of the project becomes the not-found page.
 */
export const LIVE_TEXT_PAGES: ReadonlySet<SpecsRoute['page']> = new Set<SpecsRoute['page']>(['spec', 'contract', 'projectDoc', 'designDoc', 'designComponent', 'feature', 'skill'])

/** The page that shows, for `WithProject`, which knows the project; null outside the Specs area (tests). */
export const SpecsPageContext = createContext<SpecsRoute['page'] | null>(null)
