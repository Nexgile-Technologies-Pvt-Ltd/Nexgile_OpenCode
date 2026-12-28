/**
 * What people forget when nobody asks (STU-5): what may a writing step change, how much, who approves it, and what happens when it fails.
 * A question without an answer stands open with its fields, and nothing is filled in that could look harmless. An answer stands there in
 * words and can be opened again.
 *
 * The first three answers belong to the action, so they hold for each step that uses it.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronRight, CircleHelp } from 'lucide-react'
import { usesOfThing } from '@nexgile/agent-spec/edit'
import { formAt, isComplete, type FormField } from '@nexgile/agent-spec/forms'
import { ApprovalSchema, filePath, LimitSchema, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { isError, type PictureStep } from '@nexgile/agent-picture'
import { whatWords, type Context } from '../canvas/facts'
import { wayWord } from '../form/labels'
import { approvalWords, limitWords } from '../words'
import { ABOUT_RIGHTS } from './AllowIt'
import { PANEL_BUTTON } from './panel'
import { ThingForm } from './ThingForm'
import { titleOfThing } from './things'
import type { Editing } from './use-editing'

/** The fields of an action that say what it may change and whether that can be taken back. */
const WHAT = ['object', 'connection', 'effect', 'undo']
/** The fields of the step that a question asks for, so that its form does not ask for them again. */
export const ASKED_OF_STEP: readonly string[] = ['action', 'on_failure']

const only = (names: readonly string[], depth: number) => (path: StepPath) => path.length === depth + 1 && !names.includes(String(path.at(-1)))
const fieldOf = (form: FormField | null, name: string): FormField | undefined => (form?.input.kind === 'group' ? form.input.fields.find((field) => field.name === name) : undefined)

export interface FourQuestionsProps {
  editing: Editing
  context: Context
  step: PictureStep
  at: StepAt
  /** The file of the workflow. */
  path: string
  onOpenThing(part: PartName, id: string): void
  onNewThing(part: PartName, use: (id: string) => void): void
}

