/** The form of a question. The Runtime checks the answer; what it says stands beside the field, in the words of the page. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { answerOf, fieldsOf, wordsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import type { Language, TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { problemText, type Question } from '../words.ts'
import { Section, SendingNotice, type InboxPlace } from './parts.tsx'

/** A file of 50 MB through a slow line. */
const UPLOAD_MS = 15 * 60_000
/** What the Runtime takes when the form names no size. */
const MOST_BYTES = '50 MB'
type Given = Question['files'][number]

export function AnswerForm({ place, view, at, refresh }: { place: InboxPlace; view: Question; at: number | null; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const form = useRef<HTMLFormElement>(null)
  // the file that was given last for a field is the one that is chosen, also after the page was loaded again
  const [files, setFiles] = useState<Record<string, Given>>(() => Object.fromEntries(view.files.map((file) => [file.field, file])))
  const [written, setWritten] = useState<Written>({})
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [said, setSaid] = useState<string | null>(null)
  const params = { area: place.area.id, question: view.id }
  const fields = fieldsOf(view.form, view.details)
  const isOff = isBlocked(state, at)

  const show = (found: Record<string, string>): void => {
    setProblems(found)
    const first = fields.find(({ name }) => Object.hasOwn(found, name))
    // the fields are drawn with their errors first
    if (first) setTimeout(() => form.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(first.name)}"] :is(input, select, textarea)`)?.focus(), 0)
  }
  const answer = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const { answer: body, unclear } = answerOf(fields, { ...written, ...Object.fromEntries(Object.entries(files).map(([name, { id }]) => [name, id])) })
    setSaid(null)
    if (unclear.length > 0) return show(Object.fromEntries(unclear.map((name) => [name, t('inbox.field.unclear')])))
    await send(
      () => client('questions.answer', { params, body: { answer: body } }),
      async (result) => {
        if (result.outcome === 'taken') await place.goOn(t('inbox.done.answered', { title: visible(view.title) }), [view.id])
        else {
          show(Object.fromEntries((result.problem?.fields ?? []).map(({ field, code }) => [field, fieldProblem(code, fields.find(({ name }) => name === field))])))
          setSaid(result.outcome === 'late' ? t('inbox.late') : problemText(texts, result.problem?.code ?? 'answer_refused'))
        }
        await refresh()
      },
    )
  }
  const fieldProblem = (code: string, field: FormField | undefined): string => {
    const limits = { least: limitText(language, field, field?.least ?? ''), most: limitText(language, field, field?.most ?? '20000') }
    if (field?.kind === 'date' && (code === 'too_small' || code === 'too_large')) return t(code === 'too_small' ? 'inbox.field.from' : 'inbox.field.until', limits)
    return t(`inbox.field.${code}` as TextKey, limits)
  }
  const give = async (field: string, file: File): Promise<void> => {
    const { [field]: _, ...others } = problems
    setProblems(others)
    await send(
      () => client('questions.add_file', { params, query: { field, name: file.name, type: file.type }, body: file }, { timeoutMs: UPLOAD_MS }),
      (result) => {
        if (result.file) return setFiles((all) => ({ ...all, [field]: result.file! }))
        const code = result.problem?.code ?? 'answer_refused'
        const most = fields.find(({ name }) => name === field)?.maxBytes ?? null
        const size = code === 'file_too_large' ? ` ${t('inbox.field.size', { size: most === null ? MOST_BYTES : sizeOf(most) })}` : ''
        setProblems({ ...others, [field]: result.outcome === 'late' ? t('inbox.late') : problemText(texts, code) + size })
      },
    )
  }
  const notices = (
    <div role="alert" className="space-y-2 empty:hidden">
      {said && <Notice kind="bad">{said}</Notice>}
      <SendingNotice state={state} at={at} hasArrived={view.state === 'answered'} />
    </div>
  )
  if (!view.you.may) return notices
  return (
    <Section title={t('inbox.question.form')}>
      <form ref={form} onSubmit={(event) => void answer(event)} noValidate className="space-y-5 rounded-lg border bg-paper px-4 py-4">
        {fields.map((field) => (
          <Field
            key={field.name}
            field={field}
            value={written[field.name] ?? (field.kind === 'many' ? [] : '')}
            file={files[field.name] ?? null}
            error={problems[field.name] ?? null}
            isOff={isOff}
            onWrite={(value) => setWritten((all) => ({ ...all, [field.name]: value }))}
            onFile={(file) => void give(field.name, file)}
          />
        ))}
        <p className="text-label">{t('inbox.question.forGood')}</p>
        <Button type="submit" look="main" disabled={isOff}>
          {t('inbox.question.send')}
        </Button>
        {notices}
      </form>
    </Section>
  )
}

interface FieldProps {
  field: FormField
  value: string | readonly string[]
  file: Given | null
  error: string | null
  isOff: boolean
  onWrite(value: string | readonly string[]): void
  onFile(file: File): void
}

