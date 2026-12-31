import { createContext, useContext, useEffect, type ComponentType, type Dispatch, type ReactElement, type SetStateAction } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { PlaceId } from './project-places'

// Only the project, for its side menu, a header and loading rows cross a route change. The destination still
// checks access before rendering any of its own content. PGE-1: the page of a document
// (`isDocument`) keeps its tree and its agent too, so that only the text changes.
export type LoadingFrame = { org: CurrentOrg; key: string; project: SpecProjectDetail; render(current: PlaceId | null, isDocument: boolean): ReactElement }
/**
 * The page of a document while it is read (`editor/DocumentLoading.tsx`). The first page of a document that opens brings it
 * along: the project's other pages do not load the tree for it, and from then on it is there without a wait.
 */
export interface DocumentLoadingProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  current: PlaceId | null
}
export const documentLoading: { Page: ComponentType<DocumentLoadingProps> | null } = { Page: null }
/** `undefined`: no page of the project has answered yet; null: the person has no such project, or not this page of it. */
export const PublishFrame = createContext<Dispatch<SetStateAction<LoadingFrame | null | undefined>> | null>(null)
export const ProjectPlaceholder = createContext<ReactElement | null>(null)
