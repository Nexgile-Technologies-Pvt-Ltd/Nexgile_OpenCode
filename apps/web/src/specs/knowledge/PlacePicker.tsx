/**
 * One place out of many (SRC-4.2, #902): a search field over a list of radio buttons, so the arrow keys, Tab and a screen
 * reader work as in every group of answers. At most `SHOWN_PLACES` are in the list; the words above it say how many there
 * are and are read out when they change. A place that cannot be chosen says why. Enter in the field takes the only one.
 *
 * Names come from the document system: they are shown as text, never as HTML.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePlace } from '@nexgile/platform-client'
import { TextField } from '../../pages/page-parts'
import { reasonKey, SHOWN_PLACES } from './choose-model'

export interface PlacePickerProps {
  /** The field's id, which the form's list of problems leads to. */
  id: string
  /** `data-place-picker`, for the tests. */
  name: string
  legend: string
  label: string
  hint: string
  typed: string
  places: readonly KnowledgePlace[]
  chosen: KnowledgePlace | null
  /** What the list is: how many, or that it is being read. */
  status: string
  error: string | null
  busy: boolean
  onType(text: string): void
  onChoose(place: KnowledgePlace): void
  /** Under the list: a failed call, or a button that goes on. */
  children?: ReactNode
}

export function PlacePicker({ id, name, legend, label, hint, typed, places, chosen, status, error, busy, onType, onChoose, children }: PlacePickerProps) {
  const { t } = useTranslation()
  const group = useId()
  const shown = places.slice(0, SHOWN_PLACES)
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} data-place-picker={name}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      <TextField
        id={id}
        type="search"
        autoComplete="off"
        spellCheck={false}
        maxLength={2000}
        label={label}
        hint={hint}
        error={error}
        value={typed}
        onChange={(event) => onType(event.target.value)}
        onKeyDown={(event) => {
          // Enter in a field sends the form
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (places.length === 1 && !places[0]!.reason) onChoose(places[0]!)
        }}
      />
      <p role="status" className="text-label-sm text-foreground/70" data-place-status="">
        {status}
      </p>
      {shown.length > 0 && (
        <ul className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border">
          {shown.map((place) => (
            <li key={place.id} className="flex min-w-0 items-start gap-2 px-3 py-2 text-label-sm">
              <input
                type="radio"
                id={`${group}-${place.id}`}
                name={group}
                checked={chosen?.id === place.id}
                disabled={place.reason !== null}
                aria-describedby={place.reason ? `${group}-${place.id}-why` : undefined}
                onChange={() => onChoose(place)}
                className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
                data-place={place.id}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <label htmlFor={`${group}-${place.id}`} className={`min-w-0 wrap-anywhere ${place.reason ? 'text-foreground/70' : 'cursor-pointer'}`}>
                  {place.name}
                  {place.kind === 'space' && place.name !== place.id && <span className="text-foreground/70"> ({place.id})</span>}
                </label>
                {place.reason && (
                  <span id={`${group}-${place.id}-why`} data-place-reason={place.reason}>
                    {t(reasonKey(place.kind, place.reason))}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {children}
      {chosen && (
        <p className="text-label-sm wrap-anywhere" data-place-chosen={chosen.id}>
          {t('specs.knowledge.choose.chosen', { place: chosen.name })}
        </p>
      )}
    </fieldset>
  )
}
