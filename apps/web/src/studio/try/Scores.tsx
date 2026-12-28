/** What a step with a score came to (FLW-6): how sure each class is, a list in its order, and the answers that were scored until one was good enough. */
import { useId, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Star } from 'lucide-react'
import type { Step } from '@nexgile/agent-spec/schema'
import type { StopOfImprove } from '@nexgile/agent-spec/scores'
import type { TryAnswer, TryStep, TryValue } from '@nexgile/agent-spec/studio-link'
import { FOCUS } from '../changes/parts'
import { decisionWords, valueWords, type Field, type Fields } from '../tests/values'
import { numberWords } from '../words'
import { Shown } from './parts'

const isGroup = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const groupsOf = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.filter(isGroup) : [])
/** What came out, when all of it was sent. */
const wholeOf = (output: TryValue | null): Fields | null => (output && 'value' in output && isGroup(output.value) ? output.value : null)
const entryWords = (t: TFunction, entry: unknown): string => (isGroup(entry) ? decisionWords(t, entry, []) : valueWords(t, entry, undefined))

/** What the words of a class are taken from: the step, or as much of it as its file has while somebody changes it. */
type ClassesOf = Exclude<Step, { kind: 'classify' }> | { kind: 'classify'; classes: readonly { id: string; title: string }[] }
/** The title of a class, or its name in the files when the package does not have it any more. */
const classTitle = (step: ClassesOf | null, id: string): string => (step?.kind === 'classify' ? step.classes.find((one) => one.id === id)?.title : undefined) ?? id
export const scoreWords = (t: TFunction, { score, most }: Pick<TryAnswer, 'score' | 'most'>): string =>
  most === null ? numberWords(score) : t('studio.try.scores.of', { score: numberWords(score), most: numberWords(most) })
/** The answer that went on: the highest score, and of two that are the same the earlier one. */
export const bestOf = (answers: readonly TryAnswer[]): TryAnswer | null => answers.reduce<TryAnswer | null>((best, one) => (best === null || Number(one.score) > Number(best.score) ? one : best), null)

/** What a closed step with a score says in one line. Null: the step is none, or did not end. */
export function scoreLine(t: TFunction, { kind, output }: Pick<TryStep, 'kind' | 'output'>, step: ClassesOf | null): string | null {
  const said = wholeOf(output)
  if (said === null) return null
  switch (kind) {
    case 'classify': return groupsOf(said.scores).map((one) => t('studio.try.scores.class', { title: classTitle(step, textOf(one.class)), score: numberWords(textOf(one.score)) })).join(' · ') || null
    case 'rank': return said.best === undefined ? t('studio.try.scores.nothingToRank') : t('studio.try.scores.first', { entry: entryWords(t, said.best) })
    case 'improve': return t('studio.try.scores.best', { score: scoreWords(t, { score: textOf(said.score), most: textOf(said.most) || null }), count: groupsOf(said.answers).length })
    default: return null
  }
}

/** The score of the answer that went on, such as "4.6 of 5". Null: the step does not try until an answer is good enough. */
export function bestLine(t: TFunction, { kind, output }: Pick<TryStep, 'kind' | 'output'>): string | null {
  const said = kind === 'improve' ? wholeOf(output) : null
  return said && textOf(said.score) ? scoreWords(t, { score: textOf(said.score), most: textOf(said.most) || null }) : null
}

/** So many scores of answers stand side by side on a card. */
const ON_CARD = 5
/** The scores of these answers in their order. Where there are too many, the best ones, and of two that are the same the earlier one. */
export function scoresOnCard(answers: readonly Fields[]): { shown: { number: number; score: string; isBest: boolean }[]; more: number } {
  const scored = answers.map((one) => ({ number: Number(one.number), score: textOf(one.score) })).filter(({ score }) => score !== '')
  const best = [...scored].sort((one, other) => Number(other.score) - Number(one.score) || one.number - other.number)
  const kept = new Set(best.slice(0, ON_CARD))
  return { shown: scored.filter((one) => kept.has(one)).map((one) => ({ ...one, isBest: one === best[0] })), more: scored.length - kept.size }
}

