/**
 * The folder the editor's side views (Explorer, Search, Run and Debug) work in: the working
 * directory of the session in the focused chat panel, or that session's own data folder when it
 * has none. On a workstream's own page it is that workstream's folder. It stays on the last folder
 * while another panel (Settings, a page) has focus, so the views don't empty out.
 *
 * Multi-root sessions (E2-10): `roots` lists every folder of the session, the primary one
 * (`root`) first. Views that work in one folder keep using `root`.
 */

import * as React from 'react'
import { atom, useAtom, useAtomValue } from 'jotai'
import { focusedPanelRouteAtom } from '@/atoms/panel-stack'
import { projectsAtom } from '@/atoms/projects'
import { sessionAtomFamily, sessionMetaMapAtom } from '@/atoms/sessions'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { normalizeAdditionalDirectories } from '@nexgile/shared/protocol'
import type { LoadedProject } from '@nexgile/shared/projects/types'

/** What the focused panel shows: a chat, a workstream's own page, or neither. */
function useFocusedPlace(): { sessionId: string | null; projectSlug: string | null } {
  const route = useAtomValue(focusedPanelRouteAtom)
  return React.useMemo(() => {
    const nav = route ? parseRouteToNavigationState(route) : null
    return {
      sessionId: nav?.navigator === 'sessions' && nav.details?.type === 'session' ? nav.details.sessionId : null,
      projectSlug: nav?.navigator === 'projects' && nav.details?.type === 'project' ? nav.details.projectSlug : null,
    }
  }, [route])
}

/** Session shown in the focused chat panel, if any. */
export function useFocusedChatSessionId(): string | null {
  return useFocusedPlace().sessionId
}

export interface WorkbenchRoot {
  /** Absolute folder; null before any chat or workstream has been focused */
  root: string | null
  /** Every folder of the session, `root` first (multi-root, E2-10); empty when `root` is null */
  roots: string[]
  /** The session the folder belongs to; null for a workstream's folder */
  sessionId: string | null
}

const lastRootAtom = atom<WorkbenchRoot>({ root: null, roots: [], sessionId: null })

/** Pure part of useWorkbenchRoot. Exported for tests. */
export function resolveWorkbenchRoot(
  sessionId: string | null,
  workingDirectory: string | undefined,
  sessionFolderPath: string | undefined,
  additionalDirectories?: readonly string[],
): WorkbenchRoot | null {
  if (!sessionId) return null
  const root = workingDirectory || sessionFolderPath || null
  return root ? { root, roots: [root, ...normalizeAdditionalDirectories(root, additionalDirectories)], sessionId } : null
}

/** The folder of the workstream whose own page has focus, when it has one. Exported for tests. */
export function workstreamRoot(projects: readonly LoadedProject[], projectSlug: string | null): WorkbenchRoot | null {
  const root = projectSlug ? projects.find(project => project.config.slug === projectSlug)?.config.workingDirectory : undefined
  return root ? { root, roots: [root], sessionId: null } : null
}

export function useWorkbenchRoot(): WorkbenchRoot {
  const { sessionId, projectSlug } = useFocusedPlace()
  const projects = useAtomValue(projectsAtom)
  const meta = useAtomValue(sessionMetaMapAtom).get(sessionId ?? '')
  const session = useAtomValue(sessionAtomFamily(sessionId ?? ''))
  const additional = session?.additionalDirectories ?? meta?.additionalDirectories
  const resolved = resolveWorkbenchRoot(sessionId, session?.workingDirectory ?? meta?.workingDirectory, session?.sessionFolderPath, additional)
    ?? workstreamRoot(projects, projectSlug)
  const rootsKey = resolved?.roots.join('\n') ?? ''
  // Same folders, same object: views keyed on `roots` don't start over on every session update
  const current = React.useMemo(() => resolved, [resolved?.root, resolved?.sessionId, rootsKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [last, setLast] = useAtom(lastRootAtom)
  React.useEffect(() => {
    if (current && (current.root !== last.root || current.sessionId !== last.sessionId || current.roots.join('\n') !== last.roots.join('\n'))) setLast(current)
  }, [current]) // eslint-disable-line react-hooks/exhaustive-deps
  return current ?? last
}
