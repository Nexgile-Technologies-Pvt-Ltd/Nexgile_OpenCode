/** The bar of a page of the new screens that has none of its own yet: its name, the search in this project, and the agent (SHL-1). */
import type { Ref } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { PageBar, type PageBarState } from './PageBar'
import { useSearchAndAgent } from './useSearchAndAgent'

interface FrameBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  title: string
  headingRef: Ref<HTMLHeadingElement> | undefined
  /** Not on the page of the agent itself. */
  withAgent: boolean
  state: PageBarState | null
}

export function FrameBar({ org, project, title, headingRef, withAgent, state }: FrameBarProps) {
  const [search, agent] = useSearchAndAgent(org, project)
  return <PageBar title={title} headingRef={headingRef} state={state} actions={[search, withAgent && agent]} />
}
