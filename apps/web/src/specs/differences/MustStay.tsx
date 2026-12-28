/**
 * "It is not a difference: the code must stay as it is" (MAP-5, docs/specs/oddities.md#do-not-touch): with the reason, what must stay, and when they
 * are known who relies on it and until when. It becomes a "do not touch" at the lines of the difference.
 */
import { useId } from 'react'
import { OPEN_POINT_LIMITS, type DecideDifferenceBody } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { SPECS_FIELD, SPECS_LABEL } from '../components/specs-styles'
import { tooLong } from '../open-points/dialogs'
import { dueFault, today } from '../open-points/model'

const L = OPEN_POINT_LIMITS
type T = (key: string, values?: Record<string, unknown>) => string

export type MustStay = NonNullable<Extract<DecideDifferenceBody, { answer: 'not_a_difference' }>['mustStay']>
export interface Stays {
  is: boolean
  title: string
  reliedOnBy: string
  until: string
}
export const NOT_SAID: Stays = { is: false, title: '', reliedOnBy: '', until: '' }
type Faults = Partial<Record<'title' | 'reliedOnBy' | 'until', string>>

export function faultsOfStays({ title, reliedOnBy, until }: Stays, t: T): Faults | null {
  const day = dueFault(until, serverNow())
  const faults: Faults = {
    ...(title.trim() === '' ? { title: t('specs.doNotTouch.mark.whatMissing') } : tooLong(title, L.titleChars) ? { title: t('specs.sources.add.tooLong', { max: L.titleChars }) } : {}),
    ...(tooLong(reliedOnBy, L.reliedOnByChars) ? { reliedOnBy: t('specs.sources.add.tooLong', { max: L.reliedOnByChars }) } : {}),
    ...(day ? { until: t(day) } : {}),
  }
  return Object.keys(faults).length > 0 ? faults : null
}

export const bodyOfStays = ({ title, reliedOnBy, until }: Stays): MustStay => ({
  title: title.trim().replace(/\s+/g, ' '),
  ...(reliedOnBy.trim() ? { reliedOnBy: reliedOnBy.trim() } : {}),
  ...(until ? { until } : {}),
})

export function StaysFields({ stays, faults, isLocked, t, onChange }: { stays: Stays; faults: Faults | null; isLocked: boolean; t: T; onChange(next: Partial<Stays>): void }) {
  const id = useId()
  const field = (name: 'title' | 'reliedOnBy' | 'until', label: string, hint?: string) => {
    const fault = faults?.[name]
    const said = [fault ? `${id}-${name}-fault` : '', hint ? `${id}-${name}-hint` : ''].filter(Boolean).join(' ')
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-${name}`} className={SPECS_LABEL}>{label}</label>
        <input
          id={`${id}-${name}`}
          {...(name === 'until' ? { type: 'date', min: today(serverNow()) } : { dir: 'auto', autoComplete: 'off' })}
          value={stays[name]}
          readOnly={isLocked}
          aria-invalid={fault ? true : undefined}
          aria-describedby={said || undefined}
          onChange={(event) => onChange({ [name]: event.target.value })}
          className={SPECS_FIELD}
          data-difference-stays={name}
        />
        {fault && <p id={`${id}-${name}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
        {hint && <p id={`${id}-${name}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      </div>
    )
  }
  return (
    <>
      <label className="flex min-h-9 min-w-0 items-start gap-2 py-1.5 text-label-sm pointer-coarse:min-h-11 pointer-coarse:py-3">
        <input type="checkbox" checked={stays.is} disabled={isLocked} aria-describedby={`${id}-is-hint`} onChange={(event) => onChange({ is: event.target.checked })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-difference-stays="is" />
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{t('specs.differences.not.mustStay')}</span>
          <span id={`${id}-is-hint`} className="text-foreground/70">{t('specs.differences.not.mustStayHint')}</span>
        </span>
      </label>
      {stays.is && (
        <div className="mb-2 flex min-w-0 flex-col gap-3 border-s-2 border-border ps-3" data-difference-stays-fields="">
          {field('title', t('specs.doNotTouch.mark.what'), t('specs.doNotTouch.mark.whatHint'))}
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
            {field('reliedOnBy', t('specs.oddities.reliedOnBy.label'))}
            {field('until', t('specs.oddities.until.keepLabel'))}
          </div>
        </div>
      )}
    </>
  )
}
