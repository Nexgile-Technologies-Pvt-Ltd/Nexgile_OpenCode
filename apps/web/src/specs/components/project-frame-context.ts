import { createContext, type ReactElement } from 'react'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { ProjectTab } from './ProjectFrame'

// Only a header and loading rows cross a route change. The destination still
// checks access before rendering any of its own content.
export type LoadingFrame = { org: CurrentOrg; key: string; render(current: ProjectTab | null): ReactElement }
export const PublishFrame = createContext<((frame: LoadingFrame | null) => void) | null>(null)
export const ProjectPlaceholder = createContext<ReactElement | null>(null)
