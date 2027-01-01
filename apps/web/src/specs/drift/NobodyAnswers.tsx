/**
 * DFT-5: "When nobody answers", on the Drift checks tab of a project's settings: after how many working days without an answer a second
 * person, and the project's Owners and Admins, are asked about a difference too, and the time zone its working days are counted in.
 * Everyone who can see the project reads them; `project.manage` changes them. It has a Save of its own: a number that is typed and a zone
 * that is looked for with the arrow keys are not saved half way. Only what was changed is sent, so two people at once keep both changes.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DRIFT_DAYS, DRIFT_SETTING_DEFAULTS, type DriftSettings, type UpdateDriftSettingsBody } from '@nexgile/platform-client'
import { timeZones, zoneName } from '../../format'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { SPECS_FIELD } from '../components/specs-styles'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type AnswerDays = Pick<DriftSettings, 'secondAfterDays' | 'adminsAfterDays' | 'timeZone'>
const STEPS = ['second', 'admins'] as const
type Step = (typeof STEPS)[number]
const FIELDS = { second: 'secondAfterDays', admins: 'adminsAfterDays' } as const

/** What the form says: a number stays there while its step is off. */
interface Values {
  second: { on: boolean; days: string }
  admins: { on: boolean; days: string }
  timeZone: string
}

const valuesOf = (s: AnswerDays): Values => ({
  second: { on: s.secondAfterDays !== null, days: String(s.secondAfterDays ?? DRIFT_SETTING_DEFAULTS.secondAfterDays) },
  admins: { on: s.adminsAfterDays !== null, days: String(s.adminsAfterDays ?? DRIFT_SETTING_DEFAULTS.adminsAfterDays) },
  timeZone: s.timeZone,
})

/** What the form changes, or the steps whose number is wrong. */
export function daysOf(values: Values, settings: AnswerDays): { change: UpdateDriftSettingsBody; faults: Step[] } {
  const change: UpdateDriftSettingsBody = {}
  const faults: Step[] = []
  for (const step of STEPS) {
    const { on, days } = values[step]
    const text = days.trim()
    const number = /^\d{1,3}$/.test(text) && Number(text) >= 1 && Number(text) <= DRIFT_DAYS[step] ? Number(text) : null
    if (on && number === null) faults.push(step)
    else if ((on ? number : null) !== settings[FIELDS[step]]) change[FIELDS[step]] = on ? number : null
  }
  if (values.timeZone !== settings.timeZone) change.timeZone = values.timeZone
  return { change, faults }
}

const followed = (mine: Values, was: Values, now: Values): Values => {
  const pick = <K extends keyof Values>(key: K): Values[K] => (JSON.stringify(mine[key]) === JSON.stringify(was[key]) ? now[key] : mine[key])
  return { second: pick('second'), admins: pick('admins'), timeZone: pick('timeZone') }
}

export function NobodyAnswers({ settings, canManage, onSave }: { settings: AnswerDays; canManage: boolean; /** The settings as they are then. */ onSave(change: UpdateDriftSettingsBody): Promise<AnswerDays> }) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState(() => valuesOf(settings))
  // somebody else saved: what this person did not touch follows
  const [before, setBefore] = useState(settings)
  if (before !== settings) {
    setBefore(settings)
    setValues((v) => followed(v, valuesOf(before), valuesOf(settings)))
  }
  const [isBusy, setBusy] = useState(false)
  const [isSaved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const zones = useMemo(() => timeZones(values.timeZone), [values.timeZone])
  const { change, faults } = daysOf(values, settings)
  const isChanged = faults.length > 0 || Object.keys(change).length > 0
  const isOff = !canManage || isBusy
  useUnsavedSettings(canManage && isChanged && !isBusy)
  const isBlocked = isBusy || !isChanged || faults.length > 0
  const set = (patch: Partial<Values>) => {
    setSaved(false)
    setValues((v) => ({ ...v, ...patch }))
  }

  async function save() {
    if (running.current || isBlocked) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      setValues(valuesOf(await onSave(change)))
      setSaved(true)
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-drift-nobody-answers={canManage ? 'edit' : 'read'}>
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.drift.nobodyAnswers.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.drift.nobodyAnswers.intro')}</p>
      </div>
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        {STEPS.map((step) => (
          <div key={step} className="flex min-w-0 flex-col gap-2">
            <label className="flex w-fit pointer-coarse:min-h-11 min-w-0 items-start gap-2 text-label-sm font-medium">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                checked={values[step].on}
                disabled={isOff}
                aria-describedby={step === 'second' ? `${id}-second-hint` : undefined}
                onChange={(event) => set({ [step]: { ...values[step], on: event.target.checked } })}
                data-drift-ask={step}
              />
              {t(step === 'second' ? 'specs.drift.nobodyAnswers.second' : 'specs.drift.nobodyAnswers.admins')}
            </label>
            {step === 'second' && <p id={`${id}-second-hint`} className="ps-6 text-label-sm text-foreground/70">{t('specs.drift.nobodyAnswers.secondHint')}</p>}
            {values[step].on && (
              <div className="ps-6">
                <TextField
                  id={`${id}-${step}-days`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={DRIFT_DAYS[step]}
                  className="w-28"
                  label={t(step === 'second' ? 'specs.drift.nobodyAnswers.daysOfSecond' : 'specs.drift.nobodyAnswers.daysOfAdmins')}
                  value={values[step].days}
                  disabled={isOff}
                  error={faults.includes(step) ? t('specs.drift.nobodyAnswers.range', { min: 1, max: DRIFT_DAYS[step] }) : null}
                  onChange={(event) => set({ [step]: { ...values[step], days: event.target.value } })}
                  data-drift-days={step}
                />
              </div>
            )}
          </div>
        ))}
        <div className="flex min-w-0 max-w-md flex-col gap-1.5">
          <label htmlFor={`${id}-zone`} className="text-label-sm font-medium">{t('specs.drift.nobodyAnswers.timeZone')}</label>
          <select id={`${id}-zone`} value={values.timeZone} disabled={isOff} onChange={(event) => set({ timeZone: event.target.value })} aria-describedby={`${id}-zone-hint`} className={SPECS_FIELD} data-drift-zone="">
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
          <p id={`${id}-zone-hint`} className="text-label-sm text-foreground/70">{t('specs.drift.nobodyAnswers.timeZoneHint')}</p>
        </div>
        {canManage && <div><PrimaryButton type="submit" disabled={isBlocked} aria-disabled={isBlocked} data-drift-days-save="">{t(isBusy ? 'specs.drift.nobodyAnswers.saving' : 'specs.drift.nobodyAnswers.save')}</PrimaryButton></div>}
        <SpecsProblemNotice problem={problem} />
        <div aria-live="polite">{isSaved && !isChanged && <Notice tone="info">{t('specs.drift.nobodyAnswers.saved')}</Notice>}</div>
      </form>
    </section>
  )
}
