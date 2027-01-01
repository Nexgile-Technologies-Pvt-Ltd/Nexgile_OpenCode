/** Several things of which somebody chooses some, such as the actions of a system. */
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'

export interface Entry {
  id: string
  title: string
  /** What somebody should know before they tick it. */
  note?: string
}

/**
 * `chosen`: null means all of them. `needed`: these stand there at once, and the rest is folded away: a system has up to two hundred actions, and whoever comes with a release that
 * needs three of them neither reads the others nor walks over each one with the keyboard.
 */
export function TickList({ label, hint, all, chosen, needed = null, set }: { label: string; hint?: string; all: readonly Entry[]; chosen: ReadonlySet<string> | null; needed?: ReadonlySet<string> | null; set(chosen: ReadonlySet<string>): void }) {
  const { t } = useTexts()
  const id = useId()
  const on = chosen ?? new Set(all.map((one) => one.id))
  const isEach = all.every((one) => on.has(one.id))
  const [atOnce, rest] = needed ? [all.filter((one) => needed.has(one.id)), all.filter((one) => !needed.has(one.id))] : [all, []]
  const list = (entries: readonly Entry[]) => (
    <ul className="grid gap-x-4 @md:grid-cols-[repeat(2,minmax(0,1fr))]">
      {entries.map((one) => (
        <li key={one.id}>
          <label className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={on.has(one.id)}
              onChange={({ target: { checked } }) => set(new Set(checked ? [...on, one.id] : [...on].filter((other) => other !== one.id)))}
            />
            <span className="min-w-0 break-words">
              {one.title}
              {one.note && <span className="block text-secondary">{one.note}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
  return (
    <div role="group" aria-labelledby={id} aria-describedby={hint ? `${id}-hint` : undefined} className="@container">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p id={id} className="text-label font-medium">
          {label} <span className="font-normal text-secondary">{t('connect.app.count', { some: all.filter((one) => on.has(one.id)).length, all: all.length })}</span>
        </p>
        <Button aria-label={`${t(isEach ? 'connect.app.none' : 'connect.app.each')}: ${label}`} onClick={() => set(new Set(isEach ? [] : all.map((one) => one.id)))}>
          {t(isEach ? 'connect.app.none' : 'connect.app.each')}
        </Button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
          {hint}
        </p>
      )}
      {atOnce.length > 0 && list(atOnce)}
      {rest.length > 0 && (
        <details>
          <summary className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('connect.app.others', { count: rest.length })}</summary>
          {list(rest)}
        </details>
      )}
    </div>
  )
}
