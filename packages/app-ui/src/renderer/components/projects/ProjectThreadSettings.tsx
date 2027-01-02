/**
 * Project settings for threads (THR-21, issue #162; Coding Agent: "Project settings").
 *
 * The reference's nine Project settings pages are sections of the OpenCode project page's
 * Settings tab: General, Instructions, Folders, Memory, Environment, Tools, Thread approvals,
 * Usage and Notifications. Environment (PRJ-07), Tools (PRJ-08) and Usage (PRJ-10) were there
 * already, Instructions and Memory are tabs of their own (PRJ-02, PRJ-03) that their sections
 * open. This file adds what only a project that runs threads has, shown while Threads is on:
 *
 * - General: Coordinator / Thread profile and effort, Verify threads before review, Second
 *   opinion before review, Offer insights, How threads land their work, Keep the computer awake,
 *   Threads at once, Start threads and Restart coordinator.
 * - Folders: the folder threads work in, Check disk use and New issues start threads.
 * - Thread approvals and Notifications.
 *
 * Each choice saves as it changes (`threads:updateProjectSettings`); a text field saves with its
 * Save button. A change reaches new threads and the coordinator's next turn.
 */

import * as React from 'react'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FolderOpen, GitBranch, Folder as FolderIcon, RotateCcw } from 'lucide-react'
import { Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SettingsMenuSelect, SettingsRadioGroup, SettingsRadioOption } from '@/components/settings'
import { usePreviewsOffered } from '@/host'
import { filesAreHere } from '@/lib/file-place'
import { readUntilAnswered } from '@/lib/read-until-answered'
import { useAppShellContext } from '@/context/AppShellContext'
import { useThreadsSettings } from '@/hooks/useThreadsSettings'
import { cn } from '@/lib/utils'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { slideThere } from '@nexgile/ui/reduced-motion'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { thinkingLevelsForModel } from '@nexgile/shared/agent/thinking-levels'
import { THREADS_SETTING_LIMITS } from '@nexgile/shared/threads/settings'
import type { StackUpdate } from '@nexgile/shared/threads/stacks'
import type { ProjectThreadsSettingsInfo } from '@nexgile/shared/threads/types'
import { ProjectSettingsBlock as Block } from './ProjectSettingsBlock'
import { ThreadsWorkOnSetting } from './threads/ThreadOwnMachine'
import {
  FINISHED_ALERTS,
  ISSUE_LABEL_MAX,
  LANDING_PROMPT_MAX,
  REMIND_AFTER_LIMITS,
  THREAD_APPROVAL_COMMAND_MAX,
  THREAD_APPROVAL_MAX_COMMANDS,
  THREAD_LANDINGS,
  THREAD_START_POLICIES,
  projectThreadSettings,
  threadCommandList,
  threadCommandsProblem,
  threadEditsApproved,
  threadsRunInAutoMode,
  type FinishedAlerts,
  type ProjectModelChoice,
  type ProjectNotifications,
  type ProjectThreadSettings,
  type ProjectThreadSettingsPatch,
  type ThreadApprovals,
  type ThreadLanding,
  type ThreadStartPolicy,
} from '@nexgile/shared/threads/project-settings'

/** The sections of the Settings tab, in the reference's page order, with their anchors. */
export const PROJECT_SETTINGS_SECTIONS = [
  { id: 'general', labelKey: 'projectSettings.general.tab', threadsOnly: false },
  { id: 'instructions', labelKey: 'projectInstructions.tab', threadsOnly: false },
  { id: 'folders', labelKey: 'projectSettings.folders.tab', threadsOnly: false },
  { id: 'memory', labelKey: 'projectMemory.tab', threadsOnly: false },
  { id: 'environment', labelKey: 'projectEnvironment.title', threadsOnly: false },
  { id: 'tools', labelKey: 'projectTools.title', threadsOnly: false },
  { id: 'approvals', labelKey: 'projectSettings.approvals.tab', threadsOnly: true },
  { id: 'usage', labelKey: 'projectUsage.title', threadsOnly: false },
  { id: 'notifications', labelKey: 'projectSettings.notifications.tab', threadsOnly: true },
] as const
export type ProjectSettingsSectionId = (typeof PROJECT_SETTINGS_SECTIONS)[number]['id']

/** The DOM id of a section's anchor. */
export const projectSettingsAnchor = (id: ProjectSettingsSectionId) => `project-settings-${id}`

