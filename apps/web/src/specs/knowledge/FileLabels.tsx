/**
 * SRC-15: a file's confidentiality labels and what they let happen to it, on its row and its page. Who may change files gives
 * it a label; a less strict one, or none, only an Owner or Admin gives. The labels of its source and of the file itself stay.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_LABEL_OTHER, type KnowledgeFile, type KnowledgeLabelList } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { TakesContents } from './KnowledgeLabels'
import { givenLabel, labelName, mayGive, RULES } from './label-model'
import { rowLine, useFocusWhenFree } from './useRowForm'

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** What giving a label came to: done, or the words why not, or of how many files it takes the contents. */
export type LabelGiven = 'done' | { problem: string } | { takes: number }

export interface FileLabelsProps {
  file: Pick<KnowledgeFile, 'name' | 'labels'> & Partial<Pick<KnowledgeFile, 'refused'>>
  busy: boolean
  locale: string
  /** Reads the labels to choose from; the words why that failed. With `onSet` absent for people who may not change files, and while labels are switched off. */
  load?(): Promise<KnowledgeLabelList | { problem: string }>
  onSet?(labelId: string | null, takesContentsOf?: number): Promise<LabelGiven>
}

export function FileLabels({ file, busy, locale, load, onSet }: FileLabelsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const focusButton = useFocusWhenFree(busy, () => button.current)
  const { labels } = file
  // A label took the contents away, and its rule is another one now: nobody gets a file of which nothing is here.
  const isEmpty = file.refused?.rule === 'label' && labels?.rule !== 'no_copy'
  if (!labels && !(load && onSet)) return null
  const close = () => {
    setOpen(false)
    focusButton()
  }
  return (
    <div className={rowLine(open || !!labels)} data-knowledge-file-labels={labels?.rule ?? 'none'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {labels && (
          <ul className="flex min-w-0 flex-wrap items-center gap-1" aria-label={t('specs.knowledge.labels.ofFile')}>
            {labels.labels.map((label) => (
              <li key={label.id} className="min-w-0 wrap-anywhere rounded-full border border-warning/40 px-2 py-0.5" dir="auto" data-knowledge-file-label={label.from}>{labelName(label.name, t)}</li>
            ))}
          </ul>
        )}
        {labels && !isEmpty && <span className="min-w-0 break-words" data-knowledge-label-says="">{t(RULES[labels.rule].file)}</span>}
        {labels?.labels.every((l) => l.from === 'attached_to') && <span className="text-foreground/70">{t('specs.knowledge.labels.fromParent')}</span>}
        {labels?.set && <span className="text-foreground/70">{t('specs.knowledge.labels.setBy', { name: labels.set.personName ?? t('specs.knowledge.someone'), date: formatDate(labels.set.at, { locale }) })}</span>}
        {load && onSet && !open && (
          <button ref={button} type="button" className={LINK} disabled={busy} aria-label={labels ? t('specs.knowledge.labels.changeOnFile', { name: file.name }) : t('specs.knowledge.actionOf', { action: t('specs.knowledge.labels.set'), name: file.name })} onClick={() => setOpen(true)} data-knowledge-file-label-change="">
            {t(labels ? 'specs.knowledge.labels.change' : 'specs.knowledge.labels.set')}
          </button>
        )}
      </div>
      {load && onSet && open && <FileLabelForm name={file.name} given={givenLabel(labels)} busy={busy} load={load} onSet={onSet} onClose={close} />}
    </div>
  )
}

interface FileLabelFormProps extends Required<Pick<FileLabelsProps, 'load' | 'onSet'>> {
  name: string
  given: string | null
  busy: boolean
  onClose(): void
}

function FileLabelForm({ name, given, busy, load, onSet, onClose }: FileLabelFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [list, setList] = useState<KnowledgeLabelList | null>(null)
  const [choice, setChoice] = useState(given)
  const [problem, setProblem] = useState<string | null>(null)
  const [takes, setTakes] = useState<number | null>(null)
  const field = useRef<HTMLSelectElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  // a button that cannot be pressed meanwhile loses the focus; before contents go it is on Cancel
  const focusAgain = useFocusWhenFree(busy, () => save.current ?? cancel.current)
  useEffect(() => {
    let live = true
    cancel.current?.focus()
    void load().then((answer) => {
      if (!live) return
      if ('problem' in answer) return setProblem(answer.problem)
      setList(answer)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the labels are read once, when the form opens
  }, [])
  const choices = list?.labels.filter((l) => l.name !== KNOWLEDGE_LABEL_OTHER) ?? []
  const isReady = list !== null && (choices.length > 0 || given !== null)
  useEffect(() => {
    // unless the person went on meanwhile
    if (isReady && document.activeElement === cancel.current) field.current?.focus()
  }, [isReady])
  const send = async (takesContentsOf?: number) => {
    if (busy || !isReady) return
    if (choice === given) return onClose()
    setProblem(null)
    const answer = await onSet(choice, takesContentsOf)
    if (answer === 'done') return onClose()
    setTakes('takes' in answer ? answer.takes : null)
    if ('problem' in answer) setProblem(answer.problem)
    focusAgain()
  }
  const isLocked = list !== null && [null, ...choices.map((l) => l.id)].some((labelId) => !mayGive(list, given, labelId))
  const rule = choice === null ? null : (choices.find((l) => l.id === choice)?.rule ?? list?.defaultRule ?? null)
  return (
    <form
      className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.labels.setOf', { name })}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose()
      }}
      data-knowledge-file-label-form=""
    >
      {!list && !problem && <p role="status" className="text-foreground/70">{t('specs.knowledge.labels.loading')}</p>}
      {list && !isReady && <p className="text-foreground/70" data-knowledge-file-label-none="">{t(list.mayDecide ? 'specs.knowledge.labels.noneAdmin' : 'specs.knowledge.labels.none')}</p>}
      {isReady && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className="font-medium">{t('specs.knowledge.labels.label')}</label>
          <select
            ref={field}
            id={`${id}-label`}
            className={SPECS_FIELD}
            value={choice ?? ''}
            disabled={busy}
            aria-describedby={`${id}-hint${isLocked ? ` ${id}-locked` : ''}`}
            onChange={(event) => {
              setChoice(event.target.value || null)
              setProblem(null)
              setTakes(null)
            }}
            data-knowledge-file-label-choice=""
          >
            <option value="" disabled={!mayGive(list, given, null)}>{t('specs.knowledge.labels.noLabel')}</option>
            {choices.map((l) => (
              <option key={l.id} value={l.id} disabled={!mayGive(list, given, l.id)}>{t('specs.knowledge.labels.option', { name: l.name, rule: t(RULES[l.rule ?? list.defaultRule].name) })}</option>
            ))}
          </select>
          <p id={`${id}-hint`} className="text-foreground/70">{rule ? t(RULES[rule].file) : t('specs.knowledge.labels.noLabelHint')}</p>
          {isLocked && <p id={`${id}-locked`} className="text-foreground/70" data-knowledge-file-label-locked="">{t('specs.knowledge.labels.locked')}</p>}
        </div>
      )}
      {problem && <p role="alert" className="text-destructive" data-knowledge-file-label-error="">{problem}</p>}
      {takes !== null && <TakesContents files={takes} />}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton ref={cancel} onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        {isReady && takes === null && <PrimaryButton ref={save} type="submit" disabled={busy} data-knowledge-file-label-save="">{t('specs.knowledge.labels.save')}</PrimaryButton>}
        {takes !== null && <DangerButton onClick={() => void send(takes)} disabled={busy} data-knowledge-label-take="">{t('specs.knowledge.labels.take')}</DangerButton>}
      </div>
    </form>
  )
}
