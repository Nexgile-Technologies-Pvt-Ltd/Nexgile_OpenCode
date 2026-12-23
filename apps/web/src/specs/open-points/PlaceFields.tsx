/**
 * IMP-7: the files of an oddity in a form: each with its repository (when the project has more than one), its path and
 * its lines, of which none means the whole file. What the server could not use is said under the place it is about.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FIELD, type Place } from './parts'
import { checkPlace, emptyPlace, isEmptyPlace, mayAddPlace, type PlaceValues } from './places'

/** The names of the project's repositories, the one that is taken without a name first; null while they are read, and when they cannot be. */
export function useRepositoryNames(client: SpecsClient, orgId: string, projectId: string): readonly string[] | null {
  const [names, setNames] = useState<readonly string[] | null>(null)
  useEffect(() => {
    let open = true
    client.call('specs.repositories.list', { params: { orgId, projectId }, query: { limit: 100 } }).then(
      (page) => open && setNames(page.items.map((r) => r.fullName)),
      // the field for the repository is left out: the server takes the project's first one
      () => {},
    )
    return () => {
      open = false
    }
  }, [client, orgId, projectId])
  return names
}

export interface PlaceFieldsProps {
  client: SpecsClient
  at: Place
  projectId: string
  places: readonly PlaceValues[]
  /** Faults are said once somebody tried to send the form. */
  tried: boolean
  busy: boolean
  /** Why the server refused a place, by the place's id. */
  refused: ReadonlyMap<string, string>
  onChange(places: PlaceValues[]): void
}

export function PlaceFields({ client, at, projectId, places, tried, busy, refused, onChange }: PlaceFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const connected = useRepositoryNames(client, at.orgId, projectId)
  const names = connected ?? []
  /** No file can be named; those that were named while a repository was connected can still be taken off. */
  const none = connected?.length === 0
  const shown = none ? places.filter((p) => !isEmptyPlace(p)) : places
  const area = useRef<HTMLFieldSetElement>(null)
  const change = (place: PlaceValues, next: Partial<PlaceValues>) => onChange(places.map((p) => (p.id === place.id ? { ...p, ...next } : p)))
  const focus = (selector: string) => requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(selector)?.focus())
  return (
    <fieldset ref={area} className="flex min-w-0 flex-col gap-3" aria-describedby={`${id}-hint`} data-oddity-places={places.length}>
      <legend className="text-label-sm font-medium">{t('specs.oddities.place.legend')}</legend>
      <p id={`${id}-hint`} className="mt-1 text-label-sm text-foreground/70">{t(none ? 'specs.oddities.place.noRepository' : 'specs.oddities.place.hint')}</p>
      {shown.map((place, i) => {
        const faults = tried ? checkPlace(place) : {}
        const why = refused.get(place.id)
        const said = (field: 'path' | 'lines') => [faults[field] ? `${id}-${place.id}-${field}` : '', why ? `${id}-${place.id}-refused` : ''].filter(Boolean).join(' ') || undefined
        const known = place.repository === '' || names.includes(place.repository)
        return (
          <div key={place.id} role="group" aria-label={t('specs.oddities.place.nth', { n: i + 1 })} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-oddity-place={i + 1}>
            {(names.length > 1 || !known) && (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${place.id}-repository`} className="text-label-sm font-medium">{t('specs.oddities.place.repository')}</label>
                <select id={`${id}-${place.id}-repository`} value={place.repository || names[0]} disabled={busy} onChange={(e) => change(place, { repository: e.target.value })} className={FIELD} data-place-field="repository">
                  {names.map((name) => <option key={name} value={name}>{name}</option>)}
                  {!known && <option value={place.repository}>{place.repository}</option>}
                </select>
              </div>
            )}
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${place.id}-file`} className="text-label-sm font-medium">{t('specs.oddities.place.path')}</label>
                <input id={`${id}-${place.id}-file`} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" value={place.path} disabled={busy} aria-invalid={faults.path || why ? true : undefined} aria-describedby={said('path')} onChange={(e) => change(place, { path: e.target.value })} className={`${FIELD} font-mono`} data-place-field="path" />
                {faults.path && <p id={`${id}-${place.id}-path`} role="alert" className="text-label-sm text-destructive">{t(faults.path.key, faults.path.values)}</p>}
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${place.id}-at`} className="text-label-sm font-medium">{t('specs.oddities.place.lines')}</label>
                <input id={`${id}-${place.id}-at`} type="text" inputMode="text" autoComplete="off" dir="ltr" value={place.lines} disabled={busy} aria-invalid={faults.lines ? true : undefined} aria-describedby={said('lines')} onChange={(e) => change(place, { lines: e.target.value })} className={`${FIELD} font-mono`} data-place-field="lines" />
                {faults.lines && <p id={`${id}-${place.id}-lines`} role="alert" className="text-label-sm text-destructive">{t(faults.lines.key, faults.lines.values)}</p>}
              </div>
            </div>
            {why && <p id={`${id}-${place.id}-refused`} role="alert" className="text-label-sm text-destructive" data-place-refused="">{why}</p>}
            <SecondaryButton
              className="h-8 w-fit px-2 text-label-sm"
              disabled={busy}
              onClick={() => {
                onChange(places.filter((p) => p.id !== place.id))
                focus('[data-place-add]')
              }}
              aria-label={t('specs.oddities.place.removeNth', { n: i + 1 })}
              data-place-remove={i + 1}
            >
              {t('common.remove')}
            </SecondaryButton>
          </div>
        )
      })}
      {!none && mayAddPlace(places) && (
        <SecondaryButton
          className="w-fit gap-1.5"
          disabled={busy}
          onClick={() => {
            onChange([...places, emptyPlace()])
            focus(`[data-oddity-place="${places.length + 1}"] [data-place-field]`)
          }}
          data-place-add=""
        >
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.oddities.place.add')}
        </SecondaryButton>
      )}
    </fieldset>
  )
}

/** What the server said of each place it refused, by the place's id. `sent`: the ids of the places in the order they were sent. */
export function refusedPlaces(refused: ReadonlyArray<{ index: number; key: string }> | undefined, sent: readonly string[], t: (key: string) => string): ReadonlyMap<string, string> {
  return new Map((refused ?? []).flatMap((r) => (sent[r.index] ? [[sent[r.index]!, t(r.key)] as const] : [])))
}
