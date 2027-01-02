/**
 * useAutomations
 *
 * Encapsulates all automations state management:
 * - Loading automations from automations.json
 * - Subscribing to live updates
 * - Test, toggle, duplicate, delete handlers
 * - Delete confirmation state
 * - Syncing automations to Jotai atom for cross-component access
 */

import { useState, useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import { automationLoadIssuesAtom, automationsAtom, automationsReadAtom } from '@/atoms/automations'
import { useKeptRead } from './useKeptRead'
import { parseAutomationsConfig, getUnattachedLoadIssues, type AutomationListItem, type TestResult, type ExecutionEntry } from '@/components/automations/types'
import { historyRowText } from '@/components/automations/utils'

async function loadAutomationsFromServer(workspaceId: string): Promise<{ items: AutomationListItem[]; fileIssues: string[] }> {
  const json = await window.electronAPI.getAutomations(workspaceId)
  if (!json) return { items: [], fileIssues: [] } // No automations configured yet
  const items = parseAutomationsConfig(json)
  return { items, fileIssues: getUnattachedLoadIssues(json, items) }
}

export interface UseAutomationsResult {
  automations: AutomationListItem[]
  automationTestResults: Record<string, TestResult>
  automationPendingDelete: string | null
  pendingDeleteAutomation: AutomationListItem | undefined
  setAutomationPendingDelete: (id: string | null) => void
  // Undefined where this person's role in a shared workspace does not allow it: the control is then not shown
  handleTestAutomation?: (automationId: string) => void
  handleToggleAutomation?: (automationId: string) => void
  handleDuplicateAutomation?: (automationId: string) => void
  handleDeleteAutomation?: (automationId: string) => void
  confirmDeleteAutomation: () => void
  getAutomationHistory: (automationId: string) => Promise<ExecutionEntry[]>
  handleReplayAutomation?: (automationId: string, event: string, timestamp: number) => Promise<void>
}

export function useAutomations(
  activeWorkspaceId: string | null | undefined,
): UseAutomationsResult {
  const { t } = useTranslation()
  const [automations, setAutomations] = useState<AutomationListItem[]>([])
  const [automationTestResults, setAutomationTestResults] = useState<Record<string, TestResult>>({})
  const [automationPendingDelete, setAutomationPendingDelete] = useState<string | null>(null)

  // Sync automations to Jotai atom for cross-component access (MainContentPanel)
  const setAutomationsAtom = useSetAtom(automationsAtom)
  const [whose, setWhose] = useState<{ workspaceId: string; isTold: boolean } | null>(null)
  const setAutomationsRead = useSetAtom(automationsReadAtom)
  useEffect(() => {
    setAutomationsAtom(automations)
    setAutomationsRead(whose)
  }, [automations, whose, setAutomationsAtom, setAutomationsRead])

  // Load automations from server and hydrate lastExecutedAt from history in one step.
  // This avoids the race where a config reload wipes timestamps before the
  // history effect can re-merge them.
  const setLoadIssues = useSetAtom(automationLoadIssuesAtom)
  const read = useCallback(async (workspaceId: string, isCurrent: () => boolean) => {
    const { items, fileIssues } = await loadAutomationsFromServer(workspaceId)
    try {
      const map = await window.electronAPI.getAutomationLastExecuted(workspaceId)
      for (const item of items) {
        item.lastExecutedAt = map[item.id] ?? item.lastExecutedAt
      }
    } catch { /* history unavailable — timestamps stay undefined */ }
    if (!isCurrent()) return
    setAutomations(items)
    setLoadIssues(fileIssues)
    setWhose({ workspaceId, isTold: true })
  }, [setLoadIssues])
  const showNone = useCallback(() => {
    setAutomations([])
    setLoadIssues([])
    setWhose(activeWorkspaceId ? { workspaceId: activeWorkspaceId, isTold: false } : null)
  }, [activeWorkspaceId, setLoadIssues])
  const loadAndHydrate = useKeptRead(activeWorkspaceId, read, showNone)

  // Subscribe to live automations updates (when automations.json changes on disk)
  useEffect(() => {
    if (!activeWorkspaceId) return
    const cleanup = window.electronAPI.onAutomationsChanged(() => { loadAndHydrate() })
    return () => { cleanup() }
  }, [activeWorkspaceId, loadAndHydrate])

  // Shared lookup — avoids repeating automations.find() in every callback
  const findAutomation = useCallback((id: string) => automations.find(h => h.id === id), [automations])

  // Test automation — aggregate all action results
  const handleTestAutomation = useCallback((automationId: string) => {
    const automation = findAutomation(automationId)
    if (!automation || !activeWorkspaceId) return

    setAutomationTestResults(prev => ({ ...prev, [automationId]: { state: 'running' } }))

    window.electronAPI.testAutomation({
      workspaceId: activeWorkspaceId,
      automationId: automation.id,
      automationName: automation.name,
      event: automation.event,
      actions: automation.actions,
      permissionMode: automation.permissionMode,
      labels: automation.labels,
      projectId: automation.projectId,
    }).then((result) => {
      const actions = result.actions
      if (!actions || actions.length === 0) {
        setAutomationTestResults(prev => ({ ...prev, [automationId]: { state: 'error', stderr: t('automations.when.noActionsToExecute') } }))
        return
      }
      const hasError = actions.some(a => !a.success)
      const state = hasError ? 'error' : 'success'
      const stderr = actions.map(a => ('stderr' in a ? a.stderr : 'error' in a ? a.error : undefined)).filter(Boolean).join('\n')
      const duration = actions.reduce((sum, a) => sum + (a.duration ?? 0), 0)
      setAutomationTestResults(prev => ({
        ...prev,
        [automationId]: {
          state,
          stderr: stderr || undefined,
          duration: duration || undefined,
        },
      }))
    }).catch((err: Error) => {
      setAutomationTestResults(prev => ({ ...prev, [automationId]: { state: 'error', stderr: err.message } }))
    })
  }, [findAutomation, activeWorkspaceId])

  const handleToggleAutomation = useCallback((automationId: string) => {
    const automation = findAutomation(automationId)
    if (!automation || !activeWorkspaceId) return
    window.electronAPI.setAutomationEnabled(
      activeWorkspaceId,
      automation.event,
      automation.matcherIndex,
      !automation.enabled,
    ).catch(() => {
      toast.error(t('toast.failedToToggleAutomation'))
    })
  }, [findAutomation, activeWorkspaceId])

  const handleDuplicateAutomation = useCallback((automationId: string) => {
    const automation = findAutomation(automationId)
    if (!automation || !activeWorkspaceId) return
    window.electronAPI.duplicateAutomation(activeWorkspaceId, automation.event, automation.matcherIndex)
      .catch(() => toast.error(t('toast.failedToDuplicateAutomation')))
  }, [findAutomation, activeWorkspaceId])

  // Delete: show confirmation dialog
  const handleDeleteAutomation = useCallback((automationId: string) => {
    setAutomationPendingDelete(automationId)
  }, [])

  const pendingDeleteAutomation = automationPendingDelete ? findAutomation(automationPendingDelete) : undefined

  const confirmDeleteAutomation = useCallback(() => {
    if (!pendingDeleteAutomation || !activeWorkspaceId) return
    window.electronAPI.deleteAutomation(activeWorkspaceId, pendingDeleteAutomation.event, pendingDeleteAutomation.matcherIndex)
      .catch(() => toast.error(t('toast.failedToDeleteAutomation')))
    setAutomationPendingDelete(null)
  }, [pendingDeleteAutomation, activeWorkspaceId])

  // Fetch execution history for a specific automation
  const getAutomationHistory = useCallback(async (automationId: string): Promise<ExecutionEntry[]> => {
    if (!activeWorkspaceId) return []
    try {
      const entries = await window.electronAPI.getAutomationHistory(activeWorkspaceId, automationId, 20)
      const automation = findAutomation(automationId)
      return entries.map(e => ({
        id: `${e.id}-${e.ts}`,
        automationId: e.id,
        event: automation?.event ?? 'LabelAdd',
        // A script run skipped because the previous one was still going is a skip, not a failure
        status: e.skipped || e.script?.skipped ? 'skipped' as const : e.ok ? 'success' as const : 'error' as const,
        duration: e.webhook?.durationMs ?? e.script?.durationMs ?? 0,
        timestamp: e.ts,
        sessionId: e.sessionId,
        actionSummary: historyRowText(e, t),
        error: e.webhook?.error ?? e.script?.error ?? e.error,
        webhookDetails: e.webhook ? {
          method: e.webhook.method,
          url: e.webhook.url,
          statusCode: e.webhook.statusCode,
          durationMs: e.webhook.durationMs,
          attempts: e.webhook.attempts,
          error: e.webhook.error,
          responseBody: e.webhook.responseBody,
        } : undefined,
      }))
    } catch {
      return []
    }
  }, [activeWorkspaceId, findAutomation])

  // Replay failed webhook actions for a specific automation
  const handleReplayAutomation = useCallback(async (automationId: string, event: string, timestamp: number) => {
    if (!activeWorkspaceId) return
    await window.electronAPI.replayAutomation(activeWorkspaceId, automationId, event, timestamp)
      .then(({ results }) => {
        // Sent is not received: the receiver, or the network access of the workspace, can refuse it again
        const refused = results.find(result => !result.success)
        if (refused) toast.error(t('toast.replayFailed', { error: refused.error ?? `HTTP ${refused.statusCode}` }))
        else toast.success(t('toast.webhookReplayCompleted'))
      })
      .catch((err: Error) => {
        toast.error(t("toast.replayFailed", { error: err.message }))
      })
  }, [activeWorkspaceId])

  const mayTest = useRoleAllows(RPC_CHANNELS.automations.TEST)
  const mayToggle = useRoleAllows(RPC_CHANNELS.automations.SET_ENABLED)
  const mayDuplicate = useRoleAllows(RPC_CHANNELS.automations.DUPLICATE)
  const mayDelete = useRoleAllows(RPC_CHANNELS.automations.DELETE)
  const mayReplay = useRoleAllows(RPC_CHANNELS.automations.REPLAY)

  return {
    automations,
    automationTestResults,
    automationPendingDelete,
    pendingDeleteAutomation,
    setAutomationPendingDelete,
    handleTestAutomation: mayTest ? handleTestAutomation : undefined,
    handleToggleAutomation: mayToggle ? handleToggleAutomation : undefined,
    handleDuplicateAutomation: mayDuplicate ? handleDuplicateAutomation : undefined,
    handleDeleteAutomation: mayDelete ? handleDeleteAutomation : undefined,
    confirmDeleteAutomation,
    getAutomationHistory,
    handleReplayAutomation: mayReplay ? handleReplayAutomation : undefined,
  }
}
