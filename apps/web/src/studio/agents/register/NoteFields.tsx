/** The fields in which a person writes notes about agents (BLD-3), one for each note, in the way of its kind. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_VALUES_LIMITS as V, type Member, type StudioField, type StudioNoteValue } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { TextField } from '../../../pages/page-parts'
import { PersonInput, type PeopleLoad } from '../../../specs/components/PersonPicker'
import { FIELD, LABEL } from '../../release/parts'

/** What the field of a note has to know: a fixed one, or one of an agent alone. */
export interface NoteDef extends Pick<StudioField, 'name' | 'kind' | 'choices' | 'several' | 'isRequired'> {
  /** The id of the field, or the name of the note: what the service calls it. */
  note: string
}
type Person = Pick<Member, 'userId' | 'displayName' | 'email'>
export interface NoteDraft {
  values: readonly string[]
  person: Person | null
}
export const EMPTY_DRAFT: NoteDraft = { values: [], person: null }

export const draftOf = (value: Pick<StudioNoteValue, 'values' | 'person'> | null): NoteDraft => ({ values: value?.values ?? [], person: value?.person ? { userId: value.person.id, displayName: value.person.name, email: '' } : null })
/** The values as they go to the service. Empty: nothing stands there. */
export function valuesIn({ kind }: Pick<NoteDef, 'kind'>, { values, person }: NoteDraft): string[] {
  if (kind === 'person') return person ? [person.userId] : []
  return values.map((value) => value.trim()).filter((value) => value !== '')
}

const NOBODY_LEFT_OUT: ReadonlySet<string> = new Set()

export interface NoteFieldProps {
  def: NoteDef
  draft: NoteDraft
  onChange(next: NoteDraft): void
  people: PeopleLoad
  disabled: boolean
  /** What is wrong with it, as words. */
  wrong: string | null
  autoFocus?: boolean
}

export function NoteField({ def: { name, kind, choices, several, isRequired }, draft, onChange, people, disabled, wrong, autoFocus = false }: NoteFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const label = isRequired ? t('studio.registry.value.mustBe', { name: written(name) }) : written(name)
  const said = wrong && <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive" data-value-wrong="">{wrong}</p>
  const by = wrong ? `${id}-wrong` : undefined
  const [value = ''] = draft.values
  const set = (values: readonly string[]) => onChange({ ...draft, values })

  if (kind === 'person') {
    return (
      <div className="flex min-w-0 flex-col gap-1" data-value-field={kind}>
        <PersonInput people={people as PeopleLoad<Person>} exclude={NOBODY_LEFT_OUT} busy={disabled} label={label} value={draft.person} onChange={(person) => onChange({ ...draft, person })} problem={wrong ?? undefined} />
      </div>
    )
  }
  if (kind === 'choice' && several) {
    // A choice that was taken out while an agent has it stays here, until somebody lets it go
    const all = [...choices, ...draft.values.filter((one) => !choices.includes(one))]
    return (
      <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled} aria-describedby={by} data-value-field={kind}>
        <legend dir="auto" className={`${LABEL} mb-1 wrap-anywhere`}>{label}</legend>
        <div className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-lg border border-border px-3 py-1">
          {all.map((choice, index) => (
            <label key={choice} className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm max-sm:min-h-10">
              <input type="checkbox" autoFocus={autoFocus && index === 0} checked={draft.values.includes(choice)} onChange={({ target }) => set(target.checked ? [...draft.values, choice] : draft.values.filter((one) => one !== choice))} className="size-4 shrink-0" data-value-choice={choice} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{written(choice)}</span>
              {!choices.includes(choice) && <span className="text-secondary">{t('studio.registry.value.goneChoice')}</span>}
            </label>
          ))}
        </div>
        {said}
      </fieldset>
    )
  }
  if (kind === 'choice') {
    return (
      <div className="flex min-w-0 flex-col gap-1" data-value-field={kind}>
        <label htmlFor={id} dir="auto" className={`${LABEL} wrap-anywhere`}>{label}</label>
        <select id={id} autoFocus={autoFocus} value={value} disabled={disabled} aria-invalid={wrong !== null || undefined} aria-describedby={by} onChange={({ target }) => set([target.value])} className={`${FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-value-input="">
          <option value="">{t('studio.registry.value.nothing')}</option>
          {choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
          {value !== '' && !choices.includes(value) && <option value={value}>{t('studio.registry.value.goneOption', { choice: value })}</option>}
        </select>
        {said}
      </div>
    )
  }
  if (kind === 'text') {
    return (
      <div className="flex min-w-0 flex-col gap-1" data-value-field={kind}>
        <label htmlFor={id} dir="auto" className={`${LABEL} wrap-anywhere`}>{label}</label>
        <textarea
          id={id} rows={value.length > 200 ? 8 : 3} dir="auto" autoFocus={autoFocus} value={value} disabled={disabled} aria-invalid={wrong !== null || undefined} aria-describedby={[`${id}-left`, by].filter(Boolean).join(' ')}
          onChange={({ target }) => set([target.value])} className={`${FIELD} w-full py-1.5 text-label-sm`} data-value-input=""
        />
        <p id={`${id}-left`} className={`text-label-sm ${[...value.trim()].length > V.text ? 'text-destructive' : 'text-secondary'}`}>{t('studio.registry.value.length', { number: formatNumber([...value.trim()].length), max: formatNumber(V.text) })}</p>
        {said}
      </div>
    )
  }
  return (
    <div data-value-field={kind} className="min-w-0">
      <TextField
        id={id} label={label} type={kind === 'day' && (value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value)) ? 'date' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined} hint={kind === 'number' ? t('studio.registry.value.numberHint') : undefined} value={value} autoFocus={autoFocus} autoComplete="off"
        maxLength={kind === 'number' ? 40 : undefined} disabled={disabled} error={wrong} onChange={({ target }) => set([target.value])} data-value-input=""
      />
    </div>
  )
}
