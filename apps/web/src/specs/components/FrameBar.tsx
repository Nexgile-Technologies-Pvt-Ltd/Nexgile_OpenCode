/**
 * The bar of a page of the new screens that has none of its own yet: its name, the search in this project, and the agent (SHL-1).
 * What has **Connections** (LNK-2) has that button in the place of the search, which stands in the menu then; its keys work all the same.
 * So has the home, whose main button is **New change** (HLP-2).
 */
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { startChangePath } from '../paths'
import { PageBar, type PageBarState } from './PageBar'
import { useSearchAndAgent } from './useSearchAndAgent'

interface FrameBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  title: string
  headingRef: Ref<HTMLHeadingElement> | undefined
  /** Not on the page of the agent itself. */
  withAgent: boolean
  /** The door to **New change**. */
  newChange: boolean
  /** What the page is, for **Connections** (`document:<id>`); null where it has none. */
  connections: string | null
  state: PageBarState | null
}

export function FrameBar({ org, project, title, headingRef, withAgent, newChange, connections, state }: FrameBarProps) {
  const { t } = useTranslation()
  const [search, agent] = useSearchAndAgent(org, project)
  const connected = useConnectionsAction(connections)
  const door = newChange && { id: 'newChange', label: t('specs.newChange.title'), icon: Sparkles, primary: true, href: startChangePath(org.slug, project.key), data: { 'data-new-change-door': '' } }
  const isSearchInMenu = connected !== null || newChange
  return (
    <PageBar
      title={title}
      headingRef={headingRef}
      state={state}
      fact={project.kind === 'programme' ? t('specs.programmes.one') : null}
      actions={door ? [withAgent && agent, door] : [connected ?? search, withAgent && agent]}
      menu={isSearchInMenu && search ? [{ id: 'page', entries: [search] }] : undefined}
    />
  )
}