/** The first entries of a list in its order: the card has two lines. */
const FIRST_ENTRIES = 3

/** On the card of a step, in place of `what`, which says what it does. A screen reader hears also that this comes from the newest try. */
export function ScoresOnCard({ scored, step, what }: { scored: Pick<TryStep, 'kind' | 'output'>; step: ClassesOf | null; what: string }) {
  const { t } = useTranslation()
  const said = wholeOf(scored.output)
  if (said === null) return what
  const inTry = <span className="sr-only">{t('studio.classes.last.title')}: </span>
  if (scored.kind === 'improve') {
    const { shown, more } = scoresOnCard(groupsOf(said.answers))
    if (shown.length === 0) return what
    return (
      <>
        <span className="block whitespace-nowrap" data-card-scores={shown.length}>
          {inTry}
          {shown.map(({ number, score, isBest }) => (
            <span key={number} className={`me-1 inline-block rounded border px-1.5 align-top leading-4 tabular-nums ${isBest ? 'border-accent bg-fill-selected font-semibold text-foreground' : 'border-border'}`} data-best={isBest || undefined}>{numberWords(score)}</span>
          ))}
          {more > 0 && <span>{t('studio.classes.last.more', { count: more })}</span>}
        </span>
        {what}
      </>
    )
  }
  const line = scored.kind === 'rank'
    ? groupsOf(said.entries).slice(0, FIRST_ENTRIES).map((one) => t('studio.try.scores.class', { title: entryWords(t, one.entry), score: numberWords(textOf(one.score)) })).join(' · ')
    : scoreLine(t, scored, step)
  return line ? <span data-card-scores="">{inTry}{line}</span> : what
}

/** Null: there is nothing of a score to show, and the step shows its output like any other. */
export function hasScores({ kind, output }: Pick<TryStep, 'kind' | 'output'>): boolean {
  return (kind === 'classify' || kind === 'rank' || kind === 'improve') && wholeOf(output) !== null
}

const STOPPED: Readonly<Record<StopOfImprove, string>> = {
  good: 'studio.try.scores.stopped.good', most: 'studio.try.scores.stopped.most', no_gain: 'studio.try.scores.stopped.no_gain', budget: 'studio.try.scores.stopped.budget',
}
const isStop = (value: unknown): value is StopOfImprove => typeof value === 'string' && Object.hasOwn(STOPPED, value)

/** The output of a step with a score. `fields`: what the agent of `improve` answers. */
export function ScoredOutput({ step: { kind, output }, inPackage, fields }: { step: Pick<TryStep, 'kind' | 'output'>; inPackage: ClassesOf | null; fields: readonly Field[] }) {
  const { t } = useTranslation()
  const said = wholeOf(output)
  if (said === null) return null
  if (kind === 'classify') return <ClassScores said={said} step={inPackage} />
  if (kind === 'rank') return <Order said={said} />
  return (
    <>
      {isStop(said.stopped) && <p data-stopped={said.stopped}>{t(STOPPED[said.stopped])}</p>}
      {said.best !== undefined && <Shown label={t('studio.try.scores.bestAnswer')} value={{ value: said.best }} fields={fields} name="output" />}
    </>
  )
}

function Titled({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-label-sm font-medium text-secondary">{title}</p>
      {children}
    </div>
  )
}

