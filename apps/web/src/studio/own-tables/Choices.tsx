/** Several things of which a person chooses any number, with what it means when none is chosen. */
import { Notice } from '../../pages/page-parts'

export interface ChoicesProps {
  id: string
  name: string
  title: string
  about: string | null
  items: ReadonlyArray<{ id: string; words: string; /** Why it is chosen in any case. */ fixed?: string; /** What else there is to know about it. */ note?: string }>
  chosen: ReadonlySet<string>
  /** What it means when nothing is chosen. */
  nobody: string
  disabled: boolean
  onChange(chosen: ReadonlySet<string>): void
}
export function Choices({ id, name, title, about, items, chosen, nobody, disabled, onChange }: ChoicesProps) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={about === null ? undefined : `${id}-about`} data-choices={name}>
      {/* a legend stands outside of the gaps of its group */}
      <legend className="mb-2 text-label font-semibold">{title}</legend>
      {about !== null && <p id={`${id}-about`} className="text-label-sm text-secondary">{about}</p>}
      {items.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
          {items.map(({ id: one, words, fixed, note }) => (
            <label key={one} className="flex min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox" checked={chosen.has(one)} disabled={disabled || fixed !== undefined} className="mt-0.5 size-4 shrink-0 accent-accent" data-choice={one}
                onChange={({ target }) => { const next = new Set(chosen); if (target.checked) next.add(one); else next.delete(one); onChange(next) }}
              />
              <span className="min-w-0"><span dir="auto" className="wrap-anywhere">{words}</span>{fixed !== undefined && <span className="text-secondary">{`, ${fixed}`}</span>}{note !== undefined && <span className="block text-secondary wrap-anywhere">{note}</span>}</span>
            </label>
          ))}
        </div>
      )}
      {items.length > 0 && chosen.size === 0 && <Notice tone="info"><span data-nobody={name}>{nobody}</span></Notice>}
    </fieldset>
  )
}
