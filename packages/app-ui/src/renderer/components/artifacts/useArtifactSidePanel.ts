/**
 * A chat page's artifact side panel (ART-22, #255): its state, the opener the chat's cards use
 * (`ArtifactPanelContext`), Close, the Cmd/Ctrl+\ toggle, and opening a new artifact of the current
 * turn by itself (ART-35's "Open new artifacts in the side panel", default on) without taking the
 * keyboard from the composer.
 */

import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { useAction } from '@/actions'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import {
  artifactPanelBySessionAtom,
  openInPanel,
  openNewArtifactsInPanelAtom,
  type ArtifactPanelState,
} from '@/atoms/artifact-panel'
import type { ArtifactPanelOpener } from './artifact-open'

export interface ArtifactSidePanelHost {
  /** The panel's state while it is open, else null */
  open: ArtifactPanelState | null
  /** For the chat's cards; null where the chat has no panel (compact mode) */
  opener: ArtifactPanelOpener | null
  close: () => void
  setShown: (id: string, shown: { name: string; version: number } | null) => void
  panelRef: React.RefObject<HTMLElement>
}

function sameShown(a: ArtifactPanelState['shown'], b: ArtifactPanelState['shown']): boolean {
  return a?.name === b?.name && a?.version === b?.version
}

export function useArtifactSidePanel(sessionId: string, { available, focused }: { available: boolean; focused: boolean }): ArtifactSidePanelHost {
  const [panels, setPanels] = useAtom(artifactPanelBySessionAtom)
  const openNew = useAtomValue(openNewArtifactsInPanelAtom)
  const state = panels[sessionId]
  const panelRef = React.useRef<HTMLElement>(null)

  const update = React.useCallback((fn: (previous: ArtifactPanelState | undefined) => ArtifactPanelState | undefined) => {
    setPanels(previous => {
      const before = previous[sessionId]
      const after = fn(before)
      if (after === before) return previous
      const next = { ...previous }
      if (after) next[sessionId] = after
      else delete next[sessionId]
      return next
    })
  }, [setPanels, sessionId])

  const focusPanel = React.useCallback(() => {
    // After the panel has drawn: the panel itself, so Tab goes on to its buttons
    requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
  }, [])

  const opener = React.useMemo<ArtifactPanelOpener>(() => ({
    open(target, options) {
      update(previous => openInPanel(previous, target))
      if (options?.focus !== false) focusPanel()
    },
  }), [update, focusPanel])

  const close = React.useCallback(() => {
    update(previous => previous?.open ? { ...previous, open: false } : previous)
  }, [update])

  const setShown = React.useCallback((id: string, shown: { name: string; version: number } | null) => {
    update(previous => {
      if (!previous || previous.id !== id) return previous
      const next = shown ?? undefined
      if (sameShown(previous.shown, next)) return previous
      const { shown: _old, ...rest } = previous
      return next ? { ...rest, shown: next } : rest
    })
  }, [update])

  // Cmd/Ctrl+\ (after Split Editor Right, which wins while the editor has a tab): the chat with
  // the keyboard shows or hides the artifact it last showed
  const stateRef = React.useRef(state)
  stateRef.current = state
  useAction('view.toggleArtifactPanel', () => {
    const current = stateRef.current
    if (!current) return
    const hadFocus = !!panelRef.current?.contains(document.activeElement)
    update(previous => previous ? { ...previous, open: !previous.open } : previous)
    if (current.open && hadFocus) dispatchFocusInputEvent({ sessionId })
  }, { enabled: () => available && focused && !!stateRef.current }, [available, focused, sessionId, update])

  // A new artifact of this chat's turn opens beside it, leaving the keyboard where it is
  const openNewRef = React.useRef(openNew)
  openNewRef.current = openNew
  React.useEffect(() => {
    if (!available) return
    return window.electronAPI.onSessionEvent(event => {
      if (event.type !== 'tool_result' || event.sessionId !== sessionId) return
      if (event.artifact?.action !== 'created' || !openNewRef.current) return
      opener.open({ id: event.artifact.id }, { focus: false })
    })
  }, [available, sessionId, opener])

  return {
    open: available && state?.open ? state : null,
    opener: available ? opener : null,
    close,
    setShown,
    panelRef,
  }
}
