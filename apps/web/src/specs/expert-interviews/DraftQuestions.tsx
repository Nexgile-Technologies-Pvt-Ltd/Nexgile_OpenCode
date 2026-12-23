/** RUL-5: the questions before they are sent: the editor changes, orders, removes and adds them, and says whom they go to. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { EXPERT_INTERVIEW_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { draftProblem, moved, newQuestion, type DraftProblem, type DraftQuestion } from './model'

const FIELD = 'w-full min-w-0 resize-y rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-destructive'
const ICON = 'inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-background hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40'

const PROBLEMS: Readonly<Record<DraftProblem, string>> = {
  empty: 'specs.expertInterviews.draft.empty',
  long: 'specs.expertInterviews.draft.long',
  options: 'specs.expertInterviews.draft.tooManyOptions',
  oneOption: 'specs.expertInterviews.draft.oneOption',
}

export interface DraftQuestionsProps {
  questions: readonly DraftQuestion[]
  busy: boolean
  /** Shows what is missing, once somebody tried to send or save. */
  checked: boolean
  onChange(questions: readonly DraftQuestion[]): void
}

export function DraftQuestions({ questions, busy, checked, onChange }: DraftQuestionsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const list = useRef<HTMLOListElement>(null)
  const added = useRef(0)
  const [said, setSaid] = useState('')
  const n = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  /** After the list is drawn again, the focus goes to what the press was about. */
  const focusOn = (key: string, name: string) => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-draft-question="${key}"] [data-draft="${name}"]`)?.focus())
  const change = (at: number, over: Partial<DraftQuestion>) => onChange(questions.map((q, i) => (i === at ? { ...q, ...over } : q)))
  const move = (at: number, by: -1 | 1) => {
    const key = questions[at]!.key
    onChange(moved(questions, at, at + by))
    setSaid(t('specs.expertInterviews.draft.moved', { place: n(at + by + 1), of: n(questions.length) }))
    const last = at + by === 0 || at + by === questions.length - 1
    focusOn(key, last ? (by < 0 ? 'down' : 'up') : by < 0 ? 'up' : 'down')
  }
  const remove = (at: number) => {
    onChange(questions.filter((_, i) => i !== at))
    setSaid(t('specs.expertInterviews.draft.removed'))
    const next = questions[at + 1] ?? questions[at - 1]
    if (next) focusOn(next.key, 'question')
  }
  const add = () => {
    const key = `new-${++added.current}`
    onChange([...questions, newQuestion(key)])
    focusOn(key, 'question')
  }
  const text = (q: DraftQuestion, at: number, name: 'question' | 'context' | 'example' | 'options', label: string, rows: number, max: number, problem: DraftProblem | null) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${q.key}-${name}`} className="text-label-sm font-medium">{label}</label>
      <textarea id={`${id}-${q.key}-${name}`} rows={rows} dir="auto" maxLength={max} value={q[name]} disabled={busy} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-${q.key}-problem` : undefined} onChange={(event) => change(at, { [name]: event.target.value })} className={FIELD} data-draft={name} />
    </div>
  )
  const L = EXPERT_INTERVIEW_LIMITS
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p role="status" className="sr-only">{said}</p>
      <ol role="list" ref={list} className="flex min-w-0 flex-col gap-3" data-draft-questions={questions.length}>
        {questions.map((q, at) => {
          const problem = checked ? draftProblem(q) : null
          const of = problem === 'options' || problem === 'oneOption' ? 'options' : 'question'
          return (
            <li key={q.key} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-draft-question={q.key}>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <h3 className="text-label font-semibold">{t('specs.expertInterviews.draft.number', { number: n(at + 1) })}</h3>
                <div className="flex gap-1.5">
                  <button type="button" className={ICON} disabled={busy || at === 0} onClick={() => move(at, -1)} aria-label={t('specs.expertInterviews.draft.up', { number: n(at + 1) })} data-draft="up"><ArrowUp className="size-4" aria-hidden="true" /></button>
                  <button type="button" className={ICON} disabled={busy || at === questions.length - 1} onClick={() => move(at, 1)} aria-label={t('specs.expertInterviews.draft.down', { number: n(at + 1) })} data-draft="down"><ArrowDown className="size-4" aria-hidden="true" /></button>
                  <button type="button" className={ICON} disabled={busy} onClick={() => remove(at)} aria-label={t('specs.expertInterviews.draft.remove', { number: n(at + 1) })} data-draft="remove"><Trash2 className="size-4" aria-hidden="true" /></button>
                </div>
              </div>
              {q.about && <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">{t('specs.expertInterviews.card.about')} <span dir="auto">{q.about}</span></p>}
              {text(q, at, 'question', t('specs.expertInterviews.draft.question'), 2, L.questionChars, of === 'question' ? problem : null)}
              {text(q, at, 'context', t('specs.expertInterviews.draft.context'), 2, L.contextChars, null)}
              {text(q, at, 'example', t('specs.expertInterviews.draft.example'), 2, L.exampleChars, null)}
              {text(q, at, 'options', t('specs.expertInterviews.draft.options'), Math.max(2, q.options.split('\n').length), L.options * (L.optionChars + 1), of === 'options' ? problem : null)}
              {problem && <p id={`${id}-${q.key}-problem`} className="text-label-sm text-destructive" data-draft-problem={problem}>{t(PROBLEMS[problem], { max: problem === 'options' ? L.options : L.questionChars })}</p>}
            </li>
          )
        })}
        <li className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1 p-4 text-label-sm`} data-draft-last="">
          <p className="min-w-0 font-medium wrap-anywhere">{t('specs.expertInterviews.last')}</p>
          <p className="text-foreground/70">{t('specs.expertInterviews.draft.last')}</p>
        </li>
      </ol>
      {questions.length < L.questions && <SecondaryButton className="min-h-11 w-fit" disabled={busy} onClick={add} data-draft-add="">{t('specs.expertInterviews.draft.add')}</SecondaryButton>}
    </div>
  )
}
