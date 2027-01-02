/** Changing an entry (ONT-6): its single values in a form, or all of it as the text of its file. What is saved is a draft of this person. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { bytesOfDraft, unreadableBecause, valueOfFile } from '@nexgile/agent-spec/files'
import type { StudioAsked } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { hasPlace, placeWords, valueGroups, withNewValues, type EntryValue, type NewValue, type UnsavedChange, type ValuePath } from './change-values'
import { fieldLabel } from './entry-words'
import type { MapCalls } from './map-calls'
import type { MapEntry } from './map-entry'
import { useMapText } from './map-text'
import { FIELD, LABEL } from './parts'
import { AskedForm, drawnFields } from './questions/AskedForm'
import { cleaned } from './questions/form-parts'

type Content = Readonly<Record<string, unknown>>

/** A group with more values than this is folded in. */
const SHORT_GROUP = 12
const LONG_TEXT = 60
/** The form of a table is as long as the table has columns, so its buttons stay at the edge of the window, where that is high enough. What gets the focus never ends up behind them. */
const KEPT_IN_SIGHT = '[@media(min-height:40rem)]:sticky [@media(min-height:40rem)]:bottom-0 z-10 -mx-1 border-t border-border bg-background px-1 py-3'
const CLEAR_OF_IT = '[&_:is(input,select,textarea,button,summary)]:scroll-mb-24'

export interface ChangeFormProps {
  entry: MapEntry
  busy: boolean
  /** What the person wrote before and did not save. */
  first?: UnsavedChange | null
  /** The field that the person came for, which gets the focus. */
  about?: { field: string | null } | null
  /** The tables and numbers beside it, for the forms of a table that agents may ask and of a number. Missing while that part of Studio is off. */
  asked?: StudioAsked | null
  calls?: Pick<MapCalls, 'get'>
  /** The entry says something else than when they wrote it. */
  isOlder?: boolean
  /** What stands in the form and not in the entry. Null: nothing. */
  onWrite?(change: UnsavedChange | null): void
  /** `approve`: the person also approves what they wrote. */
  onSave(content: Record<string, unknown>, approve: boolean): void
  onCancel(): void
}

/** Also a part of the id of the field, where a space would make two ids of it. */
const keyOf = (path: ValuePath) => path.map((name) => encodeURIComponent(String(name).toWellFormed())).join('/')
const withoutRule = ({ rule: _rule, by: _by, owner: _owner, owner_of_rule: _isOfRule, ...said }: Content): Content => said
const NOTHING: UnsavedChange = { whole: null, values: [], text: null }