export function FourQuestions({ editing, context, step, at, path, onOpenThing, onNewThing }: FourQuestionsProps) {
  const { t } = useTranslation()
  const { files, findings, isLocked, systems } = editing
  const title = step.title || t('studio.canvas.noTitle')
  const id = typeof step.value.action === 'string' ? step.value.action : ''
  const file = filePath('actions', id)
  const action = id !== '' && files.has(file) ? formAt(files, file, [], systems) : null
  const name = titleOfThing(files, { part: 'actions', id })
  const stepForm = formAt(files, path, step.path, systems)
  const isWrong = (where: string, place: StepPath) => findings.some((finding) => finding.file === where && isError(finding) && !ABOUT_RIGHTS.has(finding.code) && place.every((one, index) => finding.path[index] === one))
  /** An answer is one that is complete and that the check has nothing against. */
  const isAnswered = (form: FormField | null, where: string, names: readonly string[]) => names.every((one) => {
    const field = fieldOf(form, one)
    return field !== undefined && isComplete(field) && !isWrong(where, field.path)
  })

  const limit = LimitSchema.safeParse(fieldOf(action, 'limit')?.value)
  const approval = ApprovalSchema.safeParse(fieldOf(action, 'approval')?.value)
  const failure = fieldOf(stepForm, 'on_failure')
  const ofAction = (names: readonly string[]) => action && (
    <ThingForm editing={editing} file={file} path={[]} title={name} isHidden={only(names, 0)} first={names} last={[]} onOpen={onOpenThing} onNew={onNewThing} onRenamed={() => {}} />
  )
  const ofStep = (field: string) => <ThingForm editing={editing} file={path} path={step.path} step={at} title={title} isHidden={only([field], step.path.length)} last={[]} opened={[field]} onOpen={onOpenThing} onNew={onNewThing} onRenamed={() => {}} />
  const noAction = <p className="text-label-sm text-secondary">{t('studio.edit.questions.actionFirst')}</p>

  const questions = [
    { id: 'what', isAnswered: isAnswered(stepForm, path, ['action']) && isAnswered(action, file, WHAT), words: [whatWords(context, step)], form: <>{ofStep('action')}{ofAction(WHAT)}</> },
    { id: 'limit', isAnswered: isAnswered(action, file, ['limit']) && limit.success, words: limit.success ? limitWords(t, limit.data) : [], form: ofAction(['limit']) ?? noAction },
    { id: 'approval', isAnswered: isAnswered(action, file, ['approval']) && approval.success, words: approval.success ? approvalWords(t, approval.data) : [], form: ofAction(['approval']) ?? noAction },
    { id: 'failure', isAnswered: isAnswered(stepForm, path, ['on_failure']), words: failure?.way === undefined ? [] : [wayWord(t, failure.ways.map((way) => way.id), failure.way, failure.path)], form: ofStep('on_failure') },
  ] as const
  // A question that was open when the page came stays open while the person answers it
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(questions.filter((one) => !one.isAnswered).map((one) => one.id)))
  const left = questions.filter((one) => !one.isAnswered).length
  const asked = ['limit', 'approval', ...WHAT]
  const isMore = action !== null && (!isComplete(action) || findings.some((finding) => finding.file === file && isError(finding) && !asked.includes(String(finding.path[0]))))
  const others = action ? new Set(usesOfThing(files, 'actions', id).filter(({ step: user }) => user && user.id !== step.id).map(({ file: where, step: user }) => `${where}\n${user!.id}`)).size : 0

  return (
    <section aria-label={t('studio.edit.questions.title')} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-questions={left}>
      <p role="status" className="text-label-sm font-medium">{left === 0 ? t('studio.edit.questions.done') : t('studio.edit.questions.left', { count: left })}</p>
      {others > 0 && <p className="text-label-sm text-secondary" data-shared-action={others}>{t('studio.edit.questions.shared', { title: name, count: others })}</p>}
      <ol role="list" className="flex min-w-0 flex-col gap-3">
        {questions.map((question) => {
          const isOpen = opened.has(question.id) || !question.isAnswered
          return (
            <li key={question.id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-question={question.id} data-answered={question.isAnswered ? 'yes' : 'no'}>
              <h4 className="flex items-start gap-1.5 text-label font-medium">
                {question.isAnswered ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /> : <CircleHelp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />}
                <span className="min-w-0 wrap-anywhere">{t(`studio.edit.questions.ask.${question.id}`)}{!question.isAnswered && <span className="sr-only"> {t('studio.edit.questions.open')}</span>}</span>
              </h4>
              {isOpen
                ? question.form
                : (
                    <Answer words={question.words}>
                      <button type="button" disabled={isLocked} onClick={() => setOpened(new Set([...opened, question.id]))} aria-label={t('studio.edit.questions.changeOf', { question: t(`studio.edit.questions.ask.${question.id}`) })} className={PANEL_BUTTON} data-change-answer={question.id}>{t('studio.edit.questions.change')}</button>
                    </Answer>
                  )}
            </li>
          )
        })}
      </ol>
      {action && (
        <div className="flex min-w-0 flex-col items-start gap-1.5 border-t border-border pt-3">
          {isMore && <p className="text-label-sm text-destructive wrap-anywhere" data-action-needs-more="">{t('studio.edit.questions.more', { title: name })}</p>}
          <button type="button" onClick={() => onOpenThing('actions', id)} className={PANEL_BUTTON} data-open-action={id}>{t('studio.form.open', { name })}<ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" /></button>
        </div>
      )}
    </section>
  )
}

function Answer({ words, children }: { words: readonly string[]; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-2">
      <div className="min-w-0 text-secondary">{words.map((sentence) => <p key={sentence} dir="auto" className="wrap-anywhere">{sentence}</p>)}</div>
      {children}
    </div>
  )
}
