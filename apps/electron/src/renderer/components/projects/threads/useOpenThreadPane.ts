/** THR-07: opening a thread's pane on its project's Chat tab, from any tab of the project's page. */

import { useCallback } from 'react'
import { useSetAtom } from 'jotai'
import { projectOpenThreadAtom, projectPageOpenTabsAtom } from '@/atoms/project-page'

/** Opens a thread's pane (the panel at the right of the project chat) and marks the thread read. */
export function useOpenThreadPane(workspaceId: string, projectSlug: string): (threadId: string) => void {
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  return useCallback((threadId: string) => {
    setPanes(prev => ({ ...prev, [projectSlug]: { threadId } }))
    setTabs(prev => ({ ...prev, [projectSlug]: 'chat' }))
    void window.electronAPI.threads.markRead(workspaceId, projectSlug, [threadId]).catch(() => {})
  }, [setPanes, setTabs, workspaceId, projectSlug])
}
