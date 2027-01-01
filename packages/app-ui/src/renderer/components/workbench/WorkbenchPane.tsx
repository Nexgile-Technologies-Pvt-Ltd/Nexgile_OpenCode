/**
 * The workbench's place in the shell: a panel beside the chat panels — on their right by default,
 * or on their left (View → Move Editor Left) — with a resize edge on the side facing them. Its
 * toolbar is part of the desktop title-bar row.
 *
 * Kept small and eagerly loaded; the editor itself (Monaco) loads on first open. Also owns
 * the workbench's persistence (per workspace) and its global actions.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import * as storage from '@/lib/local-storage'
import { useAction } from '@/actions'
import { updateWorkbenchAtom, workbenchStateAtom, WORKBENCH_UPDATE_EVENT } from '@/atoms/workbench'
import type { ShellSide } from '@/components/app-shell/shell-layout'
import { useAppShellContext } from '@/context/AppShellContext'
import { PanelRightEdgeProvider } from '@/context/PanelEdgeContext'
import { addPendingContext } from '@/lib/chat-context'
import { showChatNotStarted } from '@/lib/chat-not-started'
import { getActiveEditor, selectionContextItem } from '@/lib/workbench-bridge'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import { navigateFromHere, routes } from '@/lib/navigate'
import { useFocusedChatSessionId } from './use-workbench-root'
import { requestExplorerFocus } from './explorer/focus-request'
import { focusSearchView } from './search-view-events'
import {
  getActiveTab,
  normalizeWorkbenchState,
  setWorkbenchOpen,
  setWorkbenchWidth,
  showSideView,
  splitTabRight,
  getWorkbenchDragWidth,
  getWorkbenchPaneWidth,
} from './workbench-state'

export { getWorkbenchPaneWidth }

const Workbench = lazyPart(() => import('./Workbench'))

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

interface WorkbenchPaneProps {
  maxWidth: number
  /** Narrowest it may render (default MIN_WORKBENCH_WIDTH): at the window's right edge, room for its title row beside the title-bar controls */
  minWidth?: number
  /** Side of the chat panels the pane sits on */
  position?: ShellSide
  /** CSS flex order in the panel stack (shell-layout.ts) */
  order?: number
  /** The pane is the leftmost column: its header insets past the title-bar controls there */
  isAtLeftEdge?: boolean
  /** The pane is the rightmost column: its header insets past the window actions */
  isAtRightEdge?: boolean
  /**
   * The pane is the outer column on its side (the sidebar is on the other edge): it stays in view
   * when the columns overflow the window, and the chat panels scroll beneath it.
   */
  sticky?: boolean
}

export function WorkbenchPane({
  maxWidth,
  minWidth,
  position = 'right',
  order,
  isAtLeftEdge = false,
  isAtRightEdge = position === 'right',
  sticky = position === 'right',
}: WorkbenchPaneProps) {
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
  useAction('view.showDebug', () => update(s => showSideView(s, 'debug')))
  useAction('view.showProblems', () => update(s => showSideView(s, 'problems')))
  useAction('view.showExplorer', () => {
    update(s => showSideView(s, 'explorer'))
    requestExplorerFocus()
  })
  // Search in files: show the Search view, seeded with a one-line selection in the editor
  useAction('view.showSearch', () => {
    const selection = getActiveEditor()?.getSelection()?.text
    update(s => showSideView(s, 'search'))
    focusSearchView(selection && !selection.includes('\n') ? selection : undefined)
  })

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
    const goFromHere = navigateFromHere()
    void onCreateSession(activeWorkspaceId).then((session) => {
      addPendingContext(session.id, item)
      if (goFromHere(routes.view.allSessions(session.id))) setTimeout(() => dispatchFocusInputEvent({ sessionId: session.id }), 50)
    }, error => showChatNotStarted(t, error))
  }, { enabled: hasSelection }, [activeWorkspaceId, onCreateSession, t])

  useAction('editor.splitRight', () => {
    const tab = getActiveTab(state)
    if (tab) update(s => splitTabRight(s, s.activeGroupId, tab.id))
  }, { enabled: () => state.open && !!getActiveTab(state) }, [state])

  // Drag the edge facing the chat panels to resize.
  const startResize = React.useCallback((e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    // Start from the rendered width (the saved one may be clamped to the window)
    const startWidth = getWorkbenchPaneWidth(state.width, maxWidth, minWidth)
    const onMove = (ev: PointerEvent) => update(s => setWorkbenchWidth(s, getWorkbenchDragWidth(position, startWidth, startX, ev.clientX, maxWidth)))
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [state.width, maxWidth, minWidth, update, position])

  if (!state.open) return null
  const width = getWorkbenchPaneWidth(state.width, maxWidth, minWidth)
  return (
    <aside
      aria-label={t('workbench.title')}
      data-panel-role="editor"
      data-editor-position={position}
      // Edge columns: the header insets past the title-bar controls on that side (left: index.css;
      // right: PanelHeaderRow's corner reserve, from PanelRightEdgeProvider below)
      data-panel-edge-left={isAtLeftEdge ? '' : undefined}
      data-panel-edge-right={isAtRightEdge ? '' : undefined}
      className={`${sticky ? 'sticky z-[3]' : 'relative'} h-full shrink-0 bg-paper shadow-elev-0 overflow-hidden`}
      style={{
        width,
        order,
        // Pinned to its window edge. The scroller runs PANEL_SCROLL_END_PADDING past the right one, but as padding,
        // and a sticky box is pinned inside its scroller's padding: 0 is the window's edge on both sides.
        ...(sticky ? { [position]: 0 } : {}),
      }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('workbench.resize')}
        className={
          position === 'right'
            ? 'absolute left-0 top-0 bottom-0 w-1.5 -ml-0.5 z-10 cursor-col-resize hover:bg-accent/30'
            : 'absolute right-0 top-0 bottom-0 w-1.5 -mr-0.5 z-10 cursor-col-resize hover:bg-accent/30'
        }
        onPointerDown={startResize}
      />
      <React.Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner /></div>}>
        <PanelRightEdgeProvider value={isAtRightEdge}>
          <Workbench />
        </PanelRightEdgeProvider>
      </React.Suspense>
    </aside>
  )
}