/** The row of section links at the top of the Settings tab ("Settings pages"). */
export function ProjectSettingsNav({ threadsEnabled }: { threadsEnabled: boolean }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('projectSettings.pages')} data-testid="project-settings-nav">
      <ul className="flex flex-wrap gap-1">
        {PROJECT_SETTINGS_SECTIONS.filter(s => threadsEnabled || !s.threadsOnly).map(section => (
          <li key={section.id}>
            <button
              type="button"
              className="motion-press inline-flex h-control-sm items-center rounded-sm px-2 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
              onClick={() => document.getElementById(projectSettingsAnchor(section.id))?.scrollIntoView({ behavior: slideThere(), block: 'start' })}
            >
              {t(section.labelKey)}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** An anchor a section link scrolls to. */
export function ProjectSettingsAnchor({ id, children }: { id: ProjectSettingsSectionId; children: React.ReactNode }) {
  return (
    <div id={projectSettingsAnchor(id)} className="scroll-mt-4" data-settings-section={id}>
      {children}
    </div>
  )
}

/** The project's thread settings, saved as each changes. */
export function useProjectThreadSettings(workspaceId: string, project: LoadedProject) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<ProjectThreadSettings>(() => projectThreadSettings(project.config))
  // The page reloads the project on every change broadcast.
  useEffect(() => { setSettings(projectThreadSettings(project.config)) }, [project.config])

  const save = useCallback(async (patch: ProjectThreadSettingsPatch): Promise<boolean> => {
    try {
      setSettings(await window.electronAPI.threads.updateProjectSettings(workspaceId, project.config.slug, patch))
      return true
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      toast.error(t('projectSettings.saveFailed', { error: message }))
      return false
    }
  }, [workspaceId, project.config.slug, t])

  return { settings, save }
}

/** What Project settings shows beside the values (keep awake available, the folder's kind). */
function useSettingsInfo(workspaceId: string, project: LoadedProject): ProjectThreadsSettingsInfo | null {
  const [info, setInfo] = useState<ProjectThreadsSettingsInfo | null>(null)
  const reconnects = useReconnectCount()
  const folder = project.config.workingDirectory
  const issuesOn = projectThreadSettings(project.config).issueThreads.on
  useEffect(() => {
    let stop = () => {}
    let isAsking = false
    let hasChanged = false
    const load = () => {
      // the threads may change more often than an answer comes: what is on its way counts, and is asked once more after it
      if (isAsking) { hasChanged = true; return }
      isAsking = true
      hasChanged = false
      stop = readUntilAnswered(
        () => window.electronAPI.threads.getSettingsInfo(workspaceId, project.config.slug),
        (next) => {
          isAsking = false
          setInfo(next)
          if (hasChanged) load()
        },
        (err) => console.warn('[ProjectThreadSettings] getSettingsInfo failed:', err),
      )
    }
    load()
    // Whether the repository's issues can be read is known a moment after New issues start threads is turned on
    const off = issuesOn
      ? window.electronAPI.threads.onChanged(event => { if (event.workspaceId === workspaceId && event.projectId === project.config.id) load() })
      : undefined
    return () => { stop(); off?.() }
  }, [workspaceId, project.config.slug, project.config.id, folder, issuesOn, reconnects])
  return info
}

// ─── Building blocks ────────────────────────────────────────────────────────

function Group({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="border-t border-separator" role="group" aria-label={title} data-testid={testId}>
      <div className="px-3.5 pb-1 pt-3 text-label-sm font-semibold uppercase tracking-wide text-tertiary">{title}</div>
      <div className="divide-y divide-separator">{children}</div>
    </div>
  )
}

/** A switch with its label and hint; the whole row toggles it. */
function SwitchRow({ label, hint, checked, disabled, onChange, testId }: {
  label: string
  hint?: React.ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
  testId?: string
}) {
  return (
    <label className={cn('flex min-h-11 items-start gap-3 px-3.5 py-2.5', disabled ? 'cursor-not-allowed' : 'cursor-pointer')} data-testid={testId}>
      <div className="min-w-0 flex-1">
        <div className="text-label text-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-label-sm text-tertiary">{hint}</div>}
      </div>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  )
}

/** A text field with Save: saved only when it changed and has no problem. */
function TextSetting({ label, hint, saved, placeholder, multiline, rows, problem, counter, onSave, testId, inputMode }: {
  label: string
  hint?: React.ReactNode
  saved: string
  placeholder?: string
  multiline?: boolean
  rows?: number
  problem?: (text: string) => string | undefined
  counter?: (text: string) => string
  onSave: (text: string) => Promise<boolean>
  testId: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setText(saved) }, [saved])
  const error = problem?.(text)
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  const changed = text !== saved
  const commit = async () => {
    if (!changed || error || busy) return
    setBusy(true)
    try {
      await onSave(text)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1.5 px-3.5 py-3" data-testid={testId}>
      <label htmlFor={id} className="block text-label font-medium text-foreground">{label}</label>
      {multiline ? (
        <Textarea id={id} value={text} rows={rows ?? 3} placeholder={placeholder} onChange={(e) => setText(e.target.value)} aria-invalid={!!error} aria-describedby={describedBy} className="resize-y" />
      ) : (
        <Input
          id={id}
          value={text}
          placeholder={placeholder}
          inputMode={inputMode}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit() } }}
          aria-invalid={!!error}
          aria-describedby={describedBy}
        />
      )}
      {hint && <div id={`${id}-hint`} className="text-label-sm text-tertiary">{hint}</div>}
      {counter && <div className="text-label-sm text-tertiary">{counter(text)}</div>}
      {error && <div id={`${id}-error`} className="text-label-sm text-destructive" role="alert">{error}</div>}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!changed || !!error || busy} onClick={() => { void commit() }}>
          {busy ? t('common.saving') : t('projectSettings.field.save')}
        </Button>
        {changed && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setText(saved)}>{t('projectSettings.field.discard')}</Button>
            <span className="text-label-sm text-tertiary">{t('projectSettings.field.unsaved')}</span>
          </>
        )}
      </div>
    </div>
  )
}