export function ChangeForm({ entry, busy, first, about = null, asked, calls, isOlder = false, onWrite, onSave, onCancel }: ChangeFormProps) {
  const t = useMapText()
  const id = useId()
  const fits = (one: NewValue) => hasPlace(first?.whole ?? entry.content, one)
  const [{ whole, values: written, text }, setWritten] = useState<UnsavedChange>(() => (first ? { ...first, values: first.values.filter(fits) } : NOTHING))
  const [leftOut] = useState(() => first?.values.filter((one) => !fits(one)) ?? [])
  const { content, wrong } = useMemo(() => withNewValues(whole ?? entry.content, written), [whole, entry.content, written])
  const [problems, setProblems] = useState<string[]>([])
  const hasForm = asked !== undefined && calls !== undefined
  const isVariant = entry.kind === 'variant'
  /** For whom a variant holds, and what it is called, is a decision about the table. */
  const isAll = entry.decides === 'all'
  const drawn = drawnFields(entry.kind, content, hasForm)
  const groups = useMemo(() => valueGroups(entry.kind, content), [entry.kind, content]).filter(({ field }) => !drawn.has(field) && (isAll || field !== 'values'))
  /** Only its ending counts here: how the text is written. */
  const file = entry.file ?? `${entry.kind}.yaml`

  const form = useRef<HTMLFormElement>(null)
  const isText = text !== null
  // A form that is there again with its entry leaves the focus to the entry. One that the person opens gets it
  const shownAs = useRef(first ? isText : null)
  useEffect(() => {
    if (shownAs.current === isText) return
    shownAs.current = isText
    form.current?.querySelector<HTMLElement>('input, textarea')?.focus()
  }, [isText])

  useEffect(() => {
    if (about === null || form.current === null) return
    const { field } = about
    const [name, column] = field?.split('.') ?? []
    const places = [...form.current.querySelectorAll<HTMLElement>('[data-change-column], [data-change-group], [data-change-value]')]
    const place = places.find(({ dataset }) => name === 'fields' && column !== undefined && dataset.changeColumn === column)
      ?? places.find(({ dataset }) => name !== undefined && (dataset.changeGroup === name || dataset.changeValue?.split('.')[0] === name))
    if (place instanceof HTMLDetailsElement) place.open = true
    // a field that is not there yet can only be written as text, and the way to that stands below the others
    const input = place?.matches('input, textarea, select') ? place : place?.querySelector<HTMLElement>('[data-answer-here]') ?? place?.querySelector<HTMLElement>('input, textarea, select') ?? form.current.querySelector<HTMLElement>(field === null ? 'input, textarea' : '[data-change-as-text], textarea')
    input?.focus()
    input?.scrollIntoView({ block: 'center' })
  }, [about])

  /** Of a variant, which rule it belongs to, which field chooses it and who approves it stands in the rule, so that is no text to change here. */
  const textOf = (one: Content) => new TextDecoder().decode(bytesOfDraft(file, isVariant ? withoutRule(one) : one))
  const write = (next: UnsavedChange) => {
    setWritten(next)
    if (!onWrite) return
    const made = withNewValues(next.whole ?? entry.content, next.values)
    const isAsBefore = next.text !== null ? next.text === textOf(entry.content) : made.wrong.length === 0 && JSON.stringify(made.content) === JSON.stringify(entry.content)
    onWrite(isAsBefore ? null : next)
  }
  const change = (path: ValuePath, value: string | boolean) => {
    const others = written.filter((one) => keyOf(one.path) !== keyOf(path))
    write({ whole, text, values: [...others, { path, place: placeWords(whole ?? entry.content, path), value }] })
  }
  const asText = () => {
    write({ whole: null, values: [], text: textOf(content) })
    setProblems([])
  }
  const read = (): Content | null => {
    if (text === null) return content
    const bytes = new TextEncoder().encode(text)
    const found = unreadableBecause(file, bytes).map(({ message, line }) => (line === undefined ? message : t('studio.map.change.line', { line, message })))
    const value = found.length > 0 ? undefined : valueOfFile(file, bytes)
    if (found.length === 0 && (typeof value !== 'object' || value === null || Array.isArray(value))) found.push(t('studio.map.change.noFields'))
    setProblems(found)
    if (found.length > 0) return null
    const { source: _source, state: _state, approved: _approved, ...fields } = value as Record<string, unknown>
    const { rule, by, owner, owner_of_rule: isOfRule } = entry.content
    return { ...fields, id: entry.id, ...(isVariant && { rule, by, ...(owner !== undefined && { owner }), ...(isOfRule !== undefined && { owner_of_rule: isOfRule }) }) }
  }
  const asForm = () => {
    const next = read()
    if (next) write({ whole: next, values: [], text: null })
  }
  const save = (approve: boolean) => {
    // "Save and approve" does not send the form, which would ask by itself
    if (saysHalfDate(form.current)) return
    if (wrong.length > 0) return document.getElementById(`${id}-${keyOf(wrong[0]!)}`)?.focus()
    // a form of its own says beside the field what is wrong there
    const notRight = hasForm && text === null ? form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') : null
    if (notRight) return notRight.focus()
    const next = read()
    if (next) onSave(hasForm && text === null ? cleaned(next) : { ...next }, approve)
  }

  const input = (path: ValuePath, value: EntryValue['value'], label: string, more: { type?: 'date'; hint?: string; long?: boolean } = {}) => {
    const key = keyOf(path)
    const fieldId = `${id}-${key}`
    const isWrong = wrong.some((one) => keyOf(one) === key)
    const typed = written.find((one) => keyOf(one.path) === key)?.value
    const shown = typeof typed === 'string' ? typed : value === null ? '' : String(value)
    const described = [isWrong ? `${fieldId}-wrong` : '', more.hint ? `${fieldId}-hint` : ''].filter(Boolean).join(' ') || undefined
    const common = { id: fieldId, 'aria-describedby': described, 'aria-invalid': isWrong || undefined, dir: 'auto' as const, disabled: busy, 'data-change-value': path.join('.') }
    return (
      <div key={key} className="flex min-w-0 flex-col gap-1">
        <label htmlFor={fieldId} className={`${LABEL} wrap-anywhere`}>{label}</label>
        {typeof value === 'boolean' ? (
          <select {...common} value={String(value)} onChange={(event) => change(path, event.target.value === 'true')} className={`${FIELD} h-9 w-full`}>
            <option value="true">{t('studio.changes.value.yes')}</option>
            <option value="false">{t('studio.changes.value.no')}</option>
          </select>
        ) : more.long || shown.length > LONG_TEXT || shown.includes('\n') ? (
          <textarea {...common} value={shown} rows={Math.min(6, Math.max(2, Math.ceil(shown.length / 50)))} onChange={(event) => change(path, event.target.value)} className={`${FIELD} py-1.5`} />
        ) : (
          <input {...common} type={more.type ?? 'text'} inputMode={typeof value === 'number' ? 'numeric' : undefined} value={shown} onChange={(event) => change(path, event.target.value)} className={`${FIELD} h-9 w-full`} />
        )}
        {more.hint && <p id={`${fieldId}-hint`} className="text-label-sm text-secondary">{more.hint}</p>}
        {isWrong && <p id={`${fieldId}-wrong`} className="text-label-sm text-destructive">{t('studio.map.change.wholeNumber')}</p>}
      </div>
    )
  }

  const valid = content.valid as { from?: unknown; until?: unknown } | undefined
  const day = (value: unknown) => (typeof value === 'string' ? value : '')
  return (
    <form
      ref={form}
      onSubmit={(event) => { event.preventDefault(); save(false) }}
      aria-label={t('studio.map.change.title')}
      className={`flex min-w-0 flex-col gap-4 ${drawn.size > 0 ? CLEAR_OF_IT : ''}`}
      data-change-entry={text === null ? 'form' : 'text'}
    >
      {isOlder && (
        <Notice tone="info">
          <p data-written-before="">{t(text === null && whole === null ? 'studio.map.decide.older' : 'studio.map.change.olderText')}</p>
          {leftOut.length > 0 && <p data-left-out="">{t('studio.map.change.leftOut', { places: leftOut.map(({ path, place }) => [fieldLabel(t, entry.kind, String(path[0])), place].filter(Boolean).join(', ')).join('; ') })}</p>}
        </Notice>
      )}
      {text === null ? (
        <>
          {isAll && input(['title'], typeof content.title === 'string' ? content.title : '', t('studio.map.field.title'))}
          {!isVariant && input(['description'], typeof content.description === 'string' ? content.description : '', t('studio.map.field.description'), { long: true })}
          {!isVariant && <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            {input(['valid', 'from'], day(valid?.from), t('studio.map.change.from'), { type: 'date' })}
            {input(['valid', 'until'], day(valid?.until), t('studio.map.change.until'), { type: 'date', hint: t('studio.map.change.untilHint') })}
          </div>}
          {hasForm && <AskedForm kind={entry.kind} content={content} disabled={busy} asked={asked} calls={calls} aboutColumn={about?.field?.startsWith('fields.') ? about.field.split('.')[1]! : null} onChange={(next) => write({ whole: next, values: written.filter((one) => wrong.some((path) => keyOf(path) === keyOf(one.path))), text: null })} />}
          {groups.map(({ field, values }) => (values.length === 1 && values[0]!.path.length === 1 ? input(values[0]!.path, values[0]!.value, fieldLabel(t, entry.kind, field)) : (
            <details key={field} open={values.length <= SHORT_GROUP || undefined} className="min-w-0 rounded-md border border-border p-3" data-change-group={field}>
              <summary className="cursor-pointer rounded-sm text-label font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{fieldLabel(t, entry.kind, field)}</summary>
              <div className="mt-3 flex min-w-0 flex-col gap-3">
                {values.map(({ path, value }) => input(path, value, placeWords(content, path)))}
              </div>
            </details>
          )))}
          <button type="button" onClick={asText} disabled={busy} className="w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-change-as-text="">{t('studio.map.change.asText')}</button>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.map.change.text')}</label>
            <textarea
              id={`${id}-text`} dir="ltr" spellCheck={false} rows={18} value={text} disabled={busy} aria-invalid={problems.length > 0 || undefined} aria-describedby={problems.length > 0 ? `${id}-problems` : undefined}
              onChange={(event) => write({ whole, values: written, text: event.target.value })} className={`${FIELD} py-1.5 font-mono text-label-sm`}
            />
          </div>
          {problems.length > 0 && <div id={`${id}-problems`}><Notice>{problems.map((problem, index) => <p key={index}>{problem}</p>)}</Notice></div>}
          <button type="button" onClick={asForm} disabled={busy} className="w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-change-as-form="">{t('studio.map.change.asForm')}</button>
        </>
      )}
      <div className={`flex flex-wrap gap-2 ${drawn.size > 0 && text === null ? KEPT_IN_SIGHT : ''}`}>
        <PrimaryButton onClick={() => save(true)} disabled={busy} data-decide="change-approve">{t('studio.map.change.saveApprove')}</PrimaryButton>
        <SecondaryButton type="submit" disabled={busy} data-decide="change">{t('studio.map.change.save')}</SecondaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
