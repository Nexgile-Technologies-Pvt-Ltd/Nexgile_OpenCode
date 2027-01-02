/**
 * WHL-7: the questions that change the tree of a product without code, one at a time above it: what it is about, the answers with what speaks
 * for and against each, and the one that the agent would take. The tree is made as if that one was given, so nobody has to answer before
 * the approval; another answer has the agent change the tree. What is decided stands below and can be changed.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Minus, Plus, Undo2 } from 'lucide-react'
import { RECOVERY_TREE_LIMITS, type AnswerRecoveryTreeBody, type RecoveryTreeQuestion } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_LINK_ACTION } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import { useUnsaved } from '../hooks/useUnsaved'
import { answerWords, questionShown, treeProblem } from './product-tree'
import type { TreeAnswered } from './product-tree-store'
import { TREE_CARD } from './ProductTreeCards'

const MAX = RECOVERY_TREE_LIMITS.answerTextChars

export interface TreeQuestionsProps {
  questions: readonly RecoveryTreeQuestion[]
  mayAnswer: boolean
  /** The agent changes the tree: an answer waits until it is done. */
  isAsked: boolean
  onAnswer(answer: AnswerRecoveryTreeBody): Promise<TreeAnswered | null>
  onRead(): void
  /** The version of the tree: an answer that changed it is taken back as long as nothing came after it. */
  version?: number
  /** Takes back the last change; null: there is none, or this person may not. */
  onUndo?: (() => Promise<void>) | null
  /** The tree was approved: the answers are in it, and an answer that is another one now belongs into the pages. */
  isSettled?: boolean
}

/** An answer that is begun and not taken. */
interface Begun {
  pick: number | 'own'
  own: string
  /** When the answer was given that stood there as it was begun. */
  first: string | null
}

