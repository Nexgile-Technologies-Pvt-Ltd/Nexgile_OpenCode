/** The form of a question. The Runtime checks the answer; what it says stands beside the field, in the words of the page. */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { answerOf, fieldsOf, type Written } from '@nexgile/agent-spec/answers'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Field, fieldProblem, sizeOf } from '../../ui/FormField.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { problemText, type Question } from '../words.ts'
import { Section, SendingNotice, type InboxPlace } from './parts.tsx'

/** A file of 50 MB through a slow line. */
const UPLOAD_MS = 15 * 60_000
/** What the Runtime takes when the form names no size. */
const MOST_BYTES = '50 MB'
type Given = Question['files'][number]
/** A file that is on its way to its field. `before`: the files that were there. By this the page finds it again when the answer gets lost. */
interface SentFile {
  field: string
  before: readonly string[]
}

export function AnswerForm({ place, view, at, refresh }: { place: InboxPlace; view: Question; at: number | null; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  // the file that was given last for a field is the one that is chosen, also after the page was loaded again
  const [files, setFiles] = useState<Record<string, Given>>(() => Object.fromEntries(view.files.map((file) => [file.field, file])))
  const [written, setWritten] = useState<Written>({})
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [said, setSaid] = useState<string | null>(null)
  /** Null: the answer itself was sent last. */
  const [sentFile, setSentFile] = useState<SentFile | null>(null)
  const params = { area: place.area.id, question: view.id }
  const fields = fieldsOf(view.form, view.details)
  const isOff = isBlocked(state, at)
  const arrivedFile = sentFile && state.kind === 'unsure' && isHeard(at, state.since) ? (view.files.findLast(({ id, field }) => field === sentFile.field && !sentFile.before.includes(id)) ?? null) : null
  useEffect(() => {
    if (arrivedFile) setFiles((all) => ({ ...all, [arrivedFile.field]: arrivedFile }))
  }, [arrivedFile?.id])

  const show = (found: Record<string, string>): void => {
    setProblems(found)
    const first = fields.find(({ name }) => Object.hasOwn(found, name))
    if (first) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(first.name)}"] :is(input, select, textarea)`))
  }
  const answer = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const { answer: body, unclear } = answerOf(fields, { ...written, ...Object.fromEntries(Object.entries(files).map(([name, { id }]) => [name, id])) })
    setSaid(null)
    setSentFile(null)
    if (unclear.length > 0) return show(Object.fromEntries(unclear.map((name) => [name, t('inbox.field.unclear')])))
    await send(
      () => client('questions.answer', { params, body: { answer: body } }),
      async (result) => {
        if (result.outcome === 'taken') await place.goOn(t('inbox.done.answered', { title: visible(view.title) }), [view.id])
        else {
          show(Object.fromEntries((result.problem?.fields ?? []).map(({ field, code }) => [field, fieldProblem(texts, code, fields.find(({ name }) => name === field))])))
          setSaid(result.outcome === 'late' ? t('inbox.late') : problemText(texts, result.problem?.code ?? 'answer_refused'))
        }
        await refresh()
      },
    )
  }
  const give = async (field: string, file: File): Promise<void> => {
    const { [field]: _, ...others } = problems
    setProblems(others)
    setSentFile({ field, before: view.files.map(({ id }) => id) })
    await send(
      () => client('questions.add_file', { params, query: { field, name: file.name, type: file.type }, body: file }, { timeoutMs: UPLOAD_MS }),
      (result) => {
        if (result.file) return setFiles((all) => ({ ...all, [field]: result.file! }))
        const code = result.problem?.code ?? 'answer_refused'
        const most = fields.find(({ name }) => name === field)?.maxBytes ?? null
        const size = code === 'file_too_large' ? ` ${t('inbox.field.size', { size: most === null ? MOST_BYTES : sizeOf(texts.language, most) })}` : ''
        setProblems({ ...others, [field]: result.outcome === 'late' ? t('inbox.late') : problemText(texts, code) + size })
      },
    )
  }
  const notices = (
    <>
      <div role="alert" className="empty:hidden">
        {said && <Notice kind="bad">{said}</Notice>}
      </div>
      <SendingNotice
        state={state}
        at={at}
        sent={sentFile ? 'other' : 'answer'}
        became={(sentFile ? arrivedFile : view.answeredBy === place.me.name) ? 'arrived' : view.state === 'open' ? 'nothing' : { late: t('inbox.late') }}
        arrived={sentFile ? t('inbox.file.arrived') : undefined}
      />
    </>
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
