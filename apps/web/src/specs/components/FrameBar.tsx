/**
 * The bar of a page of the new screens that has none of its own yet: its name, the search in this project, and the agent (SHL-1).
 * What has **Connections** (LNK-2) has that button in the place of the search, which stands in the menu then; its keys work all the same.
 */
import type { Ref } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { PageBar, type PageBarState } from './PageBar'
import { useSearchAndAgent } from './useSearchAndAgent'

interface FrameBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  title: string
  headingRef: Ref<HTMLHeadingElement> | undefined
  /** Not on the page of the agent itself. */
  withAgent: boolean
  /** What the page is, for **Connections** (`document:<id>`); null where it has none. */
  connections: string | null
  state: PageBarState | null
}

export function FrameBar({ org, project, title, headingRef, withAgent, connections, state }: FrameBarProps) {
  const [search, agent] = useSearchAndAgent(org, project)
  const connected = useConnectionsAction(connections)
  return (
    <PageBar
      title={title}
      headingRef={headingRef}
      state={state}
      actions={[connected ?? search, withAgent && agent]}
      menu={connected && search ? [{ id: 'page', entries: [search] }] : undefined}
    />
  )
}
