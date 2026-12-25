/** Changing an entry (ONT-6): its single values in a form, or all of it as the text of its file. What is saved is a draft of this person. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bytesOfDraft, unreadableBecause, valueOfFile } from '@nexgile/agent-spec/files'
import type { StudioMapEntry } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { placeWords, typedAs, valueGroups, withValue, type EntryValue, type ValuePath } from './change-values'
import { fieldLabel } from './entry-words'
import { FIELD, LABEL } from './parts'

type Content = Readonly<Record<string, unknown>>

/** A group with more values than this is folded in. */
const SHORT_GROUP = 12
const LONG_TEXT = 60

export interface ChangeFormProps {
  entry: StudioMapEntry
  busy: boolean
  /** `approve`: the person also approves what they wrote. */
  onSave(content: Record<string, unknown>, approve: boolean): void
  onCancel(): void
}

/** The value as it stands in its field: what somebody typed that does not fit stays there with a word about it. */
interface Typed {
  [path: string]: string
}
/** Also a part of the id of the field, where a space would make two ids of it. */
const keyOf = (path: ValuePath) => path.map((name) => encodeURIComponent(String(name).toWellFormed())).join('/')

export function ChangeForm({ entry, busy, onSave, onCancel }: ChangeFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [content, setContent] = useState<Content>(entry.content)
  const [typed, setTyped] = useState<Typed>({})
  const [wrong, setWrong] = useState<ReadonlySet<string>>(new Set())
  const [text, setText] = useState<string | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const groups = useMemo(() => valueGroups(entry.kind, content), [entry.kind, content])
  const file = entry.file

  const form = useRef<HTMLFormElement>(null)
  const isText = text !== null
  useEffect(() => form.current?.querySelector<HTMLElement>('input, textarea')?.focus(), [isText])

  const change = (path: ValuePath, before: EntryValue['value'], value: string | boolean) => {
    const key = keyOf(path)
    if (typeof value === 'boolean') return setContent(withValue(content, path, value))
    setTyped({ ...typed, [key]: value })
    const read = typedAs(before, value)
    setWrong(new Set([...wrong].filter((one) => one !== key).concat(read ? [] : [key])))
    if (read) setContent(withValue(content, path, read.value))
  }
  const asText = () => {
    setText(new TextDecoder().decode(bytesOfDraft(file, content)))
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
    return { ...fields, id: entry.id }
  }
  const asForm = () => {
    const next = read()
    if (!next) return
    setContent(next)
    setTyped({})
    setWrong(new Set())
    setText(null)
  }
  const save = (approve: boolean) => {
    if (wrong.size > 0) return document.getElementById(`${id}-${[...wrong][0]}`)?.focus()
    const next = read()
    if (next) onSave({ ...next }, approve)
  }

  const input = (path: ValuePath, value: EntryValue['value'], label: string, more: { type?: 'date'; hint?: string; long?: boolean } = {}) => {
    const key = keyOf(path)
    const fieldId = `${id}-${key}`
    const isWrong = wrong.has(key)
    const shown = typed[key] ?? (value === null ? '' : String(value))
    const described = [isWrong ? `${fieldId}-wrong` : '', more.hint ? `${fieldId}-hint` : ''].filter(Boolean).join(' ') || undefined
    const common = { id: fieldId, 'aria-describedby': described, 'aria-invalid': isWrong || undefined, dir: 'auto' as const, disabled: busy, 'data-change-value': path.join('.') }
    return (
      <div key={key} className="flex min-w-0 flex-col gap-1">
        <label htmlFor={fieldId} className={`${LABEL} wrap-anywhere`}>{label}</label>
        {typeof value === 'boolean' ? (
          <select {...common} value={String(value)} onChange={(event) => change(path, value, event.target.value === 'true')} className={`${FIELD} h-9 w-full`}>
            <option value="true">{t('studio.changes.value.yes')}</option>
            <option value="false">{t('studio.changes.value.no')}</option>
          </select>
        ) : more.long || shown.length > LONG_TEXT || shown.includes('\n') ? (
          <textarea {...common} value={shown} rows={Math.min(6, Math.max(2, Math.ceil(shown.length / 50)))} onChange={(event) => change(path, value, event.target.value)} className={`${FIELD} py-1.5`} />
        ) : (
          <input {...common} type={more.type ?? 'text'} inputMode={typeof value === 'number' ? 'numeric' : undefined} value={shown} onChange={(event) => change(path, value, event.target.value)} className={`${FIELD} h-9 w-full`} />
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
      className="flex min-w-0 flex-col gap-4"
      data-change-entry={text === null ? 'form' : 'text'}
    >
      {text === null ? (
        <>
          {input(['title'], typeof content.title === 'string' ? content.title : '', t('studio.map.field.title'))}
          {input(['description'], typeof content.description === 'string' ? content.description : '', t('studio.map.field.description'), { long: true })}
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            {input(['valid', 'from'], day(valid?.from), t('studio.map.change.from'), { type: 'date' })}
            {input(['valid', 'until'], day(valid?.until), t('studio.map.change.until'), { type: 'date', hint: t('studio.map.change.untilHint') })}
          </div>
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
              onChange={(event) => setText(event.target.value)} className={`${FIELD} py-1.5 font-mono text-label-sm`}
            />
          </div>
          {problems.length > 0 && <div id={`${id}-problems`}><Notice>{problems.map((problem, index) => <p key={index}>{problem}</p>)}</Notice></div>}
          <button type="button" onClick={asForm} disabled={busy} className="w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-change-as-form="">{t('studio.map.change.asForm')}</button>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton onClick={() => save(true)} disabled={busy} data-decide="change-approve">{t('studio.map.change.saveApprove')}</PrimaryButton>
        <SecondaryButton type="submit" disabled={busy} data-decide="change">{t('studio.map.change.save')}</SecondaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
