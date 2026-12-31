/**
 * The choices in the row under a threads message box: the chat's own components, so they look and
 * work as the chat's. The folder chip is the chat's (FreeFormInputContextBadge); the model chip is
 * the chat's model picker (ComposerModelMenu with useModelPickerState: models, effort, context),
 * saving only to the coordinator's profile or a thread's (before it starts).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Icon_Folder } from '@nexgile/ui'
import { useAtom } from 'jotai'
import { FreeFormInputContextBadge } from '@/components/app-shell/input/FreeFormInputContextBadge'
import { ComposerModelMenu } from '@/components/app-shell/input/ComposerModelMenu'
import { ContextUsageChip } from '@/components/app-shell/input/ContextUsageChip'
import { useModelPickerState } from '@/components/app-shell/input/useModelPickerState'
import { getContextDisplay, getContextDisplayLabels } from '@/components/app-shell/input/context-display'
import { useAppShellContext } from '@/context/AppShellContext'
import { useAllowedModels } from '@/hooks/useManagedSettings'
import { projectChatPickerRequestAtom } from '@/atoms/project-page'
import { resolveEffectiveConnectionSlug } from '@config/llm-connections'
import { recommendedThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { LoadedProject } from '@nexgile/shared/projects'
import type { ProjectModelChoice } from '@nexgile/shared/threads/project-settings'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { useProjectThreadSettings } from '../ProjectThreadSettings'
import { usageOfSession, type ReadUsage } from './coordinator-usage'

/**
 * The project's folder in the row under the box: the chat's folder chip itself (its icon, the
 * folder's name and a chevron), the whole path as its tooltip; a click opens Project settings >
 * Environment, where the folder is.
 */
export function ProjectFolderChip({ folder, onOpen }: { folder: string; onOpen: () => void }) {
  const name = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder
  return (
    <FreeFormInputContextBadge
      className="min-w-0 overflow-hidden"
      icon={<Icon_Folder className="h-4 w-4" />}
      label={name}
      isExpanded
      hasSelection
      showChevron
      onClick={onOpen}
      tooltip={folder}
      data-testid="project-chat-folder"
    />
  )
}

/**
 * The chat's model picker for a project's profile (the coordinator's, a thread's), working as a
 * chat's does (and as Claude Code's): it shows what that one runs on (its own profile, else the one
 * it inherits, else the configured default). A pick stays scoped to this project;
 * the preference for new regular chats belongs to the regular chat picker.
 */
function ProjectModelMenu({ choice, inheritedConnection, onSave, contextDisplay, open, onOpenChange, testId }: {
  choice: ProjectModelChoice
  /** What an unset profile runs on (the threads' profile, the project's New sessions one) */
  inheritedConnection?: string
  onSave: (next: ProjectModelChoice) => void
  /** Its context footer (the coordinator's chat); absent: none */
  contextDisplay?: ReturnType<typeof getContextDisplay>
  open?: boolean
  onOpenChange?: (open: boolean) => void
  testId?: string
}) {
  const { t } = useTranslation()
  const { llmConnections, workspaceDefaultLlmConnection } = useAppShellContext()
  // A regular chat's last pick must never become a project's live selection.
  const currentConnection = choice.connection ?? inheritedConnection
  const connectionUnavailable = !!currentConnection && !llmConnections.some(c => c.slug === currentConnection)
  const allowedModels = useAllowedModels()
  // Its own model, else the one its connection runs by default.
  const effectiveSlug = resolveEffectiveConnectionSlug(currentConnection, workspaceDefaultLlmConnection, llmConnections)
  const currentModel = (choice.connection ? choice.model : undefined)
    ?? allowedModels.unchosen(llmConnections.find(c => c.slug === effectiveSlug))
  const thinkingLevel = choice.effort ?? recommendedThinkingLevel(currentModel)
  // Nothing sent on it yet (it starts its chat with these): the picker may change the connection
  const state = useModelPickerState({ currentModel, currentConnection, connectionUnavailable, isEmptySession: true })
  const display = contextDisplay ?? getContextDisplay(undefined)
  return (
    <ComposerModelMenu
      state={state}
      open={open}
      onOpenChange={onOpenChange}
      connectionUnavailable={connectionUnavailable}
      currentModel={currentModel}
      isEmptySession
      onModelChange={(model, connection) => {
        onSave({ ...choice, connection: connection ?? state.effectiveConnection, model, effort: thinkingLevel })
      }}
      thinkingLevel={thinkingLevel}
      onThinkingLevelChange={(effort) => onSave({ ...choice, effort })}
      contextDisplay={display}
      contextLabels={getContextDisplayLabels(display, t)}
      testId={testId}
    />
  )
}

