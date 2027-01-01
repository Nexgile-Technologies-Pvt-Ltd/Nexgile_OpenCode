import type { ReactNode } from 'react'

/** One thing of a project that is on or off, saved with the press. */
export function SettingSwitch({ id, mark, on, label, hint, disabled, onChange, note }: { id: string; /** What tests know the button by. */ mark: Readonly<Record<`data-${string}`, string>>; on: boolean; label: string; hint: string; disabled: boolean; onChange(on: boolean): void; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          onClick={() => onChange(!on)}
          {...mark}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${on ? 'translate-x-4 bg-background' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
        </button>
        <span id={`${id}-label`} className="text-label-sm font-medium">{label}</span>
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
      {note && <p className="text-label-sm text-foreground/70">{note}</p>}
    </div>
  )
}
