/** What the pages of one copied project share (JSY-1.2, JSY-2): a section, a row with a name, facts and a choice, and a choice whose answers are all in sight. */
import { useId, type ReactNode } from 'react'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import './sync.css'

export function Section({ name, title, help, children }: { name: string; title: string; help?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-mapping-section={name}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id} className="text-label font-semibold">{title}</h3>
        {help && <p className="text-label-sm text-foreground/70">{help}</p>}
      </div>
      {children}
    </section>
  )
}

export function Row({ id, name, facts, children }: { id: string; name: string; facts: ReadonlyArray<string | null>; children: ReactNode }) {
  const said = facts.filter((fact) => fact !== null)
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 text-label-sm" data-mapping-row={id}>
      <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
        <span className="font-medium wrap-anywhere">{name}</span>
        {said.length > 0 && <span className="flex flex-wrap gap-x-3 text-caption text-foreground/70">{said.map((fact) => <span key={fact}>{fact}</span>)}</span>}
      </span>
      <span className="flex min-w-0 max-w-full basis-full @lg:basis-auto">{children}</span>
    </li>
  )
}

export function Choice<T extends string>({ label, value, options, disabled, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [value: T, label: string]>; disabled: boolean; onChange(value: T): void }) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className="sync-choice" data-choice-value={value}>
      {options.map(([option, words]) => (
        <label key={option}>
          <input type="radio" name={name} value={option} checked={option === value} disabled={disabled} onChange={() => onChange(option)} />
          <span className="wrap-anywhere">{words}</span>
        </label>
      ))}
    </div>
  )
}
