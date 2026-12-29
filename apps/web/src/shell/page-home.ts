/** Where a page belongs: the project of a page of Specs. A page that is not there leads back to it (`NotFoundPage`). */
import { createContext } from 'react'

export interface PageHome {
  href: string
  name: string
}

/** Null: outside of a project, or somebody may not open it. */
export const PageHomeContext = createContext<PageHome | null>(null)
