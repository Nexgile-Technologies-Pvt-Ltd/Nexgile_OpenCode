/** Small pieces of the pages about judges (QUA-1). */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../layout'
import { FIELD, LABEL } from '../release/parts'
import { judgesProblem } from './words'

export { FIELD, LABEL }
export const BADGE = 'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-label-sm font-medium'

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error, problemOf = judgesProblem }: { error: unknown; problemOf?: typeof judgesProblem }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if (problem.isRefusal) return <Notice><p data-judge-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** `aside`: what stands at the end of the line of the title. */
export function Card({ title, name, heading, aside, children }: { title: ReactNode; name: string; heading?: RefObject<HTMLHeadingElement>; aside?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-judges-part={name}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 id={id} ref={heading} tabIndex={heading && -1} dir="auto" className={`${SECTION_TITLE} min-w-0`}>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A field with its name, and what is wrong with it. */
export function Labelled({ id, label, hint, problem, children }: { id: string; label: string; hint?: string; problem?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </div>
  )
}
/** For the control inside of `Labelled`. */
export const saidOf = (id: string, hint: unknown, problem: string | undefined) => ({ id, 'aria-invalid': problem ? (true as const) : undefined, 'aria-describedby': [hint ? `${id}-hint` : '', problem ? `${id}-problem` : ''].filter(Boolean).join(' ') || undefined })

/** On or off. `isBusy`: it was pressed and has no answer yet, and it keeps the focus. */
export function Switch({ isOn, label, describedBy, isBusy = false, isLocked = false, onChange, name }: { isOn: boolean; label: string; describedBy?: string; isBusy?: boolean; isLocked?: boolean; onChange(on: boolean): void; name: string }) {
  const isStill = isBusy || isLocked
  return (
    <button
      type="button" role="switch" aria-checked={isOn} aria-label={label} aria-describedby={describedBy} aria-disabled={isStill || undefined} aria-busy={isBusy || undefined} data-judge-switch={name}
      onClick={() => { if (!isStill) onChange(!isOn) }}
      className="group -m-2 inline-flex shrink-0 items-center rounded-full p-2 outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-default"
    >
      <span className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors motion-reduce:transition-none ${isOn ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)] bg-foreground/15'} ${isLocked ? 'opacity-60' : ''} ${isBusy ? 'opacity-70' : ''}`}>
        <span aria-hidden="true" className={`inline-block size-3.5 rounded-full bg-background shadow transition-transform motion-reduce:transition-none ${isOn ? 'translate-x-[1.125rem] rtl:-translate-x-[1.125rem]' : 'translate-x-0.5 rtl:-translate-x-0.5'}`} />
      </span>
    </button>
  )
}

/** One of a few, side by side. */
export function Segments<T extends string>({ label, value, options, onChange, name, disabled = false }: { label: string; value: T; options: ReadonlyArray<readonly [value: T, words: ReactNode]>; onChange(value: T): void; name: string; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className="inline-flex min-w-0 max-w-full flex-wrap rounded-lg border border-border bg-background p-0.5" data-segments={name}>
      {options.map(([one, words]) => (
        <button
          key={one} type="button" aria-pressed={one === value} disabled={disabled} onClick={() => { if (one !== value) onChange(one) }} data-segment={one}
          className="min-h-8 rounded-md px-3 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-accent-tint aria-pressed:text-accent disabled:opacity-60"
        >
          {words}
        </button>
      ))}
    </div>
  )
}

/** What a list shows, one of a few. The one that is chosen says so to everybody. */
export function Chips<T extends string>({ label, value, options, onChange, name }: { label: string; value: T; options: ReadonlyArray<readonly [value: T, words: string]>; onChange(value: T): void; name: string }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap gap-2" data-chips={name}>
      {options.map(([one, words]) => (
        <button
          key={one} type="button" aria-pressed={one === value} onClick={() => { if (one !== value) onChange(one) }} data-chip={one}
          className={`inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10 ${one === value ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`}
        >
          {words}
        </button>
      ))}
    </div>
  )
}