/** A bar says nothing that the number beside it does not say. */
const Bar = ({ score }: { score: string }) => (
  <span aria-hidden="true" className="h-1.5 min-w-0 self-center overflow-hidden rounded-full bg-sunken">
    <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(1, Number(score) || 0)) * 100}%` }} />
  </span>
)

function ClassScores({ said, step }: { said: Fields; step: ClassesOf | null }) {
  const { t } = useTranslation()
  const isSetRight = typeof said.said === 'string'
  return (
    <Titled title={t('studio.try.scores.classes')}>
      <ul role="list" className="flex min-w-0 flex-col gap-1" data-class-scores="">
        {groupsOf(said.scores).map((one) => {
          const [id, score] = [textOf(one.class), textOf(one.score)]
          return (
            <li key={id} className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-x-3" data-class={id} data-chosen={id === said.class || undefined}>
              <span dir="auto" className={`wrap-anywhere ${id === said.class ? 'font-medium' : ''}`}>{classTitle(step, id)}</span>
              <Bar score={score} />
              <span className={`tabular-nums ${id === said.class ? 'font-medium' : ''}`}>{numberWords(score)}</span>
            </li>
          )
        })}
      </ul>
      {isSetRight && <p className="text-label-sm text-secondary">{t('studio.try.scores.before', { score: numberWords(textOf(said.said)) })}</p>}
      {textOf(said.reason) && <p dir="auto" className="wrap-anywhere">{textOf(said.reason)}</p>}
    </Titled>
  )
}

function Order({ said }: { said: Fields }) {
  const { t } = useTranslation()
  const entries = groupsOf(said.entries)
  if (entries.length === 0) return <p className="text-secondary">{t('studio.try.scores.nothingToRank')}</p>
  return (
    <Titled title={t('studio.try.scores.order')}>
      <ol role="list" tabIndex={0} aria-label={t('studio.try.scores.order')} className={`flex max-h-80 min-w-0 flex-col gap-1.5 overflow-auto rounded-md ${FOCUS}`} data-order={entries.length}>
        {entries.map((one, index) => (
          <li key={index} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2">
            <span className="text-secondary tabular-nums">{t('studio.try.scores.place', { place: numberWords(String(one.place)) })}</span>
            <span className="flex min-w-0 flex-col">
              <span dir="auto" className="wrap-anywhere">{entryWords(t, one.entry)}</span>
              {textOf(one.reason) && <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{textOf(one.reason)}</span>}
            </span>
            <span className="tabular-nums">{numberWords(textOf(one.score))}</span>
          </li>
        ))}
      </ol>
    </Titled>
  )
}

/** The answers side by side with their scores. The chosen one is shown below, first the one that went on. */
export function Answers({ answers, fields }: { answers: readonly TryAnswer[]; fields: readonly Field[] }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<number | null>(null)
  const best = bestOf(answers)
  if (best === null) return null
  const shown = answers.find(({ number }) => number === chosen) ?? best
  return (
    <Titled title={t('studio.try.scores.answers')}>
      <ul role="list" aria-label={t('studio.try.scores.answers')} className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2" data-answers={answers.length}>
        {answers.map((one) => (
          <li key={one.number} className="flex min-w-0">
            <button
              type="button" aria-pressed={one === shown} aria-controls={id} onClick={() => setChosen(one.number)} data-answer={one.number} data-best={one === best || undefined}
              className={`flex w-full min-w-0 flex-col items-center gap-0.5 rounded-lg border px-2 py-1.5 text-center hover:bg-fill-hover ${one === shown ? 'border-accent bg-fill-selected' : 'border-border'} ${FOCUS}`}
            >
              <span className="text-label-sm text-secondary">{t('studio.try.scores.answer', { number: numberWords(one.number) })}</span>
              <span className="font-medium tabular-nums">{scoreWords(t, one)}</span>
              {one === best && <span className="inline-flex items-center gap-1 text-label-sm"><Star aria-hidden="true" className="size-3" />{t('studio.try.scores.isBest')}</span>}
            </button>
          </li>
        ))}
      </ul>
      <div id={id} className="flex min-w-0 flex-col gap-2 rounded-md bg-sunken p-2" data-answer-shown={shown.number}>
        <Shown label={t('studio.try.scores.answer', { number: numberWords(shown.number) })} value={shown.output} fields={fields} name="answer" />
        <Shown label={t('studio.try.scores.why')} value={shown.reason ? { value: shown.reason } : null} fields={[]} name="reason" />
      </div>
    </Titled>
  )
}
