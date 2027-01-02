/**
 * The form of a question, for a person of the area (`AnswerForm`) and for somebody outside the company (`src/outside/pages/AnswerPage.tsx`). The Runtime
 * checks the answer; what it says stands beside the field, in the words of the page.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { answerOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { NoRealWork } from '../../ui/ForTests.tsx'
import { Field, fieldProblem } from '../../ui/FormField.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Notice } from '../../ui/Notice.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { problemText, type Question, refusedText } from '../words.ts'
import { Section, type InboxPlace } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'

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

interface Outcome {
  outcome: 'taken' | 'late' | 'refused'
  problem: { code: string; message?: string | undefined; say?: string | undefined; fields?: ReadonlyArray<{ field: string; code: string; message?: string | undefined }> } | null
}
export interface QuestionFormProps {
  /** Null: it stands in something that has a title and a border of its own. */
  title: string | null
  fields: readonly FormField[]
  /** Whether a field is asked, after what stands in the others. Without it, all are. */
  isShown?: ((name: string, written: Written) => boolean) | undefined
  /** What stands in the fields when the form opens. */
  begins?: Written | undefined
  /** What was given before, in this browser or in another one. */
  given: readonly Given[]
  /** `mine`: this person has answered. `late`: somebody else has, or it is over. */
  is: 'open' | 'mine' | 'late'
  mayAnswer: boolean
  /** Above the button, how long the answer holds. Without it: that the first one counts. */
  forGood?: string
  /** When the page heard last what holds, and how it asks again. */
  at: number | null
  refresh(): Promise<void>
  answer(body: Record<string, unknown>): Promise<Outcome>
  /** Only what a business system asks: the person says that they do not answer. */
  decline?(): Promise<Outcome>
  give(file: File, field: string, timeoutMs: number): Promise<Outcome & { file: Given | null }>
  /** The answer counts. */
  onTaken(isDeclined: boolean): Promise<void> | void
}

/** `title`: what the question is called in the list. */
export function AnswerForm({ place, view, title, fields, isShown, at, refresh }: Pick<QuestionFormProps, 'fields' | 'isShown'> & { place: InboxPlace; view: Question; title: string; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const params = { area: place.area.id, question: view.id }
  return (
    <QuestionForm
      title={t('inbox.question.form')}
      fields={fields}
      isShown={isShown}
      given={view.files}
      is={view.answeredBy === place.me.name ? 'mine' : view.state === 'open' ? 'open' : 'late'}
      mayAnswer={view.you.may}
      at={at}
      refresh={refresh}
      answer={(answer) => client('questions.answer', { params, body: { answer } })}
      decline={view.system === null ? undefined : () => client('questions.answer', { params, body: { answer: null } })}
      give={(file, field, timeoutMs) => client('questions.add_file', { params, query: { field, name: file.name, type: file.type }, body: file }, { timeoutMs })}
      onTaken={(isDeclined) => place.goOn(t(isDeclined ? 'inbox.done.notAnswered' : 'inbox.done.answered', { title }), [view.id])}
    />
  )
}

export function QuestionForm({ title, fields: all, isShown, begins = {}, given, is, mayAnswer, forGood, at, refresh, answer: ask, decline, give: hand, onTaken }: QuestionFormProps) {
  const texts = useTexts()
  const { t } = texts
  const { state, send } = useSend(refresh)
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  // the file that was given last for a field is the one that is chosen, also after the page was loaded again
  const [files, setFiles] = useState<Record<string, Given>>(() => Object.fromEntries(given.map((file) => [file.field, file])))
  const [written, setWritten] = useState<Written>(begins)
  const fields = isShown ? all.filter(({ name }) => isShown(name, written)) : all
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [said, setSaid] = useState<string | null>(null)
  /** Null: the answer itself was sent last. */
  const [sentFile, setSentFile] = useState<SentFile | null>(null)
  const isOff = isBlocked(state, at)
  const arrivedFile = sentFile && state.kind === 'unsure' && isHeard(at, state.since) ? (given.findLast(({ id, field }) => field === sentFile.field && !sentFile.before.includes(id)) ?? null) : null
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
    if (unclear.length > 0) return show(Object.fromEntries(unclear.map((name) => [name, t('unsure.number')])))
    await sendAnswer(() => ask(body), false)
  }
  const sendAnswer = async (how: () => Promise<Outcome>, isDeclined: boolean): Promise<void> => {
    setSaid(null)
    setSentFile(null)
    await send(
      how,
      async (result) => {
        if (result.outcome === 'taken') await onTaken(isDeclined)
        else {
          show(Object.fromEntries((result.problem?.fields ?? []).map(({ field, code, message }) => [field, fieldProblem(texts, code, fields.find(({ name }) => name === field), message)])))
          setSaid(result.outcome === 'late' ? t('inbox.late') : refusedText(texts, result.problem))
        }
        await refresh()
      },
    )
  }
  const give = async (field: string, file: File): Promise<void> => {
    const { [field]: _, ...others } = problems
    setProblems(others)
    setSentFile({ field, before: given.map(({ id }) => id) })
    await send(
      () => hand(file, field, UPLOAD_MS),
      (result) => {
        if (result.file) return setFiles((all) => ({ ...all, [field]: result.file! }))
        const code = result.problem?.code ?? 'answer_refused'
        const most = fields.find(({ name }) => name === field)?.maxBytes ?? null
        const size = code === 'file_too_large' ? ` ${t('inbox.field.size', { size: most === null ? MOST_BYTES : sizeOf(texts.language, most) })}` : ''
        setProblems({ ...others, [field]: result.outcome === 'late' ? t('inbox.late') : problemText(texts, code) + size })
      },
    )
  }
  const became = (
    <SendingNotice
      state={state}
      at={at}
      sent={sentFile ? 'other' : 'answer'}
      became={(sentFile ? arrivedFile : is === 'mine') ? 'arrived' : is === 'open' ? 'nothing' : { late: t('inbox.late') }}
      arrived={sentFile ? t('inbox.file.arrived') : undefined}
    />
  )
  const refused = (
    <div role="alert" className="empty:hidden">
      {said && <Notice kind="bad">{said}</Notice>}
    </div>
  )
  if (!mayAnswer) return <>{refused}{became}</>
  const filled = (
    <form ref={form} onSubmit={(event) => void answer(event)} noValidate className={`space-y-5 ${title === null ? '' : 'rounded-lg border bg-paper px-4 py-4'}`}>
      {fields.map((field) => (
        <div key={field.name} className="space-y-2">
          <Field
            field={field}
            value={written[field.name] ?? (field.kind === 'many' ? [] : '')}
            file={files[field.name] ?? null}
            error={problems[field.name] ?? null}
            isOff={isOff}
            onWrite={(value) => setWritten((all) => ({ ...all, [field.name]: value }))}
            onFile={(file) => void give(field.name, file)}
          />
          {/* what became of a file stands below its field: the button that sends the answer can be out of sight */}
          {sentFile?.field === field.name && became}
        </div>
      ))}
      <p className="text-label">{forGood ?? t('inbox.question.forGood')}</p>
      {forGood === undefined && <NoRealWork />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" look="main" disabled={isOff}>
          {t('inbox.question.send')}
        </Button>
        {decline && (
          <Button disabled={isOff} onClick={() => void sendAnswer(decline, true)}>
            {t('inbox.question.decline')}
          </Button>
        )}
      </div>
      {refused}
      {sentFile === null && became}
    </form>
  )
  return title === null ? filled : <Section title={title}>{filled}</Section>
}
