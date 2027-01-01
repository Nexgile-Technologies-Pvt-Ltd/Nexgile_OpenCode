/**
 * "Required in Jira": the fields that a project there makes mandatory, and where in it the ticket belongs
 * (docs/specs/jira.md, "Fields that your project wants"). It stands above the button that makes the tickets, on the Plan of
 * a spec and on the page of a work item, and shows nothing where the project wants nothing.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { TicketField } from '@nexgile/platform-client'
import { SPECS_LINK } from '../components/specs-styles'
import { FILTER_FROM, fieldKey, onlyFor } from './ticket-fields-model'
import type { TicketFieldsForm } from './use-ticket-fields'
import { useTrackerWords } from './words'
import './ticket-fields.css'

export interface TicketFieldsProps {
  kind: string
  form: TicketFieldsForm
  /** The types that tickets are made of, by which a field is named that not all of them have. */
  types: ReadonlyArray<{ id: string; name: string }>
  disabled: boolean
}

interface ControlProps {
  field: TicketField
  value: readonly string[]
  disabled: boolean
  /** The id of the input, of what is said about it, and whether it is missing. */
  id: string
  about: string | undefined
  missing: boolean
  onSay(value: readonly string[]): void
}

/** Several of the options: a list to tick, with a filter where there are many. */
function Choices({ field, value, disabled, id, onSay }: ControlProps) {
  const { t } = useTrackerWords('')
  const [filter, setFilter] = useState('')
  const wanted = filter.trim().toLowerCase()
  const shown = field.options.filter(option => option.name.toLowerCase().includes(wanted))
  return (
    <>
      {field.options.length >= FILTER_FROM && <input type="search" value={filter} disabled={disabled} onChange={event => setFilter(event.target.value)} placeholder={t('specs.trackers.fields.find')} aria-label={t('specs.trackers.fields.findIn', { name: field.name })} data-ticket-field-find="" />}
      <div className="ticket-choices">
        {shown.map((option, index) => (
          <label key={option.id}>
            <input type="checkbox" id={index === 0 ? id : undefined} checked={value.includes(option.id)} disabled={disabled} onChange={event => onSay(event.target.checked ? [...value, option.id] : value.filter(one => one !== option.id))} />
            <span>{option.name}</span>
          </label>
        ))}
        {shown.length === 0 && <p>{t('specs.trackers.fields.nothingFound')}</p>}
      </div>
    </>
  )
}

const INPUTS: Readonly<Partial<Record<TicketField['kind'], string>>> = { number: 'number', date: 'date' }

function Control(props: ControlProps) {
  const { field, value, disabled, id, about, missing, onSay } = props
  const { t } = useTrackerWords('')
  const said = { id, disabled, 'aria-required': field.required, 'aria-invalid': missing || undefined, 'aria-describedby': about } as const
  if (field.kind === 'choice' || field.kind === 'person') {
    return (
      <select {...said} value={value[0] ?? ''} onChange={event => onSay(event.target.value ? [event.target.value] : [])}>
        <option value="">{t(field.required ? 'specs.trackers.fields.choose' : 'specs.trackers.fields.leave')}</option>
        {field.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    )
  }
  if (field.kind === 'choices') return <Choices {...props} />
  return <input {...said} type={INPUTS[field.kind] ?? 'text'} {...(field.kind === 'number' ? { step: 'any' } : {})} value={value.join(', ')} maxLength={2_000} autoComplete="off" onChange={event => onSay(event.target.value ? [event.target.value] : [])} />
}

function Field({ field, kind, form, types, disabled }: TicketFieldsProps & { field: TicketField }) {
  const { t } = useTrackerWords(kind)
  const id = useId()
  const missing = form.isMissing(field)
  const only = onlyFor(field, types)
  const hints = [only.length > 0 && t('specs.trackers.fields.onlyFor', { types: only.join(', ') }), field.kind === 'words' && t('specs.trackers.fields.wordsHint')].filter(one => one !== false)
  const about = [hints.length > 0 && `${id}-hint`, missing && `${id}-missing`].filter(Boolean).join(' ') || undefined
  const group = field.kind === 'choices'
  const Box = group ? 'fieldset' : 'div'
  const Name = group ? 'legend' : 'label'
  return (
    <Box className="ticket-field" {...(group && about ? { 'aria-describedby': about } : {})} data-ticket-field={field.id} data-missing={missing || undefined}>
      <Name {...(group ? {} : { htmlFor: id })}>{field.name}</Name>
      {hints.length > 0 && <small id={`${id}-hint`}>{hints.join(' ')}</small>}
      <Control field={field} value={form.value(field)} disabled={disabled} id={id} about={about} missing={missing} onSay={value => form.say(field, value)} />
      {missing && <p id={`${id}-missing`} className="ticket-field-missing">{t('specs.trackers.fields.missing')}</p>}
    </Box>
  )
}

export function TicketFieldsForm(props: TicketFieldsProps) {
  const { kind, form } = props
  const { t } = useTrackerWords(kind)
  const box = useRef<HTMLDivElement>(null)
  const title = useId()
  useEffect(() => {
    if (form.refused > 0) box.current?.querySelector<HTMLElement>('[data-missing] :is(input, select)')?.focus()
  }, [form.refused])
  const wanted = form.fields.filter(field => field.required && field.kind !== 'other')
  const other = form.fields.filter(field => field.kind === 'other')
  const more = form.fields.filter(field => !field.required && field.kind !== 'other')
  const those = more.map(fieldKey).join(' ')
  // open at first where something was said the last time; then it is as the person leaves it
  const open = useMemo(() => more.some(field => field.value.length > 0), [those])
  return (
    <div className="ticket-fields" ref={box} data-ticket-fields={form.state}>
      <div role="status">{form.state === 'reading' && <p className="ticket-fields-reading" data-answer-waits="">{t('specs.trackers.fields.reading')}</p>}</div>
      {form.state === 'failed' && <p>{t('specs.trackers.fields.failed')} <button type="button" className={SPECS_LINK} onClick={form.again}>{t('specs.trackers.fields.again')}</button></p>}
      {(wanted.length > 0 || other.length > 0) && (
        <div role="group" aria-labelledby={title}>
          <h3 id={title}>{t('specs.trackers.fields.title')}</h3>
          {wanted.map(field => <Field key={fieldKey(field)} {...props} field={field} />)}
          {other.map(field => <p key={fieldKey(field)} className="ticket-field-other" data-ticket-field-other={field.id}>{t('specs.trackers.fields.other', { name: field.name })}</p>)}
        </div>
      )}
      {more.length > 0 && (
        <details key={those} open={open} data-ticket-fields-more={more.length}>
          <summary>{t('specs.trackers.fields.more', { names: more.map(field => field.name).join(', ') })}</summary>
          <div>{more.map(field => <Field key={fieldKey(field)} {...props} field={field} />)}</div>
        </details>
      )}
    </div>
  )
}