// ─── General ────────────────────────────────────────────────────────────────

/** One of Coordinator / Thread profile and effort: an AI connection and a thinking level. */
function ModelSetting({ which, value, onSave }: {
  which: 'coordinator' | 'threads'
  value: ProjectModelChoice
  onSave: (next: ProjectModelChoice) => void
}) {
  const { t } = useTranslation()
  const { llmConnections } = useAppShellContext()
  const labelId = useId()
  const unknown = value.connection && !llmConnections.some(c => c.slug === value.connection)
  const profiles = [
    { value: '', label: t(`projectSettings.models.${which}.noProfile`) },
    ...llmConnections.map(c => ({ value: c.slug, label: c.name })),
    ...(unknown ? [{ value: value.connection!, label: t('projectSettings.models.unknownProfile') }] : []),
  ]
  const efforts = [
    { value: '', label: t('projectSettings.models.profileEffort') },
    // Minimal only where a model is known to take it (PRV-04)
    ...thinkingLevelsForModel(undefined).map(level => ({ value: level.id, label: t(level.nameKey) })),
  ]
  const choose = (patch: Partial<ProjectModelChoice>) => {
    const next = { ...value, ...patch }
    onSave({
      ...(next.connection ? { connection: next.connection } : {}),
      // The model picked in the project chat's model chip goes with its connection: kept while it stays
      ...(next.connection && next.model && next.connection === value.connection ? { model: next.model } : {}),
      ...(next.effort ? { effort: next.effort } : {}),
    })
  }
  return (
    <Block label={t(`projectSettings.models.${which}.label`)} hint={t(`projectSettings.models.${which}.hint`)} labelId={labelId} testId={`project-settings-${which}`}>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={labelId}>
        <SettingsMenuSelect
          aria-label={t(`projectSettings.models.${which}.profile`)}
          value={value.connection ?? ''}
          options={profiles}
          onValueChange={(connection) => choose({ connection: connection || undefined })}
        />
        <SettingsMenuSelect
          aria-label={t(`projectSettings.models.${which}.effort`)}
          value={value.effort ?? ''}
          options={efforts}
          onValueChange={(effort) => choose({ effort: (effort || undefined) as ProjectModelChoice['effort'] })}
        />
      </div>
    </Block>
  )
}

/** **Threads at once**: the project's own number, or Settings → Workstreams' when left empty. */
function ThreadsAtOnceSetting({ value, onSave }: { value: number | null; onSave: (next: number | null) => Promise<boolean> }) {
  const { t } = useTranslation()
  const { settings } = useThreadsSettings()
  const { min, max } = THREADS_SETTING_LIMITS.maxAtOnce
  return (
    <TextSetting
      label={t('projectSettings.atOnce.label')}
      hint={t('projectSettings.atOnce.hint', { count: settings.maxAtOnce })}
      saved={value === null ? '' : String(value)}
      placeholder={String(settings.maxAtOnce)}
      inputMode="numeric"
      problem={(text) => {
        const trimmed = text.trim()
        if (!trimmed) return undefined
        const n = Number(trimmed)
        return /^\d+$/.test(trimmed) && n >= min && n <= max ? undefined : t('projectSettings.atOnce.bad', { min, max })
      }}
      onSave={(text) => onSave(text.trim() ? Number(text.trim()) : null)}
      testId="project-settings-at-once"
    />
  )
}

/** THR-16: **Check pull requests every (minutes)**: empty uses Settings → Workstreams' interval. */
function PrPollSetting({ value, onSave }: { value: number | null; onSave: (next: number | null) => Promise<boolean> }) {
  const { t } = useTranslation()
  const { settings } = useThreadsSettings()
  const { min, max } = THREADS_SETTING_LIMITS.prPollMinutes
  return (
    <TextSetting
      label={t('projectSettings.prPoll.label')}
      hint={t('projectSettings.prPoll.hint', { count: settings.prPollMinutes })}
      saved={value === null ? '' : String(value)}
      placeholder={String(settings.prPollMinutes)}
      inputMode="numeric"
      problem={(text) => {
        const trimmed = text.trim()
        if (!trimmed) return undefined
        const n = Number(trimmed)
        return /^\d+$/.test(trimmed) && n >= min && n <= max ? undefined : t('projectSettings.prPoll.bad', { min, max })
      }}
      onSave={(text) => onSave(text.trim() ? Number(text.trim()) : null)}
      testId="project-settings-pr-poll"
    />
  )
}

