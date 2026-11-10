import * as React from 'react'
import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import type { ProjectTools } from '@nexgile/shared/projects/tools'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { projectsAtom } from '@/atoms/projects'

/**
 * The tools of the session's project (PRJ-08): which sources and skills the composer
 * offers. Undefined when the session has no project, or the project narrows nothing.
 */
export function useSessionProjectTools(sessionId: string | undefined): ProjectTools | undefined {
  const projectIdAtom = React.useMemo(
    () => selectAtom(sessionMetaMapAtom, (map) => (sessionId ? map.get(sessionId)?.projectId : undefined)),
    [sessionId],
  )
  const projectId = useAtomValue(projectIdAtom)
  const projects = useAtomValue(projectsAtom)
  return React.useMemo(
    () => (projectId ? projects.find(p => p.config.id === projectId)?.config.tools : undefined),
    [projectId, projects],
  )
}
