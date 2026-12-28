import { createContext, type ReactElement } from 'react'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { PlaceId } from './project-places'

// Only a header and loading rows cross a route change. The destination still
// checks access before rendering any of its own content.
export type LoadingFrame = { org: CurrentOrg; key: string; render(current: PlaceId | null): ReactElement }
export const PublishFrame = createContext<((frame: LoadingFrame | null) => void) | null>(null)
export const ProjectPlaceholder = createContext<ReactElement | null>(null)