/** **Start threads** and **Restart coordinator**. */
function CoordinatorSettings({ workspaceId, projectSlug, startPolicy, onSave }: {
  workspaceId: string
  projectSlug: string
  startPolicy: ThreadStartPolicy
  onSave: (policy: ThreadStartPolicy) => void
}) {
  const { t } = useTranslation()
  const [restarted, setRestarted] = useState(false)
  const restart = async () => {
    if (restarted) return
    try {
      await window.electronAPI.threads.restartCoordinator(workspaceId, projectSlug)
      setRestarted(true)
    } catch (err) {
      toast.error(t('projectSettings.coordinator.restartFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <>
      <Block label={t('projectSettings.coordinator.startPolicy')} testId="project-settings-start-policy">
        <SettingsRadioGroup<ThreadStartPolicy> label={t('projectSettings.coordinator.startPolicy')} value={startPolicy} onValueChange={onSave}>
          {THREAD_START_POLICIES.map(policy => (
            <SettingsRadioOption key={policy} value={policy} label={t(`projectSettings.coordinator.policy.${policy}`)} />
          ))}
        </SettingsRadioGroup>
      </Block>
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-3" data-testid="project-settings-restart">
        <Button
          size="sm"
          variant="secondary"
          aria-disabled={restarted || undefined}
          className={restarted ? 'cursor-default opacity-50' : undefined}
          onClick={() => { void restart() }}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          {t('projectSettings.coordinator.restart')}
        </Button>
        <span className="text-label-sm text-tertiary" role="status">
          {restarted ? t('projectSettings.coordinator.restarted') : t('projectSettings.coordinator.restartHint')}
        </span>
      </div>
    </>
  )
}

/** **How threads land their work**, and the landing prompt while "My own landing prompt" is chosen. */
function LandingSetting({ landing, landingPrompt, onSave }: {
  landing: ThreadLanding
  landingPrompt: string
  onSave: (patch: ProjectThreadSettingsPatch) => Promise<boolean>
}) {
  const { t } = useTranslation()
  return (
    <>
      <Block
        label={t('projectSettings.landing.legend')}
        hint={`${t('projectSettings.landing.hint')} ${t('projectSettings.newThreadsOnly')}`}
        testId="project-settings-landing"
      >
        <SettingsRadioGroup<ThreadLanding> label={t('projectSettings.landing.legend')} value={landing} onValueChange={(next) => { void onSave({ landing: next }) }}>
          {THREAD_LANDINGS.map(choice => (
            <SettingsRadioOption
              key={choice}
              value={choice}
              label={t(`projectSettings.landing.choice.${choice}`)}
              description={t(`projectSettings.landing.choiceHint.${choice}`)}
            />
          ))}
        </SettingsRadioGroup>
      </Block>
      {landing === 'custom' && (
        <TextSetting
          label={t('projectSettings.landing.prompt')}
          hint={t('projectSettings.landing.promptHint')}
          saved={landingPrompt}
          multiline
          rows={4}
          problem={(text) => (text.trim().length > LANDING_PROMPT_MAX ? t('projectSettings.landing.promptTooLong', { max: LANDING_PROMPT_MAX }) : undefined)}
          counter={(text) => t('projectSettings.landing.promptCount', { count: text.trim().length, max: LANDING_PROMPT_MAX })}
          onSave={(text) => onSave({ landingPrompt: text.trim() || null })}
          testId="project-settings-landing-prompt"
        />
      )}
    </>
  )
}

/** PRQ-10: how the parts of a stack of pull requests follow a change of the one below them. */
function StackUpdateSetting({ value, onChange }: { value: StackUpdate; onChange: (value: StackUpdate) => void }) {
  const { t } = useTranslation()
  return (
    <Block label={t('projectSettings.stackUpdate.legend')} hint={t('projectSettings.stackUpdate.hint')} testId="project-settings-stack-update">
      <SettingsRadioGroup<StackUpdate> label={t('projectSettings.stackUpdate.legend')} value={value} onValueChange={onChange}>
        <SettingsRadioOption value="merge" label={t('projectSettings.stackUpdate.merge')} description={t('projectSettings.stackUpdate.mergeHint')} />
        <SettingsRadioOption value="rebase" label={t('projectSettings.stackUpdate.rebase')} description={t('projectSettings.stackUpdate.rebaseHint')} />
      </SettingsRadioGroup>
    </Block>
  )
}

/** SHW-2: where apps can be shared, a thread's pull request can say where its app is seen. */
function PreviewSetting({ isOn, onChange }: { isOn: boolean; onChange: (isOn: boolean) => void }) {
  const { t } = useTranslation()
  if (!usePreviewsOffered()) return null
  return <SwitchRow label={t('projectSettings.preview.label')} hint={t('projectSettings.preview.hint')} checked={isOn} onChange={onChange} testId="project-settings-preview" />
}

/** General's thread controls: models, quality and review, workflow and coordination. */
export function ProjectThreadGeneralSettings({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  const info = useSettingsInfo(workspaceId, project)
  const keepAwakeUnavailable = info ? !info.keepAwakeAvailable : false
  return (
    <div data-testid="project-thread-settings">
      <Group title={t('projectSettings.presentation.models')} testId="project-settings-models">
        <ModelSetting which="coordinator" value={settings.coordinator} onSave={(coordinator) => { void save({ coordinator }) }} />
        <ModelSetting which="threads" value={settings.threads} onSave={(threads) => { void save({ threads }) }} />
      </Group>
      <Group title={t('projectSettings.presentation.review')} testId="project-settings-review">
        <SwitchRow
          label={t('projectSettings.verify.label')}
          hint={t('projectSettings.verify.hint')}
          checked={settings.verify}
          onChange={(verify) => { void save({ verify }) }}
          testId="project-settings-verify"
        />
        <SwitchRow
          label={t('projectSettings.secondOpinion.label')}
          hint={t('projectSettings.secondOpinion.hint')}
          checked={settings.secondOpinion}
          onChange={(secondOpinion) => { void save({ secondOpinion }) }}
          testId="project-settings-second-opinion"
        />
        <SwitchRow
          label={t('projectSettings.offerInsights.label')}
          hint={t('projectSettings.offerInsights.hint')}
          checked={settings.offerInsights}
          onChange={(offerInsights) => { void save({ offerInsights }) }}
          testId="project-settings-offer-insights"
        />
      </Group>
      <Group title={t('projectSettings.presentation.workflow')} testId="project-settings-workflow">
        <LandingSetting landing={settings.landing} landingPrompt={settings.landingPrompt} onSave={save} />
        {info?.stacks && <StackUpdateSetting value={settings.stackUpdate} onChange={(stackUpdate) => { void save({ stackUpdate }) }} />}
        <PreviewSetting isOn={settings.previewInPullRequest} onChange={(previewInPullRequest) => { void save({ previewInPullRequest }) }} />
        {/* A cloud workspace never stops for being idle while a thread works, whatever is chosen here */}
        {filesAreHere() && (
          <SwitchRow
            label={t('projectSettings.keepAwake.label')}
            hint={keepAwakeUnavailable ? t('projectSettings.keepAwake.unavailable') : t('projectSettings.keepAwake.hint')}
            checked={settings.keepAwake && !keepAwakeUnavailable}
            disabled={keepAwakeUnavailable}
            onChange={(keepAwake) => { void save({ keepAwake }) }}
            testId="project-settings-keep-awake"
          />
        )}
        <SwitchRow
          label={t('projectSettings.autoResolve.label')}
          hint={t('projectSettings.autoResolve.hint')}
          checked={settings.autoResolve}
          onChange={(autoResolve) => { void save({ autoResolve }) }}
          testId="project-settings-auto-resolve"
        />
        <SwitchRow
          label={t('projectSettings.statusBoard.label')}
          hint={t('projectSettings.statusBoard.hint')}
          checked={settings.statusBoard}
          onChange={(statusBoard) => { void save({ statusBoard }) }}
          testId="project-settings-status-board"
        />
        {info && <ThreadsWorkOnSetting machines={info.machines} value={settings.worksOn} onSave={(worksOn) => save({ worksOn })} />}
        <ThreadsAtOnceSetting value={settings.threadsAtOnce} onSave={(threadsAtOnce) => save({ threadsAtOnce })} />
        <PrPollSetting value={settings.prPollMinutes} onSave={(prPollMinutes) => save({ prPollMinutes })} />
        <CoordinatorSettings
          workspaceId={workspaceId}
          projectSlug={project.config.slug}
          startPolicy={settings.startPolicy}
          onSave={(startPolicy) => { void save({ startPolicy }) }}
        />
      </Group>
    </div>
  )
}

// ─── Instructions and Memory: their own tabs ────────────────────────────────

/** A section of Settings whose page is a tab of its own (Instructions, Memory): it says so and opens it. */
export function ProjectSettingsTabLink({ title, hint, onOpen, testId }: { title: string; hint: string; onOpen: () => void; testId: string }) {
  const { t } = useTranslation()
  return (
    <Info_Section title={title} description={hint}>
      <div className="px-3.5 py-3" data-testid={testId}>
        <Button size="sm" variant="secondary" onClick={onOpen}>{t('projectSettings.openTab', { page: title })}</Button>
      </div>
    </Info_Section>
  )
}

// ─── Folders ────────────────────────────────────────────────────────────────

const GIGABYTE = 1_000_000_000
const MEGABYTE = 1_000_000
const KILOBYTE = 1_000

/** Bytes as a person reads them: kB below 1 MB (at least 1 kB), MB, and GB from 1 GB. */
export function formatDiskSize(bytes: number, locale?: string): string {
  const format = (value: number, unit: string, digits: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: digits }).format(value)
  if (bytes >= GIGABYTE) return format(bytes / GIGABYTE, 'gigabyte', 1)
  if (bytes >= MEGABYTE) return format(bytes / MEGABYTE, 'megabyte', 1)
  if (bytes <= 0) return format(0, 'megabyte', 0)
  return format(Math.max(1, Math.round(bytes / KILOBYTE)), 'kilobyte', 0)
}

/** **Check disk use**: what the project's thread worktrees take, measured when asked. */
function WorktreeDiskUse({ workspaceId, projectSlug }: { workspaceId: string; projectSlug: string }) {
  const { t, i18n } = useTranslation()
  const [measuring, setMeasuring] = useState(false)
  const [measured, setMeasured] = useState<{ bytes: number; worktrees: number } | null>(null)
  const measure = async () => {
    setMeasuring(true)
    try {
      setMeasured(await window.electronAPI.threads.measureWorktrees(workspaceId, projectSlug))
    } catch (err) {
      toast.error(t('projectSettings.folders.diskUse.failed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setMeasuring(false)
    }
  }
  return (
    <div className="space-y-2 px-3.5 py-3" data-testid="project-settings-disk-use">
      <div className="text-label font-medium text-foreground">{t('projectSettings.folders.diskUse.heading')}</div>
      <div className="text-label-sm text-tertiary" role="status">
        {measuring
          ? t('projectSettings.folders.diskUse.measuring')
          : measured === null
            ? t('projectSettings.folders.diskUse.hint')
            : measured.worktrees === 0
              ? t('projectSettings.folders.diskUse.none')
              : t('projectSettings.folders.diskUse.result', { count: measured.worktrees, size: formatDiskSize(measured.bytes, i18n.language) })}
      </div>
      <Button size="sm" variant="secondary" disabled={measuring} onClick={() => { void measure() }}>
        {measured === null ? t('projectSettings.folders.diskUse.measure') : t('projectSettings.folders.diskUse.again')}
      </Button>
    </div>
  )
}

/** THR-05 **Base branch**: what new thread worktrees start from (the default branch unless chosen). */
function BaseBranchSetting({ branches, value, readOnly, onSave }: {
  branches: { default: string; names: string[] }
  value: string | null
  readOnly: boolean
  onSave: (next: string | null) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const labelId = useId()
  // A branch saved earlier that the repository no longer lists stays a choice, so it shows.
  const names = value && !branches.names.includes(value) ? [...branches.names, value] : branches.names
  const options = [
    { value: '', label: t('projectSettings.folders.baseBranch.default', { branch: branches.default }) },
    ...names.map(name => ({ value: name, label: name })),
  ]
  return (
    <Block label={t('projectSettings.folders.baseBranch.label')} hint={t('projectSettings.folders.baseBranch.hint')} labelId={labelId} testId="project-settings-base-branch">
      <SettingsMenuSelect
        aria-label={t('projectSettings.folders.baseBranch.label')}
        value={value ?? ''}
        options={options}
        disabled={readOnly}
        onValueChange={(next) => { void onSave(next || null) }}
      />
    </Block>
  )
}

/** **New issues start threads** and **Only issues with this label**. */
function IssueThreadsSetting({ settings, hasGitFolder, problem, onSave }: {
  settings: ProjectThreadSettings
  hasGitFolder: boolean
  /** Why no issue starts a thread now. */
  problem: string | undefined
  onSave: (patch: ProjectThreadSettingsPatch) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const saved = settings.issueThreads
  const withLabel = (on: boolean, label: string | undefined) => ({ on, ...(label ? { label } : {}) })
  return (
    <div data-testid="project-settings-issue-threads">
      <SwitchRow
        label={t('projectSettings.issues.on')}
        hint={
          <>
            <span>{t('projectSettings.issues.hint')}{!hasGitFolder && ` ${t('projectSettings.issues.noGitFolder')}`}</span>
            <span className="mt-1 block">{t('projectSettings.issues.warning')}</span>
          </>
        }
        checked={saved.on}
        onChange={(on) => { void onSave({ issueThreads: withLabel(on, saved.label) }) }}
      />
      {saved.on && problem && (
        <p role="status" className="break-words px-3.5 pb-2 text-label-sm text-destructive">{t('projectSettings.issues.problem', { reason: problem })}</p>
      )}
      <TextSetting
        label={t('projectSettings.issues.label')}
        hint={t('projectSettings.issues.labelHint')}
        saved={saved.label ?? ''}
        problem={(text) => (text.trim().length > ISSUE_LABEL_MAX ? t('projectSettings.issues.labelTooLong', { max: ISSUE_LABEL_MAX }) : undefined)}
        onSave={(text) => onSave({ issueThreads: withLabel(saved.on, text.trim() || undefined) })}
        testId="project-settings-issue-label"
      />
    </div>
  )
}

/** Settings → **Folders**: the folder the project's threads work in, its worktrees' disk use and New issues start threads. */
export function ProjectFoldersSection({ workspaceId, project, threadsEnabled, readOnly, onChooseFolder }: {
  workspaceId: string
  project: LoadedProject
  threadsEnabled: boolean
  readOnly: boolean
  onChooseFolder: () => void
}) {
  const { t } = useTranslation()
  const info = useSettingsInfo(workspaceId, project)
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  const folder = info?.folder ?? null
  return (
    <Info_Section
      title={t('projectSettings.folders.tab')}
      description={t('projectSettings.folders.hint')}
      actions={
        <Button size="md" variant="secondary" onClick={onChooseFolder} disabled={readOnly}>
          <FolderOpen className="size-3.5" />
          {t('newProject.chooseFolder')}
        </Button>
      }
    >
      <div data-testid="project-settings-folders">
        {project.config.workingDirectory ? (
          <div className="flex min-h-11 items-start gap-3 px-3.5 py-2">
            {folder?.isGit
              ? <GitBranch className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
              : <FolderIcon className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
              <div className="break-all font-mono text-mono-ui text-foreground">{project.config.workingDirectory}</div>
              {folder && (
                <div className="text-label-sm text-tertiary" data-testid="project-settings-folder-kind">
                  {folder.isGit
                    ? `${t('projectSettings.folders.git')} · ${settings.baseBranch
                      ? t('projectSettings.folders.fromBranch', { branch: settings.baseBranch })
                      : t('projectSettings.folders.defaultBranch')}`
                    : t('projectSettings.folders.plain')}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="pane-empty px-3.5 py-4 text-label text-tertiary">{t('projectSettings.folders.empty')}</div>
        )}
        {threadsEnabled && (
          <div className="divide-y divide-separator border-t border-separator">
            {folder?.isGit && folder.branches && (
              <BaseBranchSetting branches={folder.branches} value={settings.baseBranch} readOnly={readOnly} onSave={(baseBranch) => save({ baseBranch })} />
            )}
            <WorktreeDiskUse workspaceId={workspaceId} projectSlug={project.config.slug} />
            <IssueThreadsSetting settings={settings} hasGitFolder={!!folder?.isGit} problem={info?.issueThreadsProblem} onSave={save} />
          </div>
        )}
      </div>
    </Info_Section>
  )
}

// ─── Thread approvals ───────────────────────────────────────────────────────

/** Settings → **Thread approvals**: what this project's threads do without asking. */
export function ProjectThreadApprovalsSection({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  const approvals = settings.approvals
  const autoMode = threadsRunInAutoMode(approvals)
  const store = (next: ThreadApprovals) => save({
    approvals: {
      ...(threadEditsApproved(next) ? {} : { edits: false }),
      ...(next.commands?.length ? { commands: next.commands } : {}),
      ...(next.pushOwnBranch ? { pushOwnBranch: true } : {}),
      ...(threadsRunInAutoMode(next) ? {} : { autoMode: false }),
    },
  })
  const commandsProblem = (text: string) => {
    const found = threadCommandsProblem(threadCommandList(text))
    if (!found) return undefined
    if ('tooMany' in found) return t('projectSettings.approvals.commands.tooMany', { count: THREAD_APPROVAL_MAX_COMMANDS })
    return found.problem === 'tooLong'
      ? t('projectSettings.approvals.commands.tooLong', { command: found.entry, max: THREAD_APPROVAL_COMMAND_MAX })
      : t('projectSettings.approvals.commands.neverCovered', { command: found.entry })
  }
  return (
    <Info_Section title={t('projectSettings.approvals.tab')} description={t('projectSettings.approvals.hint')}>
      <div className="divide-y divide-separator" data-testid="project-settings-approvals">
        <SwitchRow
          label={t('projectSettings.approvals.autoMode.label')}
          hint={t('projectSettings.approvals.autoMode.hint')}
          checked={autoMode}
          onChange={(on) => { void store({ ...approvals, autoMode: on }) }}
          testId="thread-approvals-autoMode"
        />
        <SwitchRow
          label={t('projectSettings.approvals.edits.label')}
          hint={t('projectSettings.approvals.edits.hint')}
          checked={threadEditsApproved(approvals)}
          onChange={(edits) => { void store({ ...approvals, edits }) }}
          testId="thread-approvals-edits"
        />
        <TextSetting
          label={t('projectSettings.approvals.commands.label')}
          hint={t('projectSettings.approvals.commands.hint')}
          saved={(approvals.commands ?? []).join('\n')}
          multiline
          rows={5}
          problem={commandsProblem}
          onSave={(text) => store({ ...approvals, commands: threadCommandList(text) })}
          testId="thread-approvals-commands"
        />
        <SwitchRow
          label={t('projectSettings.approvals.pushOwnBranch.label')}
          hint={autoMode ? `${t('projectSettings.approvals.pushOwnBranch.hint')} ${t('projectSettings.approvals.pushOwnBranch.byAutoMode')}` : t('projectSettings.approvals.pushOwnBranch.hint')}
          checked={approvals.pushOwnBranch === true}
          onChange={(pushOwnBranch) => { void store({ ...approvals, pushOwnBranch }) }}
          testId="thread-approvals-pushOwnBranch"
        />
        <div className="space-y-1 px-3.5 py-3 text-label-sm" data-testid="thread-approvals-never">
          <div className="font-medium text-foreground">{t('projectSettings.approvals.never.label')}</div>
          <div className="text-tertiary">{t('projectSettings.approvals.never.text')}</div>
        </div>
      </div>
    </Info_Section>
  )
}

// ─── Notifications ──────────────────────────────────────────────────────────

const NOTIFY_SWITCHES = ['needsYou', 'coordinatorPosts', 'threadTurns'] as const

/** Settings → **Notifications**: which of this project's moments the app tells the person of. */
export function ProjectNotificationsSection({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const { settings, save } = useProjectThreadSettings(workspaceId, project)
  const channels = useSettingsInfo(workspaceId, project)?.channels
  const notifications = settings.notifications
  const store = (change: Partial<ProjectNotifications>) => save({ notifications: { ...notifications, ...change } })
  const allOff = NOTIFY_SWITCHES.every(key => !notifications[key]) && notifications.finished === 'never'
  return (
    <Info_Section title={t('projectSettings.notifications.tab')} description={t('projectSettings.notifications.hint')}>
      <div className="divide-y divide-separator" data-testid="project-settings-notifications">
        <Group title={t('projectSettings.notifications.when')}>
          {NOTIFY_SWITCHES.map(key => (
            <SwitchRow
              key={key}
              label={t(`projectSettings.notifications.${key}`)}
              hint={t(`projectSettings.notifications.${key}Hint`)}
              checked={notifications[key]}
              onChange={(on) => { void store({ [key]: on }) }}
              testId={`project-notify-${key}`}
            />
          ))}
        </Group>
        <Block label={t('projectSettings.notifications.finished')} testId="project-notify-finished">
          <SettingsRadioGroup<FinishedAlerts> label={t('projectSettings.notifications.finished')} value={notifications.finished} onValueChange={(finished) => { void store({ finished }) }}>
            {FINISHED_ALERTS.map(value => (
              <SettingsRadioOption key={value} value={value} label={t(`projectSettings.notifications.finishedWhen.${value}`)} />
            ))}
          </SettingsRadioGroup>
        </Block>
        <TextSetting
          label={t('projectSettings.notifications.remindAfter')}
          hint={t('projectSettings.notifications.remindAfterHint')}
          saved={String(notifications.remindAfterMinutes)}
          inputMode="numeric"
          problem={(text) => {
            const trimmed = text.trim()
            const n = Number(trimmed)
            return /^\d+$/.test(trimmed) && n >= REMIND_AFTER_LIMITS.min && n <= REMIND_AFTER_LIMITS.max
              ? undefined
              : t('projectSettings.notifications.badMinutes', { max: REMIND_AFTER_LIMITS.max })
          }}
          onSave={(text) => store({ remindAfterMinutes: Number(text.trim()) })}
          testId="project-settings-remind-after"
        />
        <div className="space-y-1 px-3.5 py-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={allOff}
            onClick={() => { void store({ needsYou: false, coordinatorPosts: false, threadTurns: false, finished: 'never' }) }}
          >
            {t('projectSettings.notifications.allOff')}
          </Button>
          {allOff && <div className="text-label-sm text-tertiary" role="status">{t('projectSettings.notifications.allOffNow')}</div>}
        </div>
        {channels && (
          <Block label={t('projectSettings.notifications.channels')} hint={t('projectSettings.notifications.channelsHint')} testId="project-settings-channels">
            <ul className="space-y-1 text-label text-foreground wrap-anywhere">{channels.map((room, index) => <li key={index}>{room}</li>)}</ul>
          </Block>
        )}
      </div>
    </Info_Section>
  )
}
