import { useEffect } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useModalRegistry } from '@/context/ModalContext'
import { useDismissibleLayerRegistry } from '@/context/DismissibleLayerContext'
import { panelStackAtom, closePanelAtom, focusedPanelIdAtom } from '@/atoms/panel-stack'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { getPathBasename } from '@/lib/platform'
import { unsavedEditorPaths } from '@/lib/workbench-bridge'
import i18n from 'i18next'
import { useHostCapabilities } from '@/host'
import { isLeavingOnPurpose } from '../../shared/page-leave'
import type { WindowCloseRequest } from '../../shared/types'

/** Closes the window; asks first while the code editor holds unsaved changes, which go with it. */
async function closeWindow(): Promise<void> {
  const unsaved = unsavedEditorPaths()
  if (unsaved.length === 0) {
    window.electronAPI.confirmCloseWindow()
    return
  }
  // The question takes longer than the main process waits for an answer
  window.electronAPI.cancelCloseWindow()
  const discard = await confirmDialog({
    title: i18n.t('workbench.confirmDiscard', { name: unsaved.map(getPathBasename).join(', ') }),
    confirmLabel: i18n.t('workbench.discard'),
    destructive: true,
  })
  if (discard) window.electronAPI.confirmCloseWindow()
}

/**
 * Hook to handle window close requests with source-aware behavior.
 *
 * - `window-button` closes the window directly, unless the code editor holds unsaved changes: it asks.
 * - `keyboard-shortcut` (Cmd/Ctrl+W) uses layered dismissal:
 *   1. Close top modal
 *   2. Else close focused panel
 *   3. Else close window
 * - `unknown` follows layered dismissal as a safe fallback.
 *
 * The main process starts a fallback timeout on each close request.
 * cancelCloseWindow() clears it (window stays open).
 * confirmCloseWindow() clears it and destroys the window.
 *
 * This hook should be called once at the app root level.
 */
export function useWindowCloseHandler() {
  // The web app's page has no such request: the browser asks before it takes unsaved changes with it
  const inWebApp = useHostCapabilities().kind === 'web'
  useEffect(() => {
    if (!inWebApp) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (unsavedEditorPaths().length > 0 && !isLeavingOnPurpose()) event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [inWebApp])

  const { hasOpenLayers, closeTop } = useDismissibleLayerRegistry()
  const { hasOpenModals, closeTopModal } = useModalRegistry()
  const panelStack = useAtomValue(panelStackAtom)
  const focusedPanelId = useAtomValue(focusedPanelIdAtom)
  const closePanel = useSetAtom(closePanelAtom)

  useEffect(() => {
    const cleanup = window.electronAPI.onCloseRequested((request: WindowCloseRequest) => {
      if (request.source === 'window-button') {
        void closeWindow()
        return
      }

      if (hasOpenLayers()) {
        closeTop()
        window.electronAPI.cancelCloseWindow()
        return
      }

      // Backward-compatible fallback for legacy modals not yet migrated.
      if (hasOpenModals()) {
        closeTopModal()
        window.electronAPI.cancelCloseWindow()
        return
      }

      // Close the focused panel (or last if no focus tracked)
      const target = focusedPanelId
        ? panelStack.find(p => p.id === focusedPanelId)
        : panelStack[panelStack.length - 1]
      if (target) {
        closePanel(target.id)
        window.electronAPI.cancelCloseWindow()
      } else {
        // No panels, no modals — close the window
        void closeWindow()
      }
    })

    return cleanup
  }, [hasOpenLayers, closeTop, hasOpenModals, closeTopModal, panelStack, focusedPanelId, closePanel])
}
