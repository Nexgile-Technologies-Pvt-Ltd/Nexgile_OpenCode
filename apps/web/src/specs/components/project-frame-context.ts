import { createContext, type Dispatch, type ReactElement, type SetStateAction } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { PlaceId } from './project-places'

// Only the project, for its side menu, a header and loading rows cross a route change. The destination still
// checks access before rendering any of its own content.
export type LoadingFrame = { org: CurrentOrg; key: string; project: SpecProjectDetail; render(current: PlaceId | null): ReactElement }
/** `undefined`: no page of the project has answered yet; null: the person has no such project, or not this page of it. */
export const PublishFrame = createContext<Dispatch<SetStateAction<LoadingFrame | null | undefined>> | null>(null)
export const ProjectPlaceholder = createContext<ReactElement | null>(null)