export function TreeQuestions({ questions, mayAnswer, isAsked, onAnswer, onRead, version, onUndo = null, isSettled = false }: TreeQuestionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<string | null>(null)
  const [passed, setPassed] = useState<ReadonlySet<string>>(new Set())
  /** What is begun, by question: it is there again when the person looked at another one meanwhile. */
  const [begun, setBegun] = useState<Readonly<Record<string, Begun>>>({})
  const begin = (of: string, form: Begun | null) => setBegun(({ [of]: _before, ...others }) => (form ? { ...others, [of]: form } : others))
  const [said, setSaid] = useState('')
  /** The version of the tree that an answer changed at once. */
  const [changed, setChanged] = useState<number | null>(null)
  const undo = useSendOf(treeProblem, onRead)
  const shown = mayAnswer ? questionShown(questions, chosen, passed) : null
  const others = questions.filter((q) => q.id !== shown?.id)
  // the words in the field that is shown are there again after a look at another page; those of the others stand nowhere
  useUnsaved(others.some((q) => (begun[q.id]?.own ?? '').trim() !== ''))
  const heading = useRef<HTMLHeadingElement>(null)
  // the button that was pressed goes with its question: the person goes on at the next one, or at what is decided
  // once the tree went on, or somebody took the answer back, what it changed is not said any more
  const isPast = changed !== null && changed !== version
  const canUndo = changed !== null && !isPast && onUndo !== null
  const at = `${shown?.id ?? ''} ${canUndo}`
  const before = useRef(at)
  useEffect(() => {
    if (before.current !== at && isFocusLost()) heading.current?.focus({ preventScroll: true })
    before.current = at
  }, [at])
  // once the agent has changed the tree, its own words stand there: what it was about to do is not true any more
  useEffect(() => {
    if (isAsked) return () => setSaid('')
  }, [isAsked])
  if (questions.length === 0) return null
  const next = () => setChosen(null)
  return (
    <section aria-labelledby={`${id}-title`} className={TREE_CARD} data-tree-card="questions" data-tree-questions={questions.filter((q) => q.answer === null).length}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.recovery.tree.question.title')}</h3>
        {shown && questions.length > 1 && <p className="text-label-sm text-secondary">{t('specs.recovery.tree.question.at', { number: formatNumber(questions.indexOf(shown) + 1), count: questions.length })}</p>}
      </div>
      <div className={canUndo ? 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1' : 'contents'}>
        <p role="status" data-press-result="" className={said && !isPast ? 'min-w-0 text-label-sm text-secondary wrap-anywhere' : 'sr-only'}>{isPast ? '' : said}</p>
        {canUndo && (
          <button
            type="button"
            className={`inline-flex items-center gap-1.5 text-label-sm ${SPECS_LINK_ACTION} pointer-coarse:min-h-11`}
            disabled={undo.busy}
            onClick={() =>
              void undo.send(async () => {
                await onUndo?.()
                setSaid(t('specs.recovery.tree.undone'))
                setChanged(null)
                next()
              })
            }
            data-tree-question-undo=""
          >
            <Undo2 aria-hidden="true" className="size-4" />
            {t('specs.recovery.tree.undo')}
          </button>
        )}
      </div>
      <SpecsProblemNotice problem={undo.problem} />
      {isSettled && <p className="text-label-sm text-secondary" data-tree-questions-settled="">{t('specs.recovery.tree.question.settled')}</p>}
      {shown && (
        <Question
          key={shown.id}
          question={shown}
          isAsked={isAsked}
          onRead={onRead}
          begun={begun[shown.id]}
          onBegin={(form) => {
            setChosen(shown.id)
            begin(shown.id, form)
          }}
          onTake={async (answer) => {
            const isAsMade = answer.option === shown.recommended && shown.answer === null
            const done = await onAnswer(answer)
            begin(shown.id, null)
            const asked = done?.asked ?? []
            setSaid(asked.length > 0 ? t('specs.recovery.tree.question.asked', { count: asked.length, number: formatNumber(asked.length), name: asked[0] }) : t(isAsMade ? 'specs.recovery.tree.question.kept' : 'specs.recovery.tree.question.sent'))
            setChanged(asked.length > 0 ? done!.version : null)
            next()
          }}
          onPass={() => {
            if (shown.answer === null) setPassed((now) => new Set(now).add(shown.id))
            else begin(shown.id, null)
            next()
          }}
        />
      )}
      {others.length > 0 && (
        <div className="flex min-w-0 flex-col text-label-sm">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
            <h4 className="font-semibold">{t(others.some((q) => q.answer !== null) ? 'specs.recovery.tree.question.decided' : 'specs.recovery.tree.question.others')}</h4>
            {mayAnswer && <p className="text-secondary">{t('specs.recovery.tree.question.decidedHow')}</p>}
          </div>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {others.map((q) => {
              const answer = answerWords(q) ?? t('specs.recovery.tree.question.open', { answer: q.options[q.recommended]?.label ?? '' })
              const line = (
                <>
                  <span dir="auto" className="min-w-0 flex-1 basis-56 text-secondary wrap-anywhere">{q.text}</span>
                  <span dir="auto" title={q.answer?.person?.name ?? undefined} className={`min-w-0 wrap-anywhere ${q.answer ? 'font-medium' : 'text-secondary'}`} data-tree-question-answer={q.answer ? 'given' : 'open'}>{answer}</span>
                </>
              )
              return (
                <li key={q.id} className="min-w-0" data-tree-question-of={q.id}>
                  {mayAnswer ? (
                    <button type="button" className="flex min-h-9 w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-sm py-1.5 text-start hover:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none pointer-coarse:min-h-11" onClick={() => setChosen(q.id)} data-tree-question-open={q.id}>{line}</button>
                  ) : (
                    <p className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">{line}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

/** One question. What is typed in own words counts instead of the options as long as it is the last that somebody touched. */
function Question({ question: q, isAsked, begun, onBegin, onTake, onPass, onRead }: {
  question: RecoveryTreeQuestion
  isAsked: boolean
  /** What was begun here before the person looked at another question. */
  begun: Begun | undefined
  /** Somebody chooses or writes: the question stays with them, also when a colleague answers it first. */
  onBegin(form: Begun): void
  onTake(answer: AnswerRecoveryTreeBody): Promise<void>
  onPass(): void
  onRead(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const given = q.answer
  /** The answer that was there when the question came up. */
  const first = useRef(begun ? begun.first : (given?.at ?? null))
  const isOther = given !== null && given.at !== first.current
  const { pick, own } = begun ?? { pick: given ? (given.option ?? 'own') : q.recommended, own: given?.option === null ? given.text : '' }
  const change = (form: Pick<Begun, 'pick' | 'own'>) => onBegin({ ...form, first: first.current })
  const { busy, problem, send } = useSendOf(treeProblem, onRead)
  const field = useRef<HTMLTextAreaElement>(null)
  const words = own.trim()
  const isLong = words.length > MAX
  const take = () => {
    if (busy || isAsked) return
    if (pick === 'own' && (words === '' || isLong)) return field.current?.focus()
    change({ pick, own })
    void send(() => onTake({ questionId: q.id, ...(pick === 'own' ? { text: words } : { option: pick }), seen: given?.at ?? null }))
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-3 text-label-sm"
      onSubmit={(event) => {
        event.preventDefault()
        take()
      }}
      data-tree-question={q.id}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="mb-1 flex min-w-0 flex-col gap-0.5">
          <span dir="auto" className="text-lg font-semibold text-balance wrap-anywhere">{q.text}</span>
          {q.why && <span dir="auto" className="text-secondary wrap-anywhere">{q.why}</span>}
        </legend>
        {q.options.map((o, i) => (
          <label key={i} className={`flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${pick === i ? 'border-accent bg-accent-tint/40' : 'border-border hover:bg-fill-hover'}`} data-tree-question-option={i}>
            <span className="flex min-w-0 items-start gap-2">
              <input type="radio" name={`${id}-answer`} value={i} checked={pick === i} onChange={() => change({ pick: i, own })} className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" />
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span dir="auto" className="min-w-0 font-semibold wrap-anywhere">{o.label}</span>
                {i === q.recommended && <span className="rounded-md bg-accent-tint px-1.5 py-0.5 text-caption font-medium text-accent" data-tree-question-recommended="">{t('specs.recovery.tree.question.recommended')}</span>}
              </span>
            </span>
            {(o.pro || o.con) && (
              <span className="grid min-w-0 gap-x-4 gap-y-1 ps-6 @md:grid-cols-2">
                {o.pro && <span className="flex min-w-0 items-start gap-1.5"><Plus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" /><span className="min-w-0 wrap-anywhere"><span className="sr-only">{t('specs.recovery.tree.question.for')} </span><span dir="auto">{o.pro}</span></span></span>}
                {o.con && <span className="flex min-w-0 items-start gap-1.5"><Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere"><span className="sr-only">{t('specs.recovery.tree.question.against')} </span><span dir="auto">{o.con}</span></span></span>}
              </span>
            )}
          </label>
        ))}
        <textarea
          ref={field}
          dir="auto"
          rows={1}
          enterKeyHint="send"
          aria-label={t('specs.recovery.tree.question.own')}
          placeholder={t('specs.recovery.tree.question.own')}
          className={`${SPECS_FIELD} field-sizing-content max-h-48 min-h-11 py-2.5 ${pick === 'own' ? 'border-accent' : ''}`}
          value={own}
          onChange={(event) => {
            const next = event.target.value
            change({ pick: next.trim() === '' ? q.recommended : 'own', own: next })
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            take()
          }}
          aria-invalid={isLong ? true : undefined}
          aria-describedby={isLong ? `${id}-long` : undefined}
          data-tree-question-own=""
        />
        {isLong && <p id={`${id}-long`} className="text-destructive">{t('specs.cutover.form.tooLong', { max: formatNumber(MAX) })}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} onRetry={take} sends />
      {isOther && !busy && <p role="status" className="wrap-anywhere" data-tree-question-meanwhile="">{given.person?.name ? t('specs.recovery.tree.question.meanwhile', { name: given.person.name, answer: answerWords(q) }) : t('specs.recovery.tree.question.meanwhileSomebody', { answer: answerWords(q) })}</p>}
      {isAsked && <p id={`${id}-asked`} className="text-secondary">{t('specs.recovery.tree.question.waits')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>button]:min-h-11">
        <PrimaryButton type="submit" className="gap-2" aria-disabled={busy || isAsked ? true : undefined} aria-describedby={isAsked ? `${id}-asked` : undefined} data-tree-question-take="">
          {busy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
          {t('specs.recovery.tree.question.take')}
        </PrimaryButton>
        {given ? (
          <SecondaryButton disabled={busy} onClick={onPass} data-tree-question-pass="">{t('specs.recovery.tree.question.cancel')}</SecondaryButton>
        ) : (
          <>
            <p className="min-w-0 flex-1 basis-56 text-secondary">{t('specs.recovery.tree.question.asIf')}</p>
            <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} disabled={busy} onClick={onPass} data-tree-question-pass="">{t('specs.recovery.tree.question.skip')}</button>
          </>
        )}
      </div>
    </form>
  )
}
