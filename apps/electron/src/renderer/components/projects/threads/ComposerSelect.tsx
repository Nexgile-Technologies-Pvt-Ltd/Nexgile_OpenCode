/**
 * A compact choice in a message box's lower row, as the chat's model picker shows one: the
 * current choice and a chevron, the choices in a menu. The project chat's box has the
 * coordinator's profile and effort; a thread's box (before it starts), the thread's own.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { useAppShellContext } from '@/context/AppShellContext'
import { stripPiPrefixForDisplay } from '@/components/app-shell/input/model-picker-helpers'
import { getModelDisplayName } from '@config/models'
import { resolveEffectiveConnectionSlug } from '@config/llm-connections'
import { thinkingLevelsForModel } from '@nexgile/shared/agent/thinking-levels'
import type { LoadedProject } from '@nexgile/shared/projects'
import type { ProjectModelChoice } from '@nexgile/shared/threads/project-settings'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { useAtom } from 'jotai'
import { projectChatPickerRequestAtom } from '@/atoms/project-page'
import { useProjectThreadSettings } from '../ProjectThreadSettings'

export interface ComposerSelectOption {
  value: string
  label: string
}

export function ComposerSelect({ value, options, onValueChange, triggerLabel, disabled, label, testId, open, onOpenChange }: {
  value: string
  options: ComposerSelectOption[]
  onValueChange: (value: string) => void
  /** What the button says, when not the chosen option's label (the profile a default stands for). */
  triggerLabel?: string
  disabled?: boolean
  /** Its accessible name and tooltip. */
  label: string
  testId?: string
  /** Opened from outside (the project chat's `/model` and `/effort`); absent: it opens on its own. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const current = options.find(option => option.value === value) ?? options[0]
  return (
    <DropdownMenu {...(open !== undefined ? { open, onOpenChange } : {})}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          title={label}
          className="inline-flex h-7 min-w-0 max-w-44 items-center gap-1 rounded-md px-2 text-label-sm text-secondary hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled data-[state=open]:bg-fill-hover data-[state=open]:text-foreground"
          data-testid={testId}
        >
          <span className="min-w-0 truncate">{triggerLabel ?? current?.label}</span>
          <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" minWidth="min-w-52">
        {options.map(option => (
          <StyledDropdownMenuItem key={option.value} onClick={() => onValueChange(option.value)} data-value={option.value}>
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.value === value && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
          </StyledDropdownMenuItem>
        ))}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The project's folder in the box's lower row, as the chat's folder chip: its name, the whole path
 * as its tooltip; a click opens Project settings > Environment, where its folders change.
 */
export function ProjectFolderChip({ folder, onOpen }: { folder: string; onOpen: () => void }) {
  const name = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder
  return (
    <button
      type="button"
      onClick={onOpen}
      title={folder}
      aria-label={folder}
      className="inline-flex h-7 min-w-0 max-w-44 items-center gap-1.5 rounded-md px-2 text-label-sm text-secondary hover:bg-fill-hover hover:text-foreground"
      data-testid="project-chat-folder"
    >
      <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{name}</span>
    </button>
  )
}

/** The profile and effort choices, and the model the chosen (or inherited) profile runs, as the chat's picker names it. */
function useModelChoices(value: ProjectModelChoice, defaultLabel: string, inherited?: string) {
  const { t } = useTranslation()
  const { llmConnections, workspaceDefaultLlmConnection } = useAppShellContext()
  const unknown = value.connection && !llmConnections.some(c => c.slug === value.connection)
  const profiles: ComposerSelectOption[] = [
    { value: '', label: defaultLabel },
    ...llmConnections.map(c => ({ value: c.slug, label: c.name })),
    ...(unknown ? [{ value: value.connection!, label: t('projectSettings.models.unknownProfile') }] : []),
  ]
  const efforts: ComposerSelectOption[] = [
    { value: '', label: t('projectWorkspace.defaultEffort') },
    // Minimal only where a model is known to take it (PRV-04)
    ...thinkingLevelsForModel(undefined).map(level => ({ value: level.id, label: t(level.nameKey) })),
  ]
  // The button names the model it runs (an unset profile: the one it stands for), as the chat's does.
  // The same fallbacks as a chat: the workspace's default, else the app's default connection.
  const slug = resolveEffectiveConnectionSlug(value.connection ?? inherited, workspaceDefaultLlmConnection, llmConnections)
  const connection = llmConnections.find(c => c.slug === slug)
  const profileLabel = connection
    ? (connection.defaultModel ? stripPiPrefixForDisplay(getModelDisplayName(connection.defaultModel)) : connection.name)
    : undefined
  return { profiles, efforts, profileLabel }
}

