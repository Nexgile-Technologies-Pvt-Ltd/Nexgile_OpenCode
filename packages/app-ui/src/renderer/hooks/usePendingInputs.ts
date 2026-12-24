import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from 'jotai'
import type { SessionEvent } from '@nexgile/shared/protocol'
import { pendingElicitationsAtom } from '../atoms/mcp-elicitation'
import { pendingUserQuestionsAtom } from '../atoms/user-questions'
import { applyPendingInputEvent, emptyPendingInputs, inputsFromSessions } from '../lib/pending-inputs'

const PENDING_INPUT_EVENTS = new Set<SessionEvent['type']>([
  'permission_request', 'permission_answered', 'user_question_request', 'user_question_closed',
  'elicitation_request', 'elicitation_closed', 'complete', 'interrupted', 'session_deleted',
])

/** Subscribe before fetching: replay intervening events so a late snapshot cannot revive an answered ask. */
export function usePendingInputs(enabled: boolean, workspaceId: string | null) {
  const store = useStore()
  const [pendingPermissions, setPendingPermissions] = useState(emptyPendingInputs().permissions)
  const journal = useRef<SessionEvent[] | null>(null)
  const apply = useCallback((event: SessionEvent) => {
    if (!PENDING_INPUT_EVENTS.has(event.type)) return
    journal.current?.push(event)
    setPendingPermissions(permissions => applyPendingInputEvent({ ...emptyPendingInputs(), permissions }, event).permissions)
  }, [])

  useEffect(() => {
    if (!enabled || !workspaceId) return
    let disposed = false
    let refreshing = false
    const refresh = async () => {
      if (refreshing || disposed) return
      refreshing = true
      const events: SessionEvent[] = []
      journal.current = events
      try {
        const sessions = await window.electronAPI.getSessions()
        if (disposed) return
        // Older servers cannot supply live inputs; retain the event-driven state.
        if (!sessions.some(s => s.pendingPermissions !== undefined)) return
        const state = events.reduce(applyPendingInputEvent, inputsFromSessions(sessions.filter(s => s.workspaceId === workspaceId)))
        setPendingPermissions(state.permissions)
        store.set(pendingUserQuestionsAtom, state.questions)
        // An older workspace image does not give the forms: what the events brought stays
        if (sessions.some(s => s.pendingElicitations !== undefined)) store.set(pendingElicitationsAtom, state.elicitations)
      } catch (error) {
        console.warn('[App] Could not recover pending inputs:', error)
      } finally {
        if (journal.current === events) journal.current = null
        refreshing = false
      }
    }
    const off = window.electronAPI.onSessionEvent(apply)
    const offReconnect = window.electronAPI.onReconnected(() => { void refresh() })
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    void refresh()
    return () => {
      disposed = true
      off()
      offReconnect()
      window.removeEventListener('focus', onFocus)
      journal.current = null
    }
  }, [enabled, workspaceId, store, apply])

  const removePermission = useCallback((sessionId: string, requestId: string) => {
    apply({ type: 'permission_answered', sessionId, requestId })
  }, [apply])
  return { pendingPermissions, setPendingPermissions, removePermission }
}
