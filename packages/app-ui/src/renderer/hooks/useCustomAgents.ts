import * as React from 'react'
import type { CustomAgentsListing, CustomAgentSummary } from '@nexgile/shared/custom-agents/types'

const EMPTY: CustomAgentsListing = {
  agents: [],
  issues: [],
  defaultAgentId: 'default',
  userAgentsDir: '',
  workspaceAgentsDir: '',
}

export interface UseCustomAgentsResult {
  listing: CustomAgentsListing
  /** Agents other than the built-in default (the ones offered as `/id` commands). */
  commandAgents: CustomAgentSummary[]
  /** Re-read the agent folders (they are read on demand, not watched). */
  refresh: () => Promise<CustomAgentsListing>
}

/**
 * Built-in, user (`~/.nexgile-opencode/agents`) and workspace (`.nexgile/agents`) agents
 * for a workspace and working directory (E9-7). Re-reads when the window
 * regains focus, so agent files edited outside the app show up.
 */
export function useCustomAgents(workspaceId: string | null | undefined, workingDirectory?: string): UseCustomAgentsResult {
  const [listing, setListing] = React.useState<CustomAgentsListing>(EMPTY)
  const requestRef = React.useRef(0)

  const refresh = React.useCallback(async (): Promise<CustomAgentsListing> => {
    if (!workspaceId || !window.electronAPI?.listCustomAgents) return EMPTY
    const request = ++requestRef.current
    try {
      const next = await window.electronAPI.listCustomAgents(workspaceId, workingDirectory)
      if (request === requestRef.current) setListing(next)
      return next
    } catch (error) {
      console.warn('[useCustomAgents] Failed to list agents:', error)
      return EMPTY
    }
  }, [workspaceId, workingDirectory])

  React.useEffect(() => {
    void refresh()
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const commandAgents = React.useMemo(
    () => listing.agents.filter(agent => agent.id !== 'default'),
    [listing.agents],
  )

  return { listing, commandAgents, refresh }
}
