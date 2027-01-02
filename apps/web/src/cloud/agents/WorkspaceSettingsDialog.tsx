/**
 * A workspace's settings, from its row on the Agents home and on Settings > Workspaces: its name, its size, when it
 * stops by itself and its time zone (`workspaces.update`, for its owner and the organisation's owners and admins). Save
 * sends only what changed. The rules are in `workspace-settings.ts`.
 */
import { useId, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResourceClassName, Workspace } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { workspaceTitle } from './agents-model'
import { ProblemNotice } from './ProblemNotice'
import { EnvironmentOfWorkspace } from './WorkspaceEnvironment'
import { checkWorkspaceName, NAME_FAULT_KEYS, timeZoneChoices } from './new-workspace'
import { idleOptions, needsRestart, settingsChanges, settingsOf, sizeOptions, updateProblem, type SettingsFieldProblem } from './workspace-settings'
import { cardsAt, useWorkspacePlaces } from './workspace-places'
import type { AgentsClient } from './workspaces-store'

export interface WorkspaceSettingsDialogProps {
  workspace: Workspace
  orgId: string
  orgSlug: string
  /** The saved workspace, and whether it must be stopped and started before everything applies. */
  onSaved(answer: Workspace, restart: boolean): void
  onGone(): void
  onClose(): void
  client?: AgentsClient
  Frame?: ComponentType<SettingsDialogProps>
}

interface ChoiceProps<V extends string | number> {
  id: string
  label: string
  hint: string
  error?: string | null
  value: V
  options: readonly { value: V; label: string }[]
  onChange(value: V): void
}

/** A labelled select with its hint, and its error when the server refused the value. */
export function Choice<V extends string | number>({ id, label, hint, error, value, options, onChange, className = '' }: ChoiceProps<V> & { className?: string }): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select
        id={id}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        onChange={(event) => {
          const chosen = options.find(option => String(option.value) === event.target.value)
          if (chosen) onChange(chosen.value)
        }}
        className={`min-h-9 w-full rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'} ${className}`}
      >
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-muted-foreground">{hint}</p>
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
}

export function WorkspaceSettingsDialog({ workspace, orgId, orgSlug, onSaved, onGone, onClose, client = platform, Frame = SettingsDialog }: WorkspaceSettingsDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [before] = useState(() => settingsOf(workspace))
  const [values, setValues] = useState(before)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsFieldProblem | null>(null)
  const zones = useMemo(() => timeZoneChoices(before.timeZone).map(zone => ({ value: zone, label: zone })), [before.timeZone])

  const places = useWorkspacePlaces(client, orgId, true, { workspaceId: workspace.id }, values.size)

  const nameFault = checkWorkspaceName(values.name)
  const changes = settingsChanges(before, values)
  const ready = changes !== null && !nameFault && !busy
  const set = (change: Partial<typeof values>) => {
    setValues(current => ({ ...current, ...change }))
    setProblem(null)
  }

  async function save() {
    if (!ready || !changes) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('workspaces.update', { params: { orgId, workspaceId: workspace.id }, body: changes })
      onSaved(answer.workspace, needsRestart(answer.workspace, before, values))
    } catch (error) {
      const found = updateProblem(error)
      if (found.gone) {
        onGone()
        return
      }
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }

  return (
    <Frame
      name="workspace-settings"
      wide
      scrollBody
      title={t('cloud.workspace.settings.title', { name: workspaceTitle(workspace) })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!ready} aria-disabled={!ready}>{busy ? t('cloud.workspace.settings.saving') : t('cloud.workspace.settings.save')}</PrimaryButton>
        </>
      }
    >
      <TextField
        id={`${id}-name`}
        label={t('cloud.newWorkspace.name.label')}
        value={values.name}
        autoComplete="off"
        className="min-h-9"
        error={problem?.field === 'name' ? t(problem.key) : nameFault ? t(NAME_FAULT_KEYS[nameFault]) : null}
        onChange={event => set({ name: event.target.value })}
      />
      <Choice<ResourceClassName>
        id={`${id}-size`}
        label={t('cloud.workspace.size.label')}
        hint={t('cloud.workspace.settings.sizeHint')}
        value={values.size}
        options={sizeOptions(t, { disk: false, cards: cardsAt(places, null), has: before.size })}
        onChange={size => set({ size })}
      />
      <Choice<number>
        id={`${id}-idle`}
        label={t('cloud.workspace.settings.idle')}
        hint={t('cloud.workspace.settings.idleHint')}
        value={values.idleStopMinutes}
        options={idleOptions(t, before.idleStopMinutes)}
        onChange={idleStopMinutes => set({ idleStopMinutes })}
      />
      <Choice<string>
        id={`${id}-tz`}
        label={t('cloud.newWorkspace.timeZone.label')}
        hint={t('cloud.newWorkspace.timeZone.hint')}
        error={problem?.field === 'timeZone' ? t(problem.key) : null}
        value={values.timeZone}
        options={zones}
        onChange={timeZone => set({ timeZone })}
      />
      <EnvironmentOfWorkspace workspace={workspace} orgId={orgId} orgSlug={orgSlug} client={client} />
      {problem && !problem.field && <ProblemNotice problem={problem} orgSlug={orgSlug} inline />}
    </Frame>
  )
}

export default WorkspaceSettingsDialog
