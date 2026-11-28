/**
 * The folder the editor's side views (Explorer, Search, Run and Debug) work in: the working
 * directory of the session in the focused chat panel, or that session's own data folder when it
 * has none. It stays on the last session's folder while a non-chat panel (Settings, a page) has
 * focus, so the views don't empty out.
 *
 * Multi-root sessions (E2-10): `roots` lists every folder of the session, the primary one
 * (`root`) first. Views that work in one folder keep using `root`.
 */

import * as React from 'react'
import { atom, useAtom, useAtomValue } from 'jotai'
import { focusedPanelRouteAtom } from '@/atoms/panel-stack'
import { sessionAtomFamily, sessionMetaMapAtom } from '@/atoms/sessions'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { normalizeAdditionalDirectories } from '@nexgile/shared/protocol'

/** Session shown in the focused chat panel, if any. */
export function useFocusedChatSessionId(): string | null {
  const route = useAtomValue(focusedPanelRouteAtom)
  return React.useMemo(() => {
    if (!route) return null
    const nav = parseRouteToNavigationState(route)
    return nav?.navigator === 'sessions' && nav.details?.type === 'session' ? nav.details.sessionId : null
  }, [route])
}

export interface WorkbenchRoot {
  /** Absolute folder; null before any chat has been focused */
  root: string | null
  /** Every folder of the session, `root` first (multi-root, E2-10); empty when `root` is null */
  roots: string[]
  /** The session the folder belongs to */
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

export function useWorkbenchRoot(): WorkbenchRoot {
  const sessionId = useFocusedChatSessionId()
  const meta = useAtomValue(sessionMetaMapAtom).get(sessionId ?? '')
  const session = useAtomValue(sessionAtomFamily(sessionId ?? ''))
  const additional = session?.additionalDirectories ?? meta?.additionalDirectories
  const resolved = resolveWorkbenchRoot(sessionId, session?.workingDirectory ?? meta?.workingDirectory, session?.sessionFolderPath, additional)
  const rootsKey = resolved?.roots.join('\n') ?? ''
  // Same folders, same object: views keyed on `roots` don't start over on every session update
  const current = React.useMemo(() => resolved, [resolved?.root, resolved?.sessionId, rootsKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [last, setLast] = useAtom(lastRootAtom)
  React.useEffect(() => {
    if (current && (current.root !== last.root || current.sessionId !== last.sessionId || current.roots.join('\n') !== last.roots.join('\n'))) setLast(current)
  }, [current]) // eslint-disable-line react-hooks/exhaustive-deps
  return current ?? last
}