const INPUTS = { date: 'date', 'date-time': 'datetime-local', time: 'time', email: 'email', uri: 'url' } as const

function Field({ field, value, file, error, isOff, onWrite, onFile }: FieldProps) {
  const { t, language } = useTexts()
  const id = useId()
  const { name, kind, title, description, isRequired, options, currency, least, most, types, maxBytes } = field
  const days = kind === 'date' && (least !== null || most !== null)
  const hint = [
    description && visible(description), days && t(least === null ? 'inbox.field.until' : most === null ? 'inbox.field.from' : 'inbox.field.between', { least: limitText(language, field, least ?? ''), most: limitText(language, field, most ?? '') }),
    types && t('inbox.field.types', { types: visible(types.join(', ')) }), maxBytes !== null && t('inbox.field.size', { size: sizeOf(maxBytes) }), kind === 'decimal' && t('inbox.field.decimal'), kind === 'date-time' && t('inbox.field.zone', { zone: new Intl.DateTimeFormat().resolvedOptions().timeZone }),
  ].filter(Boolean).join(' ')
  const said = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  const label = (
    <>
      <span className="break-words">{visible(title)}</span>
      {currency && ` (${currency})`} {!isRequired && <span className="font-normal text-secondary">{t('inbox.field.optional')}</span>}
    </>
  )
  const about = (
    <>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label break-words text-secondary">
          {hint}
        </p>
      )}
    </>
  )
  const wrong = error && (
    <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
      {error}
    </p>
  )
  const many = Array.isArray(value) ? (value as readonly string[]) : []
  if (kind === 'yes_no' || kind === 'many' || (kind === 'choice' && options.length <= 5)) {
    const shown = kind === 'yes_no' ? (['yes', 'no'] as const).map((one) => ({ one, words: t(one === 'yes' ? 'runs.yes' : 'runs.no') })) : options.map((one) => ({ one, words: visible(wordsOf(field, one)) }))
    return (
      <fieldset data-field={name} aria-describedby={said} aria-invalid={error !== null}>
        <legend className="mb-1 text-label font-medium">{label}</legend>
        {about}
        {shown.map(({ one, words }) => (
          <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input
              type={kind === 'many' ? 'checkbox' : 'radio'}
              name={`${id}-${name}`}
              className="size-4 shrink-0"
              checked={kind === 'many' ? many.includes(one) : value === one}
              onChange={(event) => onWrite(kind === 'many' ? (event.target.checked ? [...many, one] : many.filter((other) => other !== one)) : one)}
            />
            <span className="min-w-0 break-words">{words}</span>
          </label>
        ))}
        {wrong}
      </fieldset>
    )
  }
  const shared = { id, 'aria-describedby': said, 'aria-invalid': error !== null, 'aria-required': isRequired, className: FIELD }
  const text = typeof value === 'string' ? value : ''
  const write = (event: { target: { value: string } }): void => onWrite(event.target.value)
  return (
    <div data-field={name}>
      <label htmlFor={id} className="mb-1 block text-label font-medium">
        {label}
      </label>
      {about}
      {kind === 'file' ? (
        <>
          <input
            {...shared}
            type="file"
            accept={types?.join(',')}
            disabled={isOff}
            className="block w-full text-label file:me-3 file:min-h-8 file:rounded-md file:border file:border-control file:bg-paper file:px-3 pointer-coarse:file:min-h-11"
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              if (chosen) onFile(chosen)
            }}
          />
          <p role="status" className="mt-1 text-label break-words text-secondary">
            {file && t('inbox.field.given', { name: visible(file.name), size: sizeOf(file.size) })}
          </p>
        </>
      ) : kind === 'choice' ? (
        <select {...shared} value={text} onChange={write}>
          <option value="">{t('inbox.field.choose')}</option>
          {options.map((one) => (
            <option key={one} value={one}>
              {visible(wordsOf(field, one))}
            </option>
          ))}
        </select>
      ) : kind === 'text' ? (
        <textarea {...shared} rows={Number(field.most ?? 1000) <= 200 ? 1 : 4} value={text} onChange={write} className={`${FIELD} py-1`} />
      ) : kind === 'integer' || kind === 'decimal' ? (
        <input {...shared} inputMode={kind === 'integer' ? 'numeric' : 'decimal'} autoComplete="off" value={text} onChange={write} />
      ) : (
        <input {...shared} type={INPUTS[kind]} {...(kind === 'date' && { min: least ?? undefined, max: most ?? undefined })} value={text} onChange={write} />
      )}
      {wrong}
    </div>
  )
}

/** A day as the person reads days, and everything else as the form has it. */
const limitText = (language: Language, field: FormField | undefined, limit: string): string =>
  field?.kind === 'date' && limit !== '' ? dayIn(language, limit) : limit

/** `1.4 MB`: enough to see that it is the right file. */
const sizeOf = (bytes: number): string => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`)
