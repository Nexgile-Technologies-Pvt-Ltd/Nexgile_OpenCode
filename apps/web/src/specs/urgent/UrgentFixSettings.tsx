/**
 * Urgent fixes, a tab of a project's settings (IMP-5): the label a pull request or merge request is recorded by, the
 * working days until the spec is owed, and whether a number of open debts stops new ones. Everyone who can see the
 * project reads them; `project.manage` changes them. A change holds for fixes recorded after it.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { URGENT_FIX_LIMITS, type SpecProjectDetail, type UrgentFixSettings as Settings } from '@nexgile/platform-client'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { saveSettings } from '../../settings/merge-settings'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { urgentFixesPath } from '../paths'
import { projectAllows } from '../permissions'
import { urgentFixProblem, type UrgentFixProblem } from './model'

/** What **Stop new urgent fixes** starts with. */
const BLOCK_AT = 5

interface Values {
  label: string
  workingDays: string
  blocks: boolean
  blockAt: string
}

const valuesOf = (s: Settings): Values => ({ label: s.label, workingDays: String(s.workingDays), blocks: s.blockAt !== null, blockAt: String(s.blockAt ?? BLOCK_AT) })

const wholeNumber = (value: string, max: number): number | null => (/^\d{1,4}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= max ? Number(value) : null)

/** The settings the form says, or the first field that is wrong. */
export function settingsOf(v: Values): { settings: Settings } | { fault: 'label' | 'workingDays' | 'blockAt' } {
  const label = v.label.trim()
  if (!label || [...label].length > URGENT_FIX_LIMITS.labelChars) return { fault: 'label' }
  const workingDays = wholeNumber(v.workingDays, URGENT_FIX_LIMITS.workingDaysMax)
  if (workingDays === null) return { fault: 'workingDays' }
  const blockAt = v.blocks ? wholeNumber(v.blockAt, URGENT_FIX_LIMITS.blockAtMax) : null
  if (v.blocks && blockAt === null) return { fault: 'blockAt' }
  return { settings: { label, workingDays, blockAt } }
}

export function SettingsForm({ settings, mayChange, onSave }: { settings: Settings; mayChange: boolean; onSave(settings: Settings, before: Settings): Promise<Settings> }) {
  const { t } = useTranslation()
  const id = useId()
  // what somebody else saves comes into the fields that this person left as they were
  const { values, setValues, set: put, theirs } = useLiveForm(settings, valuesOf)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<UrgentFixProblem | null>(null)
  const running = useRef(false)
  const set = (change: Partial<Values>) => {
    setSaved(false)
    put(change)
  }
  const checked = settingsOf(values)
  const fault = 'fault' in checked ? checked.fault : null
  const dirty = 'fault' in checked || JSON.stringify(checked.settings) !== JSON.stringify(settings)
  useUnsavedSettings(mayChange && dirty && !busy)

  async function save() {
    if (running.current || !('settings' in checked)) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const now = await onSave(checked.settings, settings)
      // also what somebody else saved meanwhile
      setValues(valuesOf(now))
      setSaved(true)
    } catch (error) {
      setProblem(urgentFixProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
      data-urgent-settings={mayChange ? 'edit' : 'read'}
    >
      <TextField id={`${id}-label`} label={t('specs.urgentFixes.settings.label')} value={values.label} maxLength={URGENT_FIX_LIMITS.labelChars} autoComplete="off" spellCheck={false} disabled={!mayChange || busy} hint={t('specs.urgentFixes.settings.labelHint')} error={fault === 'label' ? t('specs.urgentFixes.errors.label') : null} onChange={event => set({ label: event.target.value })} data-urgent-setting="label" />
      <TextField id={`${id}-days`} type="number" inputMode="numeric" min={1} max={URGENT_FIX_LIMITS.workingDaysMax} className="w-28" label={t('specs.urgentFixes.settings.workingDays')} value={values.workingDays} disabled={!mayChange || busy} hint={t('specs.urgentFixes.settings.workingDaysHint')} error={fault === 'workingDays' ? t('specs.urgentFixes.errors.workingDays') : null} onChange={event => set({ workingDays: event.target.value })} data-urgent-setting="workingDays" />
      <div className="flex flex-col gap-2.5">
        <label className="flex w-fit items-center gap-2 text-label-sm font-medium">
          <input type="checkbox" className="size-4" checked={values.blocks} disabled={!mayChange || busy} onChange={event => set({ blocks: event.target.checked })} data-urgent-setting="blocks" />
          {t('specs.urgentFixes.settings.blocks')}
        </label>
        {values.blocks && <TextField id={`${id}-block`} type="number" inputMode="numeric" min={1} max={URGENT_FIX_LIMITS.blockAtMax} className="w-28" label={t('specs.urgentFixes.settings.blockAt')} value={values.blockAt} disabled={!mayChange || busy} error={fault === 'blockAt' ? t('specs.urgentFixes.errors.blockAt') : null} onChange={event => set({ blockAt: event.target.value })} data-urgent-setting="blockAt" />}
      </div>
      <BothChanged
        fields={[
          theirs.label !== undefined && [t('specs.urgentFixes.settings.label'), theirs.label],
          theirs.workingDays !== undefined && [t('specs.urgentFixes.settings.workingDays'), theirs.workingDays],
          theirs.blockAt !== undefined && [t('specs.urgentFixes.settings.blockAt'), theirs.blockAt],
        ]}
      />
      {mayChange ? <div><PrimaryButton type="submit" disabled={busy || !dirty || fault !== null} aria-disabled={busy || !dirty || fault !== null} data-urgent-settings-save="">{busy ? t('specs.urgentFixes.edit.saving') : t('specs.urgentFixes.edit.save')}</PrimaryButton></div> : <p className="text-label-sm text-foreground/70" data-urgent-settings-read-only="">{t('specs.urgentFixes.settings.readOnly')}</p>}
      <SpecsProblemNotice problem={problem} />
      <div aria-live="polite">{saved && !dirty && <Notice tone="info">{t('specs.urgentFixes.settings.saved')}</Notice>}</div>
    </form>
  )
}

export function UrgentFixSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  const read = useCallback(async () => (await client.call('specs.urgentFixes.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 1 } })).settings, [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<Settings>(read, org.orgId, null)
  useChangedSettings(org.orgId, project.id, ['specs.urgent_fix.settings_changed'], () => void reload(true))
  return (
    <div className="flex flex-col gap-5">
      <ProjectSettingsHeading title={t('specs.project.settings.urgentFixes')} description={t('specs.urgentFixes.settings.intro')}>
        <ShellLink href={urgentFixesPath(org.slug, project.key)} className="w-fit text-label-sm underline underline-offset-2">{t('specs.urgentFixes.back')}</ShellLink>
      </ProjectSettingsHeading>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.urgentFixes.list.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={urgentFixProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && (
        <SettingsForm
          settings={state.value}
          mayChange={projectAllows(project, 'project.manage')}
          onSave={async (settings, before) => {
            let now: Settings
            try {
              now = await saveSettings(settings, before, (next, expected) => client.call('specs.urgentFixes.settings', { params, body: { ...next, expected } }))
            } catch (error) {
              if (urgentFixProblem(error).notAllowed) onNotAllowed()
              throw error
            }
            await reload(true)
            return now
          }}
        />
      )}
    </div>
  )
}
