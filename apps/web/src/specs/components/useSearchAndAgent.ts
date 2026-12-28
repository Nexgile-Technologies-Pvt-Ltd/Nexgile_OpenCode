/**
 * The two buttons that a page of a project has in its `PageBar` when nothing of its own is more important: the search, with the
 * project filled in, and the agent (UIK-1). They stand for the search box and the button of the heading of before, so the keys of
 * the search work on the page too. The agent's button is left out where a guest works without the agent (SGN-10).
 */
import { useTranslation } from 'react-i18next'
import { Bot, Search } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { useAgentWorks } from '../agent/chat/AgentWorks'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { searchPath } from '../paths'
import { searchShortcutLabel } from '../search/model'
import { useSearchShortcut } from '../search/search-shortcut'
import type { PageBarActions } from './PageBar'

export function useSearchAndAgent(org: CurrentOrg, project: Pick<SpecProjectDetail, 'id' | 'key'>): PageBarActions {
  const { t } = useTranslation()
  const drawer = useAgentDrawer()
  const isAgentSeen = drawer.open && !drawer.folded
  const works = useAgentWorks({ orgId: org.orgId, projectId: project.id }) && !isAgentSeen
  const mayAsk = guestMayAsk(org.guest, useAgentReadiness(org.guest ? platform : null, org.orgId, project.id))
  const openSearch = () => navigateShell(searchPath(org.slug, `project:${project.key} `))
  // The search box of the screens of before listens for its keys itself; here the button stands for it
  useSearchShortcut(openSearch)
  return [
    { id: 'search', label: t('specs.search.box.label'), icon: Search, shortcut: searchShortcutLabel(isMac), onSelect: openSearch },
    mayAsk && { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), goesOn: works ? t('specs.agent.chat.helpers.works') : undefined, expanded: isAgentSeen, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: from => toggleAgentDrawer({ from }) },
  ]
}