/** The coordinator's profile and effort (Project settings > General has them too). */
export function CoordinatorModelPicker({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  // `/model` and `/effort` in the project chat open these choices
  const [request, setRequest] = useAtom(projectChatPickerRequestAtom)
  const [opened, setOpened] = React.useState<'profile' | 'effort' | null>(null)
  React.useEffect(() => {
    if (!request || request.projectSlug !== project.config.slug) return
    setOpened(request.picker)
    setRequest(null)
  }, [request, project.config.slug, setRequest])
  const value = settings.coordinator
  // Unset, it runs on the threads' profile, else the project's New sessions one (PRJ-09), else the workspace's.
  const inherited = settings.threads.connection ?? project.config.sessionDefaults?.llmConnection
  const { profiles, efforts, profileLabel } = useModelChoices(value, t('projectSettings.models.coordinator.noProfile'), inherited)
  const choose = (patch: Partial<ProjectModelChoice>) => {
    const next = { ...value, ...patch }
    void save({
      coordinator: {
        ...(next.connection ? { connection: next.connection } : {}),
        ...(next.effort ? { effort: next.effort } : {}),
      },
    })
  }
  return (
    <>
      <ComposerSelect
        label={t('projectSettings.models.coordinator.profile')}
        value={value.connection ?? ''}
        options={profiles}
        triggerLabel={profileLabel}
        onValueChange={(connection) => choose({ connection: connection || undefined })}
        testId="project-chat-coordinator-profile"
        open={opened === 'profile'}
        onOpenChange={(next) => setOpened(next ? 'profile' : null)}
      />
      <ComposerSelect
        label={t('projectSettings.models.coordinator.effort')}
        value={value.effort ?? ''}
        options={efforts}
        onValueChange={(effort) => choose({ effort: (effort || undefined) as ProjectModelChoice['effort'] })}
        testId="project-chat-coordinator-effort"
        open={opened === 'effort'}
        onOpenChange={(next) => setOpened(next ? 'effort' : null)}
      />
    </>
  )
}

/** A thread's own profile (until it starts) and effort. */
export function ThreadModelPicker({ workspaceId, projectSlug, thread }: { workspaceId: string; projectSlug: string; thread: ThreadRecord }) {
  const { t } = useTranslation()
  const value: ProjectModelChoice = thread.profile ?? {}
  const { profiles, efforts } = useModelChoices(value, t('threads.pane.model.noProfile'))
  const choose = async (patch: Partial<ProjectModelChoice>) => {
    const next = { ...value, ...patch }
    try {
      await window.electronAPI.threads.setThreadProfile(workspaceId, projectSlug, thread.id, {
        ...(next.connection ? { connection: next.connection } : {}),
        ...(next.effort ? { effort: next.effort } : {}),
      })
    } catch (err) {
      toast.error(t('threads.pane.model.failed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <>
      <ComposerSelect
        label={t('threads.pane.model.profile')}
        value={value.connection ?? ''}
        options={profiles}
        disabled={!!thread.sessionId}
        onValueChange={(connection) => void choose({ connection: connection || undefined })}
        testId="thread-profile-connection"
      />
      <ComposerSelect
        label={t('threads.pane.model.effort')}
        value={value.effort ?? ''}
        options={efforts}
        disabled={!!thread.resolvedAt}
        onValueChange={(effort) => void choose({ effort: (effort || undefined) as ProjectModelChoice['effort'] })}
        testId="thread-profile-effort"
      />
    </>
  )
}
