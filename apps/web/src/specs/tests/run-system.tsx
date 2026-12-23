/**
 * RUL-8: which system a run tests. The new one is what is being built, the old one is what runs today (its results say
 * whether a recovered rule is right, and never count as passed for the new one), and another one has a name.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { RULE_TEST_LIMITS, TEST_SYSTEMS, type TestRun, type TestSystem } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { faultOf, type CaseFault } from './model'
import { FIELD, FieldFault, LABEL } from './parts'

export const SYSTEM_KEYS: Readonly<Record<TestSystem, string>> = {
  new: 'specs.tests.system.new',
  old: 'specs.tests.system.old',
  other: 'specs.tests.system.other',
}

/** The system as the dialogs hold it: '' while nobody said which one. */
export interface SystemValues {
  system: TestSystem | ''
  systemName: string
}

export const NO_SYSTEM: SystemValues = { system: '', systemName: '' }

export const systemOf = (run: Pick<TestRun, 'system' | 'systemName'>): SystemValues => ({ system: run.system ?? '', systemName: run.systemName ?? '' })

/** What a create or an update sends of it: nothing while nobody said, and a name with another system only. */
export function systemBody(v: SystemValues): { system?: TestSystem; systemName?: string } {
  if (!v.system) return {}
  return { system: v.system, ...(v.system === 'other' ? { systemName: v.systemName.trim() } : {}) }
}

/** The dialog says another system than the run has. */
export function systemChanged(run: Pick<TestRun, 'system' | 'systemName'>, v: SystemValues): boolean {
  return v.system !== (run.system ?? '') || (v.system === 'other' && v.systemName.trim() !== (run.systemName ?? ''))
}

/** The words for a run's system; null while nobody said which one. */
export function systemWords(t: TFunction, system: TestSystem | null, name: string | null): string | null {
  if (!system) return null
  return system === 'other' ? (name ?? t(SYSTEM_KEYS.other)) : t(SYSTEM_KEYS[system])
}

/** A run's system beside its name in a list. */
export function SystemTag({ system, name }: { system: TestSystem | null; name: string | null }) {
  const { t } = useTranslation()
  const words = systemWords(t, system, name)
  if (!words) return null
  return (
    <span className="inline-flex max-w-full min-w-0 rounded-md border border-border px-1.5 text-label-sm text-foreground/80" data-run-system={system}>
      <span className="min-w-0 break-words" {...nameProps(words, 100)} />
    </span>
  )
}

/** **Which system** of the run dialogs. A run that has one keeps one: "not said" is offered only while it has none. */
export function SystemFields({ values, saved, faults, busy, onChange }: { values: SystemValues; saved: TestSystem | null; faults: readonly CaseFault[]; busy: boolean; onChange(next: SystemValues): void }) {
  const { t } = useTranslation()
  const id = useId()
  const nameFault = faultOf(faults, 'systemName')
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-run-system-fields="">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-system`} className={LABEL}>{t('specs.tests.system.label')}</label>
        <select id={`${id}-system`} className={FIELD} value={values.system} disabled={busy} aria-describedby={`${id}-hint`} onChange={(event) => onChange({ ...values, system: event.target.value as SystemValues['system'] })} data-run-system-input="">
          {saved === null && <option value="">{t('specs.tests.system.unset')}</option>}
          {TEST_SYSTEMS.map((s) => <option key={s} value={s}>{t(SYSTEM_KEYS[s])}</option>)}
        </select>
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.system.hint')}</p>
      </div>
      {values.system === 'other' && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-name`} className={LABEL}>{t('specs.tests.system.name')}</label>
          <input
            id={`${id}-name`}
            autoComplete="off"
            className={`${FIELD} h-9 ${nameFault ? 'border-destructive' : ''}`}
            value={values.systemName}
            disabled={busy}
            maxLength={RULE_TEST_LIMITS.systemNameChars + 50}
            aria-invalid={nameFault ? true : undefined}
            aria-describedby={nameFault ? `${id}-name-fault` : undefined}
            onChange={(event) => onChange({ ...values, systemName: event.target.value })}
            data-run-system-name=""
          />
          <FieldFault id={`${id}-name-fault`} fault={nameFault} />
        </div>
      )}
    </div>
  )
}