type TokenUsage = NonNullable<Awaited<ReturnType<typeof window.electronAPI.getSessionMessages>>>['tokenUsage']

/** The coordinator chat's context usage, read when it opens and again after each reply. */
function useCoordinatorUsage(sessionId: string | undefined, working: boolean): TokenUsage {
  const [read, setRead] = React.useState<ReadUsage<TokenUsage> | null>(null)
  React.useEffect(() => {
    if (!sessionId || working) return
    let cancelled = false
    window.electronAPI.getSessionMessages(sessionId)
      .then(session => { if (!cancelled) setRead({ sessionId, usage: session?.tokenUsage }) })
      .catch(() => { /* a coordinator not started yet, or gone: no meter */ })
    return () => { cancelled = true }
  }, [sessionId, working])
  return usageOfSession(read, sessionId)
}

/**
 * The coordinator's model chip and context meter, as the chat's row ends: the chat's model picker
 * (Project settings > General has the profile and effort too), then the chat's context ring (a
 * click shows the numbers, as `/context`). Nothing compacts the coordinator from here, so a full
 * context shows a warning that is not a button.
 */
export function CoordinatorModelPicker({ workspaceId, project, sessionId, working, onOpenContext }: {
  workspaceId: string
  project: LoadedProject
  /** Its chat, for the context meter */
  sessionId?: string
  working: boolean
  onOpenContext?: () => void
}) {
  const { t } = useTranslation()
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  // `/model` and `/effort` in the project chat open the picker
  const [request, setRequest] = useAtom(projectChatPickerRequestAtom)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!request || request.projectSlug !== project.config.slug) return
    setOpen(true)
    setRequest(null)
  }, [request, project.config.slug, setRequest])
  const usage = useCoordinatorUsage(sessionId, working)
  const display = {
    ...getContextDisplay(usage ? { inputTokens: usage.inputTokens, contextWindow: usage.contextWindow, contextUsage: usage.contextUsage } : undefined),
    canCompact: false,
  }
  // Unset, it runs on the threads' profile ("Same as threads"), else the configured default.
  const inherited = settings.threads.connection
  return (
    <>
      <ProjectModelMenu
        choice={settings.coordinator}
        inheritedConnection={inherited}
        onSave={(coordinator) => { void save({ coordinator }) }}
        contextDisplay={display}
        open={open}
        onOpenChange={setOpen}
        testId="project-chat-coordinator-model"
      />
      {usage && onOpenContext && (
        <ContextUsageChip
          display={display}
          labels={getContextDisplayLabels(display, t)}
          isProcessing={working}
          onCompact={() => {}}
          onOpenDetails={onOpenContext}
        />
      )}
    </>
  )
}

/** A thread's own profile, model and effort, in the box it has until it starts. */
export function ThreadModelPicker({ workspaceId, projectSlug, thread, inheritedConnection }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  /** What it runs on while it has no profile of its own (the project's threads profile) */
  inheritedConnection?: string
}) {
  const { t } = useTranslation()
  const save = async (next: ProjectModelChoice) => {
    try {
      await window.electronAPI.threads.setThreadProfile(workspaceId, projectSlug, thread.id, next)
    } catch (err) {
      toast.error(t('threads.pane.model.failed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <ProjectModelMenu
      choice={thread.profile ?? {}}
      inheritedConnection={inheritedConnection}
      onSave={(next) => { void save(next) }}
      testId="thread-profile-model"
    />
  )
}
