/**
 * Finding artifacts fast (ART-30 #263): the artifact changed last (`Ctrl+]`), opening one beside
 * the current chat (the search palette's Alt+Enter), and **Open in chat**: the session and turn that
 * made the current version, in the place it was made (a chat, a project chat, a thread's pane).
 */

import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { artifactPanelBySessionAtom, chatScrollTargetAtom, openInPanel } from '@/atoms/artifact-panel'
import { focusedSessionIdAtom } from '@/atoms/panel-stack'
import { projectsAtom } from '@/atoms/projects'
import { projectOpenThreadAtom, projectPageOpenTabsAtom, projectSideBySideAtom } from '@/atoms/project-page'
import { navigateFromHere, routes } from '@/lib/navigate'
import { artifactChatTarget } from './artifact-navigation-model'
import { openArtifactPage } from './artifact-open'

export { latestArtifact, artifactChatTarget, type ArtifactChatTarget } from './artifact-navigation-model'

/**
 * Opens an artifact beside the chat on screen (its side panel), else in the viewer. `compact`:
 * the window is too narrow for the panel.
 */
export function useOpenArtifactBeside(compact: boolean): (target: { id: string; version?: number }) => void {
  const store = useStore()
  const setPanels = useSetAtom(artifactPanelBySessionAtom)
  return React.useCallback((target) => {
    const sessionId = store.get(focusedSessionIdAtom)
    if (!sessionId || compact) {
      openArtifactPage(target)
      return
    }
    setPanels(previous => ({ ...previous, [sessionId]: openInPanel(previous[sessionId], target) }))
  }, [store, setPanels, compact])
}

/** **Open in chat**: goes to the session and turn that made the artifact's current version. */
export function useOpenArtifactInChat(workspaceId: string | null | undefined): (artifact: ArtifactConfig) => Promise<void> {
  const { t } = useTranslation()
  const projects = useAtomValue(projectsAtom)
  const setScrollTarget = useSetAtom(chatScrollTargetAtom)
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  const setSideBySide = useSetAtom(projectSideBySideAtom)
  return React.useCallback(async (artifact: ArtifactConfig) => {
    const goFromHere = navigateFromHere()
    let version: ArtifactVersion | undefined
    if (workspaceId) {
      try {
        const versions = await window.electronAPI.listArtifactVersions(workspaceId, artifact.id)
        version = versions.find(v => v.n === artifact.currentVersion)
      } catch {
        // The artifact's own record still names the chat that made it
      }
    }
    const target = artifactChatTarget(artifact, version)
    if (!target) {
      toast.error(t('artifacts.viewer.noChat'))
      return
    }
    setScrollTarget({
      sessionId: target.sessionId,
      ...(target.messageId ? { messageId: target.messageId } : {}),
      ...(target.turnId ? { turnId: target.turnId, artifactId: artifact.id, version: target.version } : {}),
    })
    const project = target.projectId ? projects.find(p => p.config.id === target.projectId) : undefined
    if (project && target.place !== 'session') {
      const slug = project.config.slug
      setTabs(previous => ({ ...previous, [slug]: 'chat' }))
      setSideBySide(previous => (previous[slug] ? { ...previous, [slug]: undefined } : previous))
      if (target.place === 'thread' && target.threadId) {
        setPanes(previous => ({ ...previous, [slug]: { threadId: target.threadId! } }))
      }
      goFromHere(routes.view.projects(slug))
      return
    }
    goFromHere(routes.view.allSessions(target.sessionId))
  }, [workspaceId, projects, setScrollTarget, setPanes, setTabs, setSideBySide, t])
}
