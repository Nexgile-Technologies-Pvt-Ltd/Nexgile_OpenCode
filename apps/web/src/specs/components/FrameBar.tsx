/**
 * The bar of a page of the new screens that has none of its own yet: its name, the search in this project, and the agent (SHL-1).
 * What has **Connections** (LNK-2) has that button in the place of the search, which stands in the menu then; its keys work all the same.
 * So has the home, whose main button is **New change** (HLP-2). The home greets the person, and its menu leads whoever may add knowledge to it.
 */
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { BookPlus, Sparkles } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { greetingFor } from '../../home/greeting'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { canManageKnowledge } from '../knowledge/model'
import { knowledgePath, startChangePath } from '../paths'
import { seesLess } from '../permissions'
import { PageBar, type PageBarState } from './PageBar'
import { useSearchAndAgent } from './useSearchAndAgent'

interface FrameBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  title: string
  headingRef: Ref<HTMLHeadingElement> | undefined
  /** Not on the page of the agent itself. */
  withAgent: boolean
  /** The page is the project's home: it greets the person. */
  isHome: boolean
  /** The door to **New change**, on the home. */
  newChange: boolean
  /** What the page is, for **Connections** (`document:<id>`); null where it has none. */
  connections: string | null
  state: PageBarState | null
}

export function FrameBar({ org, project, title, headingRef, withAgent, isHome, newChange, connections, state }: FrameBarProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [search, agent] = useSearchAndAgent(org, project)
  const connected = useConnectionsAction(connections)
  const door = newChange && { id: 'newChange', label: t('specs.newChange.title'), icon: Sparkles, primary: true, href: startChangePath(org.slug, project.key), data: { 'data-new-change-door': '' } }
  const adds = newChange && !seesLess(project) && canManageKnowledge({ projectRole: project.myRole })
  const knowledge = adds && { id: 'addKnowledge', label: t('specs.project.home.addKnowledge'), icon: BookPlus, href: knowledgePath(org.slug, project.key) }
  const isSearchInMenu = connected !== null || newChange
  return (
    <PageBar
      title={title}
      headingRef={headingRef}
      state={state}
      fact={project.kind === 'programme' ? t('specs.programmes.one') : isHome ? greetingFor(t, session?.user.displayName, Date.now()) : null}
      actions={door ? [withAgent && agent, door] : [connected ?? search, withAgent && agent]}
      menu={[{ id: 'page', entries: [knowledge, isSearchInMenu && search] }]}
    />
  )
}
