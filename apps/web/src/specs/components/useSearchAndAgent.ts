/**
 * The two buttons that a page of a project has in its `PageBar` when nothing of its own is more important: the search, with the
 * project filled in, and the agent (UIK-1). They stand for the search box and the button of the heading of before, so the keys of
 * the search work on the page too. Where the search stands in the header of the window (EAS-5), it has no second button. The agent's button is left out where the person has no agent (`may-ask.ts`).
 */
import { useTranslation } from 'react-i18next'
import { Bot, Search } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { useAgentWorks } from '../agent/chat/AgentWorks'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { useMayAsk } from '../agent/may-ask'
import { searchPath } from '../paths'
import { searchShortcutLabel } from '../search/model'
import { useSearchName } from '../search/search-name'
import { useSearchInHeader } from '../search/header-search'
import { useSearchShortcut } from '../search/search-shortcut'
import type { PageBarActions } from './PageBar'

export function useSearchAndAgent(org: CurrentOrg, project: Pick<SpecProjectDetail, 'id' | 'key'>): PageBarActions {
  const { t } = useTranslation()
  const drawer = useAgentDrawer()
  const isAgentSeen = drawer.open && !drawer.folded
  const works = useAgentWorks({ orgId: org.orgId, projectId: project.id }) && !isAgentSeen
  const mayAsk = useMayAsk(org, project.id)
  const searchName = useSearchName(org.orgId)
  const openSearch = () => navigateShell(searchPath(org.slug, `project:${project.key} `))
  useSearchShortcut(openSearch)
  const isInHeader = useSearchInHeader(org.orgId)
  return [
    !isInHeader && { id: 'search', label: searchName, icon: Search, shortcut: searchShortcutLabel(isMac), onSelect: openSearch },
    mayAsk && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), goesOn: works ? t('specs.agent.chat.helpers.works') : undefined, expanded: isAgentSeen, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: from => toggleAgentDrawer({ from }) },
  ]
}
