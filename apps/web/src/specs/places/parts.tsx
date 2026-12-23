/** RPL-7: a list of places to choose one from, or several, wherever a page asks for places. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Place } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { placeName } from './model'

/** Names a sentence has; the others are a number. */
const NAMED = 10
export const shortList = (names: readonly string[], t: (key: string, values: Record<string, unknown>) => string): string =>
  formatList([...names.slice(0, NAMED), ...(names.length > NAMED ? [t('specs.places.step.more', { count: names.length - NAMED, formatted: formatNumber(names.length - NAMED) })] : [])])

/** The places by their group, in the order of the list; each with its number among all of them, from 1. */
function byGroup<P extends Place>(places: readonly P[]): Array<{ group: string | null; places: Array<{ place: P; number: number }> }> {
  const out: Array<{ group: string | null; places: Array<{ place: P; number: number }> }> = []
  places.forEach((place, n) => {
    const last = out.at(-1)
    const one = { place, number: n + 1 }
    if (last && last.group === place.group) last.places.push(one)
    else out.push({ group: place.group, places: [one] })
  })
  return out
}

/** The options of a select, under the names of their groups. */
export function PlaceOptions({ places }: { places: readonly Place[] }) {
  const { t } = useTranslation()
  const groups = byGroup(places)
  const options = (g: (typeof groups)[number]) => g.places.map(({ place, number }) => <option key={place.id} value={place.id}>{placeName(place, number, t)}</option>)
  if (groups.every((g) => g.group === null)) return <>{groups.flatMap(options)}</>
  return <>{groups.map((g) => <optgroup key={g.group ?? ''} label={g.group ?? t('specs.places.group.none')}>{options(g)}</optgroup>)}</>
}

/** Places to tick, a whole group at once. */
export function PlaceChecks({ legend, hint, places, chosen, busy, onChange }: { legend: string; hint: string; places: readonly Place[]; chosen: ReadonlySet<string>; busy: boolean; onChange(next: ReadonlySet<string>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const put = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen)
    for (const p of ids) if (on) next.add(p)
    else next.delete(p)
    onChange(next)
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-hint`}>
      <legend className="text-label-sm font-medium">{legend}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
      <div className="flex max-h-52 min-w-0 flex-col gap-2 overflow-y-auto rounded-md border border-border p-2" data-place-checks={chosen.size}>
        {byGroup(places).map((g) => {
          const ids = g.places.map((p) => p.place.id)
          const ticked = ids.filter((p) => chosen.has(p)).length
          return (
            <div key={g.group ?? ''} className="flex min-w-0 flex-col gap-0.5">
              {g.group !== null && (
                <label className="flex min-w-0 items-start gap-2 rounded px-1 py-0.5 text-label-sm font-medium hover:bg-foreground/5">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked === ids.length} ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < ids.length }} disabled={busy} onChange={(event) => put(ids, event.target.checked)} data-place-check-group="" />
                  <span className="min-w-0 wrap-anywhere" {...nameProps(g.group, 200)} />
                </label>
              )}
              {g.places.map(({ place, number }) => (
                <label key={place.id} className={`flex min-w-0 items-start gap-2 rounded px-1 py-0.5 text-label-sm hover:bg-foreground/5 ${g.group === null ? '' : 'ms-5'}`}>
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.has(place.id)} disabled={busy} onChange={(event) => put([place.id], event.target.checked)} data-place-check={place.id} />
                  <span className="min-w-0 wrap-anywhere" {...nameProps(placeName(place, number, t), 200)} />
                </label>
              ))}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}
