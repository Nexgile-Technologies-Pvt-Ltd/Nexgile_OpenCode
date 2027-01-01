/**
 * Opening a session found outside its workstream (Search): a thread's chat opens in its thread pane
 * on the workstream's Chat tab, where the thread lives, not as a loose chat. Any other session (a
 * plain chat, a thread's helper chat, a session bound to no workstream, or Threads off) opens as a
 * chat, as before.
 */

import { useCallback } from 'react'
import { useSetAtom } from 'jotai'
import { projectOpenThreadAtom, projectPageOpenTabsAtom, projectSideBySideAtom } from '@/atoms/project-page'
import { navigateFromHere, routes } from '@/lib/navigate'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { listedInWorkstream } from '@nexgile/shared/threads/session-placement'

interface Params {
  workspaceId: string | null | undefined
  projects: LoadedProject[]
  threadsEnabled: boolean
  /** The session's workstream, if it has one (from its meta) */
  projectIdOf: (sessionId: string) => string | undefined
}

export function useOpenSessionInWorkstream({ workspaceId, projects, threadsEnabled, projectIdOf }: Params): (sessionId: string) => Promise<void> {
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  const setSideBySide = useSetAtom(projectSideBySideAtom)
  return useCallback(async (sessionId: string) => {
    const goFromHere = navigateFromHere()
    const projectId = projectIdOf(sessionId)
    const project = projectId ? projects.find(p => p.config.id === projectId) : undefined
    const ids = new Set(projects.map(p => p.config.id))
    if (workspaceId && project && listedInWorkstream({ projectId }, ids, threadsEnabled)) {
      try {
        const state = await window.electronAPI.threads.getProject(workspaceId, project.config.slug)
        const thread = state.threads.find(th => th.sessionId === sessionId)
        if (thread) {
          const slug = project.config.slug
          setTabs(previous => ({ ...previous, [slug]: 'chat' }))
          setSideBySide(previous => (previous[slug] ? { ...previous, [slug]: undefined } : previous))
          setPanes(previous => ({ ...previous, [slug]: { threadId: thread.id } }))
          goFromHere(routes.view.projects(slug))
          void window.electronAPI.threads.markRead(workspaceId, slug, [thread.id]).catch(() => {})
          return
        }
      } catch {
        // The workstream's threads could not be read: the chat itself still opens
      }
    }
    goFromHere(routes.view.allSessions(sessionId))
  }, [workspaceId, projects, threadsEnabled, projectIdOf, setPanes, setTabs, setSideBySide])
}
