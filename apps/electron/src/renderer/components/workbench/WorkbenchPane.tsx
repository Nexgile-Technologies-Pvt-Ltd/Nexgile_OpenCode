/**
 * The workbench's place in the shell: the panel at the window's right edge, beside the chat
 * panels, with a resize edge. Its toolbar is part of the desktop title-bar row.
 *
 * Kept small and eagerly loaded; the editor itself (Monaco) loads on first open. Also owns
 * the workbench's persistence (per workspace) and its global actions.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import * as storage from '@/lib/local-storage'
import { useAction } from '@/actions'
import { updateWorkbenchAtom, workbenchStateAtom, WORKBENCH_UPDATE_EVENT } from '@/atoms/workbench'
import { focusedPanelRouteAtom } from '@/atoms/panel-stack'
import { useAppShellContext } from '@/context/AppShellContext'
import { addPendingContext } from '@/lib/chat-context'
import { getActiveEditor, selectionContextItem } from '@/lib/workbench-bridge'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import { navigate, routes } from '@/lib/navigate'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import {
  getActiveTab,
  normalizeWorkbenchState,
  setWorkbenchOpen,
  setWorkbenchWidth,
  splitTabRight,
  MIN_WORKBENCH_WIDTH,
} from './workbench-state'

const Workbench = React.lazy(() => import('./Workbench'))

/** Session shown in the focused chat panel, if any. */
function useFocusedChatSessionId(): string | null {
  const route = useAtomValue(focusedPanelRouteAtom)
  return React.useMemo(() => {
    if (!route) return null
    const nav = parseRouteToNavigationState(route)
    return nav?.navigator === 'sessions' && nav.details?.type === 'session' ? nav.details.sessionId : null
  }, [route])
}

/** Load the workspace's workbench layout and save changes back (tabs and width, not file contents). */
function useWorkbenchPersistence(workspaceId: string | null | undefined) {
  const state = useAtomValue(workbenchStateAtom)
  const update = useSetAtom(updateWorkbenchAtom)
  const loadedFor = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (!workspaceId) return
    loadedFor.current = workspaceId
    update(() => normalizeWorkbenchState(storage.get(storage.KEYS.workbenchLayout, null, workspaceId)))
  }, [workspaceId, update])

  React.useEffect(() => {
    if (!workspaceId || loadedFor.current !== workspaceId) return
    const timer = setTimeout(() => storage.set(storage.KEYS.workbenchLayout, state, workspaceId), 200)
    return () => clearTimeout(timer)
  }, [state, workspaceId])
}

export function WorkbenchPane({ maxWidth }: { maxWidth: number }) {
  const { t } = useTranslation()
  const state = useAtomValue(workbenchStateAtom)
  const update = useSetAtom(updateWorkbenchAtom)
  const { activeWorkspaceId, onCreateSession } = useAppShellContext()
  const focusedSessionId = useFocusedChatSessionId()
  useWorkbenchPersistence(activeWorkspaceId)

  // Apply updates posted from outside React (openFileInWorkbench, openChatInWorkbench…).
  React.useEffect(() => {
    const onUpdate = (e: Event) => {
      const fn = (e as CustomEvent<Parameters<typeof update>[0]>).detail
      if (typeof fn === 'function') update(fn)
    }
    window.addEventListener(WORKBENCH_UPDATE_EVENT, onUpdate)
    return () => window.removeEventListener(WORKBENCH_UPDATE_EVENT, onUpdate)
  }, [update])

  useAction('view.toggleWorkbench', () => update(s => setWorkbenchOpen(s, !s.open)))

  const hasSelection = () => !!getActiveEditor()?.getSelection()
  useAction('editor.addSelectionToChat', () => {
    const item = selectionContextItem()
    if (!item) return
    if (!focusedSessionId) {
      toast.info(t('workbench.noChatForSelection'))
      return
    }
    addPendingContext(focusedSessionId, item)
    dispatchFocusInputEvent({ sessionId: focusedSessionId })
  }, { enabled: hasSelection }, [focusedSessionId, t])

  useAction('editor.newChatWithSelection', () => {
    const item = selectionContextItem()
    if (!item || !activeWorkspaceId) return
    void onCreateSession(activeWorkspaceId).then((session) => {
      addPendingContext(session.id, item)
      navigate(routes.view.allSessions(session.id))
      setTimeout(() => dispatchFocusInputEvent({ sessionId: session.id }), 50)
    })
  }, { enabled: hasSelection }, [activeWorkspaceId, onCreateSession])

  useAction('editor.splitRight', () => {
    const tab = getActiveTab(state)
    if (tab) update(s => splitTabRight(s, s.activeGroupId, tab.id))
  }, { enabled: () => state.open && !!getActiveTab(state) }, [state])

  // Drag the pane's left edge to resize.
  const startResize = React.useCallback((e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = state.width
    const onMove = (ev: PointerEvent) => update(s => setWorkbenchWidth(s, Math.min(maxWidth, startWidth + (startX - ev.clientX))))
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [state.width, maxWidth, update])

  if (!state.open) return null
  const width = Math.max(MIN_WORKBENCH_WIDTH, Math.min(state.width, maxWidth))
  return (
    <aside
      aria-label={t('workbench.title')}
      // Right-edge panel: its header insets past the title-bar actions and caption buttons (index.css)
      data-panel-edge-right=""
      className="relative h-full shrink-0 bg-paper shadow-elev-0 overflow-hidden"
      style={{ width }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('workbench.resize')}
        className="absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 z-10 cursor-col-resize hover:bg-accent/30"
        onPointerDown={startResize}
      />
      <React.Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner /></div>}>
        <Workbench />
      </React.Suspense>
    </aside>
  )
}
