/**
 * RPO-8 step 5: the notices about new code that no document links, on the Drift checks tab of a project's settings: the
 * weekly summary, and the notice about a folder that waits long (more than so many new files, for so many days). Both go
 * to the project's Owners and Admins. Everyone who can see the project reads them; `project.manage` changes them. Not
 * shown while the switch `specs.new_code` is off, when there is no such list. The New code section leads to
 * `#new-code-notices`.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NEW_CODE_LIMITS, SUGGESTED_NEW_CODE_ALERT, type NewCode, type NewCodeSettings, type SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { saveSettings } from '../../settings/merge-settings'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { NEW_CODE_NOTICES_ANCHOR, newCodePath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'

interface Values {
  weekly: boolean
  alerts: boolean
  files: string
  days: string
}

const valuesOf = (s: NewCodeSettings): Values => {
  const alert = s.alert ?? SUGGESTED_NEW_CODE_ALERT
  return { weekly: s.weekly, alerts: s.alert !== null, files: String(alert.files), days: String(alert.days) }
}

const wholeNumber = (value: string, min: number, max: number): number | null => {
  const text = value.trim()
  return /^\d{1,4}$/.test(text) && Number(text) >= min && Number(text) <= max ? Number(text) : null
}

/** The settings the form says, or the fields that are wrong. */
export function noticesOf(v: Values): { settings: NewCodeSettings; faults: [] } | { settings: null; faults: Array<'files' | 'days'> } {
  if (!v.alerts) return { settings: { weekly: v.weekly, alert: null }, faults: [] }
  const files = wholeNumber(v.files, 0, NEW_CODE_LIMITS.alertFiles)
  const days = wholeNumber(v.days, 1, NEW_CODE_LIMITS.alertDays)
  if (files === null || days === null) return { settings: null, faults: [...(files === null ? (['files'] as const) : []), ...(days === null ? (['days'] as const) : [])] }
  return { settings: { weekly: v.weekly, alert: { files, days } }, faults: [] }
}

export function NewCodeNoticesForm({ settings, mayChange, onSave }: { settings: NewCodeSettings; mayChange: boolean; onSave(settings: NewCodeSettings, before: NewCodeSettings): Promise<NewCodeSettings> }) {
  const { t } = useTranslation()
  const id = useId()
  // what somebody else saves comes into the fields that this person left as they were
  const { values, setValues, set: put, theirs } = useLiveForm(settings, valuesOf)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const set = (change: Partial<Values>) => {
    setSaved(false)
    put(change)
  }
  const checked = noticesOf(values)
  const dirty = checked.settings === null || JSON.stringify(checked.settings) !== JSON.stringify(settings)
  const disabled = !mayChange || busy
  useUnsavedSettings(mayChange && dirty && !busy)
  const blocked = busy || !dirty || checked.settings === null

  async function save() {
    if (running.current || checked.settings === null) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const now = await onSave(checked.settings, settings)
      // also what somebody else saved meanwhile
      setValues(valuesOf(now))
      setSaved(true)
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const number = (name: 'files' | 'days', min: number, max: number) => (
    <TextField
      id={`${id}-${name}`}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      className="w-28"
      label={t(name === 'files' ? 'specs.newCode.notices.files' : 'specs.newCode.notices.days')}
      value={values[name]}
      disabled={disabled}
      error={(checked.faults as readonly string[]).includes(name) ? t('specs.newCode.notices.range', { min, max }) : null}
      onChange={event => set({ [name]: event.target.value })}
      data-new-code-notice={name}
    />
  )
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
      data-new-code-notices={mayChange ? 'edit' : 'read'}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label className="flex w-fit pointer-coarse:min-h-11 items-start gap-2 text-label-sm font-medium">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={values.weekly} disabled={disabled} aria-describedby={`${id}-weekly-hint`} onChange={event => set({ weekly: event.target.checked })} data-new-code-notice="weekly" />
          {t('specs.newCode.notices.weekly')}
        </label>
        <p id={`${id}-weekly-hint`} className="pl-6 text-label-sm text-foreground/70">{t('specs.newCode.notices.weeklyHint')}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <label className="flex w-fit pointer-coarse:min-h-11 items-start gap-2 text-label-sm font-medium">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={values.alerts} disabled={disabled} onChange={event => set({ alerts: event.target.checked })} data-new-code-notice="alert" />
          {t('specs.newCode.notices.alert')}
        </label>
        {values.alerts && (
          <div className="flex flex-wrap gap-4 pl-6">
            {number('files', 0, NEW_CODE_LIMITS.alertFiles)}
            {number('days', 1, NEW_CODE_LIMITS.alertDays)}
          </div>
        )}
      </div>
      <BothChanged
        fields={[
          theirs.files !== undefined && [t('specs.newCode.notices.files'), theirs.files],
          theirs.days !== undefined && [t('specs.newCode.notices.days'), theirs.days],
        ]}
      />
      {mayChange
        ? <div><PrimaryButton type="submit" disabled={blocked} aria-disabled={blocked} data-new-code-notices-save="">{t(busy ? 'specs.newCode.notices.saving' : 'specs.newCode.notices.save')}</PrimaryButton></div>
        : <p className="text-label-sm text-foreground/70" data-new-code-notices-read-only="">{t('specs.newCode.notices.readOnly')}</p>}
      <SpecsProblemNotice problem={problem} />
      <div aria-live="polite">{saved && !dirty && <Notice tone="info">{t('specs.newCode.notices.saved')}</Notice>}</div>
    </form>
  )
}

type Read = Pick<NewCode, 'state' | 'settings'>

export function NewCodeNotices({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed?: () => void }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const read = useCallback(async (): Promise<Read> => client.call('specs.newCode.list', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<Read>(read, org.orgId, null)
  useChangedSettings(org.orgId, project.id, ['specs.new_code.settings_changed'], () => void reload(true))
  const shown = state.status !== 'ready' || state.value.state !== 'off'
  const settled = state.status !== 'loading'
  useEffect(() => {
    if (!settled || window.location.hash !== `#${NEW_CODE_NOTICES_ANCHOR}`) return
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [settled])
  if (!shown) return null
  return (
    <section aria-labelledby={NEW_CODE_NOTICES_ANCHOR} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}>
      <div className="flex flex-col items-start gap-1">
        <h3 ref={heading} id={NEW_CODE_NOTICES_ANCHOR} tabIndex={-1} className="scroll-mt-4 text-label font-semibold outline-none">{t('specs.newCode.notices.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.newCode.notices.intro')}</p>
        <ShellLink href={newCodePath(org.slug, project.key)} className="w-fit text-label-sm underline underline-offset-2">{t('specs.newCode.notices.list')}</ShellLink>
      </div>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.newCode.notices.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && (
        <NewCodeNoticesForm
          settings={state.value.settings}
          mayChange={projectAllows(project, 'project.manage')}
          onSave={async (settings, before) => {
            let now: NewCodeSettings
            try {
              now = await saveSettings(settings, before, (next, expected) => client.call('specs.newCode.settings', { params: { orgId: org.orgId, projectId: project.id }, body: { ...next, expected } }))
            } catch (error) {
              if (specsProblem(error).notAllowed) onNotAllowed?.()
              throw error
            }
            await reload(true)
            return now
          }}
        />
      )}
    </section>
  )
}
