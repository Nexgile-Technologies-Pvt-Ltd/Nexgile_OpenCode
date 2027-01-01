/**
 * The bar of a page that has none of its own: its name, the search in this project, and the agent (SHL-1).
 * What has **Connections** (LNK-2) has that button in the place of the search, which stands in the menu then; its keys work all the same.
 * So has the home, whose main button is **New change** (HLP-2). The home greets the person, and its menu leads whoever may add knowledge to it.
 * And so has a smaller tool with a main button: it says what it is, what its button does and what else there is with `own`, and begins with
 * its content below the bar.
 */
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { BookPlus, FilePlus2, Sparkles } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { greetingFor } from '../../home/greeting'
import { serverNow } from '../../server-clock'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { canManageKnowledge } from '../knowledge/model'
import { knowledgePath, startChangePath } from '../paths'
import { seesLess } from '../permissions'
import { useCopyLinkEntry } from './copy-link'
import { PageBar, type PageBarAction, type PageBarGroup, type PageBarState } from './PageBar'
import { useSearchAndAgent } from './useSearchAndAgent'

/** What a page without a bar of its own has to say in this one. */
export interface OwnInBar {
  /** What is so about the thing on the page: a test run that is done. */
  state?: PageBarState | null
  /** One short sentence without a full stop: what the page is for, or how far the thing on it is. */
  fact?: string | null
  /** The main button, for whoever may press it. */
  action?: PageBarAction | false
  /** The main button or the entries depend on an answer that is on its way (`PageBarProps.waits`). */
  waits?: boolean
  /** The path of the thing on the page, for **Copy link**; a list has none. */
  link?: string | null
  /** Everything else that can be done to the whole page. */
  entries?: PageBarGroup['entries']
}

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
  own: OwnInBar | null
  /** The project is read, or its page: nobody knows yet which buttons come. */
  loading: boolean
}

export function FrameBar({ org, project, title, headingRef, withAgent, isHome, newChange, connections, own, loading }: FrameBarProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [search, agent] = useSearchAndAgent(org, project)
  const connected = useConnectionsAction(connections)
  const copyLink = useCopyLinkEntry()
  const door = newChange && { id: 'newChange', label: t('specs.newChange.title'), icon: withAgent ? Sparkles : FilePlus2, primary: true, href: startChangePath(org.slug, project.key), data: { 'data-new-change-door': '' } }
  const adds = newChange && !seesLess(project) && canManageKnowledge({ projectRole: project.myRole })
  const knowledge = adds && { id: 'addKnowledge', label: t('specs.project.home.addKnowledge'), icon: BookPlus, href: knowledgePath(org.slug, project.key) }
  const main = door || (own?.action ? { primary: true, ...own.action } : false)
  const isSearchInMenu = connected !== null || main !== false
  return (
    <PageBar
      title={title}
      headingRef={headingRef}
      state={own?.state ?? null}
      fact={project.kind === 'programme' ? t('specs.programmes.one') : isHome ? greetingFor(t, session?.user.displayName, serverNow()) : (own?.fact ?? null)}
      waits={loading || own?.waits === true}
      actions={main ? [withAgent && agent, main] : [connected ?? search, withAgent && agent]}
      menu={[{ id: 'own', entries: own?.entries ?? [] }, { id: 'page', entries: [knowledge, own?.link ? copyLink(own.link) : false, isSearchInMenu && search] }]}
    />
  )
}
