/** One of a few things as buttons side by side: what holds (`Segments`), and what a list shows (`Chips`). The one that is chosen says so to everybody. */
import type { ReactNode } from 'react'

/** One of a few, side by side. */
export function Segments<T extends string>({ label, value, options, onChange, name, disabled = false }: { label: string; value: T; options: ReadonlyArray<readonly [value: T, words: ReactNode]>; onChange(value: T): void; name: string; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className="inline-flex min-w-0 max-w-full flex-wrap rounded-lg border border-border bg-background p-0.5" data-segments={name}>
      {options.map(([one, words]) => (
        <button
          key={one} type="button" aria-pressed={one === value} disabled={disabled} onClick={() => { if (one !== value) onChange(one) }} data-segment={one}
          className="min-h-8 rounded-md px-3 max-sm:min-h-10 pointer-coarse:min-h-10 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-accent-tint aria-pressed:text-accent disabled:opacity-60"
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
