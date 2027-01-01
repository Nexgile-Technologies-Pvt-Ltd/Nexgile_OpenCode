/** The look back at a chat, kept current while its panel is open, and what a person answers to its proposals (WIS-6). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { LookBackTarget, LookBackView, OpenProposal } from '@nexgile/shared/look-back/types'
import { useRoleAllows } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { proposalWords } from './look-back-words'

export interface LookBackPage {
  /** Undefined: not read yet. Null: nobody looks back here, or a workspace of an earlier version. */
  view: LookBackView | null | undefined
  error: unknown
  refresh(): Promise<void>
  /** Asks the model once more, after it gave no answer. */
  tryAgain(): Promise<void>
}

export const isOlderWorkspace = (error: unknown): boolean => ['CHANNEL_NOT_FOUND', 'CHANNEL_NOT_ALLOWED', 'HANDLER_NOT_FOUND', 'FEATURE_DISABLED'].includes(String((error as { code?: unknown } | null)?.code))

/** `isWorking`: the chat works now; when it ends, it is looked back at. */
export function useLookBack(workspaceId: string, sessionId: string, isWorking: boolean): LookBackPage {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage
  const mayMake = useRoleAllows(RPC_CHANNELS.lookBack.MAKE)
  const [state, setState] = useState<Pick<LookBackPage, 'view' | 'error'>>({ view: undefined, error: null })
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const show = (view: LookBackView | null) => { if (isCurrent()) setState({ view, error: null }) }
    const seen = await window.electronAPI.getLookBack(id, sessionId)
    show(seen)
    // Whoever may only read sees the numbers, and the words that somebody else had made
    if (seen && mayMake && !seen.isWorking && seen.words.state === 'open') show(await window.electronAPI.makeLookBack(id, sessionId, { language }))
  }, [sessionId, mayMake, language])
  const onNothing = useCallback((error: unknown) => setState(before => (isOlderWorkspace(error) ? { view: null, error: null } : { view: before.view, error })), [])
  const refresh = useKeptRead(workspaceId, read, onNothing)
  useEffect(() => window.electronAPI.onLookBackChanged((id, changed) => {
    if (id === workspaceId && (changed === sessionId || changed === null)) void refresh()
  }), [workspaceId, sessionId, refresh])
  const worked = useRef(isWorking)
  useEffect(() => {
    if (worked.current !== isWorking) void refresh()
    worked.current = isWorking
  }, [isWorking, refresh])
  const tryAgain = useCallback(async () => {
    try {
      const view = await window.electronAPI.makeLookBack(workspaceId, sessionId, { language, isAgain: true })
      setState({ view, error: null })
    } catch (error) {
      onNothing(error)
    }
  }, [workspaceId, sessionId, language, onNothing])
  return { ...state, refresh, tryAgain }
}

export interface LookBackAnswers {
  /** The proposal or the decision that is written now. */
  busy: string | null
  answer(sessionId: string, proposal: OpenProposal, answer: 'take' | 'no'): Promise<boolean>
  undo(target: LookBackTarget, decisionId: string): Promise<boolean>
}

/** One press, one change: a second one while the first is under way does nothing. */
export function useAnswers(workspaceId: string, refresh: () => Promise<void>): LookBackAnswers {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const isRunning = useRef(false)
  const run = useCallback(async (what: string, call: () => Promise<void>): Promise<boolean> => {
    if (isRunning.current) return false
    isRunning.current = true
    setBusy(what)
    try {
      await call()
      return true
    } catch (problem) {
      toast.error(t('lookBack.notDone'), { description: ipcErrorMessage(problem) })
      return false
    } finally {
      // Somebody else may have decided it meanwhile
      await refresh()
      isRunning.current = false
      setBusy(null)
    }
  }, [refresh, t])
  const undo = useCallback((target: LookBackTarget, decisionId: string) => run(decisionId, async () => {
    await window.electronAPI.undoLookBack(workspaceId, target, decisionId)
    toast.success(t('lookBack.undone'))
  }), [run, workspaceId, t])
  const answer = useCallback((sessionId: string, proposal: OpenProposal, given: 'take' | 'no') => run(proposal.id, async () => {
    const words = proposalWords(proposal, t)
    const { taken } = await window.electronAPI.answerLookBack(workspaceId, sessionId, proposal.target, proposal.id, given, words === proposal.text ? undefined : words)
    const last = taken[0]
    if (given === 'no') toast.success(t('lookBack.declined'))
    else toast.success(t('lookBack.takenOver'), last ? { action: { label: t('lookBack.undo'), onClick: () => void undo(last.target, last.id) } } : undefined)
  }), [run, undo, workspaceId, t])
  return { busy, answer, undo }
}
