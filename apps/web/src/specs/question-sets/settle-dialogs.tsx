/**
 * What a person makes of the answers to a question (SCP-6): a requirement they suggest, or a note why there is nothing more to do.
 * When somebody answers meanwhile, what was typed stays, and the answers as they are now stand in the dialog.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ANSWER_PLACE, QUESTION_SET_LIMITS, type MergedQuestion, type MergedQuestions, type SettleQuestionBody } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { byTitle, namesApart } from '../by-name'
import { SpecsProblemNotice } from '../components/parts'
import { describedBy, FIELD, Labelled, SELECT } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { answerGroups, charsOf, countingAnswers, givenWords, oneLine, requirementText, type QuestionSetsProblem } from './model'
import { useAnswerWords, useWords } from './parts'

type Outcome<K extends SettleQuestionBody['outcome']['kind']> = Extract<SettleQuestionBody['outcome'], { kind: K }>
interface DialogProps<K extends SettleQuestionBody['outcome']['kind']> {
  question: MergedQuestion
  describe(error: unknown): QuestionSetsProblem
  onClose(): void
  onSave(outcome: Outcome<K>): Promise<void>
}
const L = QUESTION_SET_LIMITS
const INVALID = 'aria-[invalid]:border-destructive'

/** The answers now, for whoever opened the dialog with older ones: a decision sends what they saw last. */
export function NewAnswers({ question: q }: { question: MergedQuestion }) {
  const { t } = useTranslation()
  const words = useAnswerWords()
  const { list } = useWords()
  return (
    <div role="status" className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/5 px-3 py-2 text-label-sm" data-new-answers="">
      <p className="font-medium">{t('specs.questionSets.errors.newAnswers')}</p>
      <ul className="flex max-h-40 min-w-0 flex-col gap-1 overflow-auto">
        {answerGroups(countingAnswers(q.answers)).map(({ group, answers }) => (
          <li key={group ?? 'none'} className="whitespace-pre-wrap wrap-anywhere">
            <bdi>{words(q, answers[0]!.given)}</bdi> <span className="text-foreground/70">({list(answers.map((a) => a.personName ?? a.email ?? t('specs.members.unnamed')))})</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Suggests the requirement the answers make. It waits in the document until somebody accepts it. */
export function RequirementDialog({ question: q, documents, describe, onClose, onSave }: DialogProps<'requirement'> & { documents: MergedQuestions['documents'] }) {
  const { t } = useTranslation()
  const id = useId()
  const { number, list } = useWords()
  const { busy, problem, run } = useOneAction(describe)
  const [documentId, setDocumentId] = useState(() => (documents.some((d) => d.id === q.document?.id) ? q.document!.id : documents.length === 1 ? documents[0]!.id : ''))
  const [title, setTitle] = useState('')
  const [opened] = useState(q.answersKey)
  const isNew = q.answersKey !== opened
  // until somebody writes over it, the sentence has the answer of now
  const [typed, setText] = useState<string | null>(null)
  const text = typed ?? requirementText(q, (given) => givenWords(q, given, number, list) ?? '')
  const [tried, setTried] = useState(false)
  const words = { title: oneLine(title), text: oneLine(text) }
  const faults = {
    document: documentId === '' ? t('specs.questionSets.requirement.noDocument') : null,
    title: words.title === '' ? t('specs.questionSets.requirement.noTitle') : charsOf(words.title) > L.requirementTitleChars ? t('specs.questionSets.form.tooLong', { max: L.requirementTitleChars }) : null,
    text: words.text === '' ? t('specs.questionSets.requirement.noText') : words.text.includes(ANSWER_PLACE) ? t('specs.questionSets.requirement.placeLeft', { place: ANSWER_PLACE }) : charsOf(words.text) > L.requirementChars ? t('specs.questionSets.form.tooLong', { max: L.requirementChars }) : null,
  }
  const shown = tried ? faults : { document: null, title: null, text: null }
  const none = documents.length === 0
  return (
    <SettingsDialog
      name="answers-requirement"
      title={t('specs.questionSets.requirement.title')}
      description={
        <>
          <p className="wrap-anywhere" dir="auto">{q.text}</p>
          <p>{t(none ? 'specs.questionSets.requirement.noDocuments' : 'specs.questionSets.requirement.intro')}</p>
        </>
      }
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (none) return
        setTried(true)
        if (faults.document || faults.title || faults.text) return
        void run(() => onSave({ kind: 'requirement', documentId, ...words }))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(none ? 'specs.questionSets.send.back' : 'specs.project.cancel')}</SecondaryButton>
          {!none && <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-requirement-save="">{t(busy ? 'specs.questionSets.form.saving' : 'specs.questionSets.settle.requirement')}</PrimaryButton>}
        </>
      }
    >
      {!none && (
        <>
          <Labelled id={`${id}-document`} label={t('specs.questionSets.requirement.document')} fault={shown.document}>
            <select id={`${id}-document`} value={documentId} disabled={busy} onChange={(e) => setDocumentId(e.target.value)} className={`${SELECT} ${INVALID}`} {...describedBy(`${id}-document`, { fault: shown.document })} data-requirement-document="">
              {documentId === '' && <option value="">{t('specs.questionSets.requirement.chooseDocument')}</option>}
              {Array.from(namesApart(byTitle(documents), (d) => d.title, (d) => d.specSlug ?? ''), ([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </Labelled>
          <Labelled id={`${id}-title`} label={t('specs.questionSets.requirement.name')} hint={t('specs.questionSets.requirement.nameHint')} fault={shown.title}>
            <input id={`${id}-title`} type="text" dir="auto" autoComplete="off" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-title`, { hint: id, fault: shown.title })} data-requirement-title="" />
          </Labelled>
          <Labelled id={`${id}-text`} label={t('specs.questionSets.requirement.text')} hint={t('specs.questionSets.requirement.textHint')} fault={shown.text}>
            <textarea id={`${id}-text`} rows={4} dir="auto" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-text`, { hint: id, fault: shown.text })} data-requirement-text="" />
          </Labelled>
        </>
      )}
      {isNew && <NewAnswers question={q} />}
      <SpecsProblemNotice problem={isNew && problem?.stale ? null : problem} />
    </SettingsDialog>
  )
}

export function NothingMoreDialog({ question: q, describe, onClose, onSave }: DialogProps<'settled'>) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(describe)
  const [opened] = useState(q.answersKey)
  const isNew = q.answersKey !== opened
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const fault = note.trim() === '' ? t('specs.questionSets.nothingMore.empty') : charsOf(note.trim()) > L.noteChars ? t('specs.questionSets.form.tooLong', { max: L.noteChars }) : null
  const shown = tried ? fault : null
  return (
    <SettingsDialog
      name="answers-settled"
      title={t('specs.questionSets.nothingMore.title')}
      description={
        <>
          <p className="wrap-anywhere" dir="auto">{q.text}</p>
          <p>{t('specs.questionSets.nothingMore.intro')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!fault) void run(() => onSave({ kind: 'settled', note: note.trim() }))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-settled-save="">{t(busy ? 'specs.questionSets.form.saving' : 'specs.questionSets.settle.settled')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-note`} label={t('specs.questionSets.nothingMore.why')} fault={shown}>
        <textarea id={`${id}-note`} rows={3} dir="auto" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} className={`${FIELD} ${INVALID}`} {...describedBy(`${id}-note`, { fault: shown })} data-settled-note="" />
      </Labelled>
      {isNew && <NewAnswers question={q} />}
      <SpecsProblemNotice problem={isNew && problem?.stale ? null : problem} />
    </SettingsDialog>
  )
}
