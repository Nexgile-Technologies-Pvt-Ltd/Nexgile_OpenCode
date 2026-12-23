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

/** The page that shows, for `WithProject`, which knows the project; null outside the Specs area (tests). */
export const SpecsPageContext = createContext<SpecsRoute['page'] | null>(null)
