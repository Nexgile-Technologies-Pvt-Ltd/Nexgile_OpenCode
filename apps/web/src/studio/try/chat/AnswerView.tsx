/** What one model made of a message (CHT-6): its words with the sources, what it looked up and did, whom it asks, and why there is no answer. */
import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TrySource } from '@nexgile/agent-spec/studio-link'
import { SecondaryButton } from '../../../pages/page-parts'
import { Problem, Reading } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { Ask, askTitle } from '../Asks'
import { CodeRuns } from '../CodeRuns'
import { BY_AREA, FitOfStep, whyHeld } from '../FitOfStep'
import { Held } from '../Held'
import { ListsOfStep } from '../ListsOfStep'
import { Memory, Opens, QUIET, Tool } from '../StepCard'
import { runsAtOf, WrittenFiles } from '../WrittenFiles'
import { isOpen } from '../steps'
import { TableOfTool, tableIn } from '../TableOfTool'
import type { Say } from '../use-saying'
import { ASK_STATES, failureWords } from '../words'
import { AnswerText } from './AnswerText'
import { numbersOf } from './chat-words'
import { ratingOf } from './rating'
import { SheetCards, type SheetsOfColumn } from './SheetCards'
import { answerIn, isOpenTry, namedOrLast, type SeenAnswer } from './talk'
import { WasItRight } from './WasItRight'

export interface AnswerViewProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  model: PackageModel
  one: SeenAnswer
  /** Why the page could not read it. */
  error: unknown
  /** The last answer of its column: the numbers of any other stand below it, and those of the last one in the head of the column. */
  isLast: boolean
  mayEdit: boolean
  /** The message, and whether it is the first one of the conversation. */
  question: string
  isFirst: boolean
  /** Null: nobody can send the message again now. */
  onAgain: (() => void) | null
  onSource(source: TrySource): void
  onAsked(tryId: string): void
  sheets: SheetsOfColumn
}

export const AnswerView = memo(function AnswerView({ client, params, model, one, error, isLast, mayEdit, question, isFirst, onAgain, onSource, onAsked, sheets }: AnswerViewProps) {
  const { t } = useTranslation()
  const { try: tried, seen } = one
  const tryId = tried.id
  const once = useOnce()
  const say = useCallback<Say>(async (what) => {
    const { number } = await once(what, (idempotencyKey) => client.call('studio.tries.say', { params: { ...params, tryId }, body: { what } }, { idempotencyKey }))
    onAsked(tryId)
    return number
  }, [client, params, tryId, once, onAsked])
  if (!seen) {
    return error === null
      ? <Reading text={t(tried.state === 'waiting' ? 'studio.try.page.notTaken' : 'studio.try.chat.reading', { runtime: tried.runtime.name })} />
      : <Problem error={error} onRetry={() => onAsked(tryId)} />
  }
  const answer = answerIn(seen)
  const isWritten = isOpenTry(tried)
  const { failure, result, said, steps } = seen
  const problem = result?.problem ?? null
  const [open, over] = [answer.asks.filter(isOpen), answer.asks.filter((ask) => !isOpen(ask))]
  const [memory, code] = [steps.flatMap((step) => step.memory ?? []), steps.flatMap((step) => step.code ?? [])]
  /** An answer that was written again is held against the sources again. */
  const held = steps.findLast((step) => step.sentences)?.sentences
  const fit = steps.findLast((step) => step.fit)?.fit
  const lists = steps.findLast((step) => step.lists)?.lists
  const has = answer.text !== '' || open.length > 0 || answer.sheets.length > 0
  const tables = answer.by === 'area' ? [] : namedOrLast(answer, isWritten, (tool) => tableIn(model, tool))
  return (
    <div className="flex min-w-0 flex-col gap-2" data-answer={tryId} data-answer-state={tried.state}>
      {over.map((ask) => (
        <details key={ask.id} className={QUIET.all} data-ask-over={ask.state}>
          <summary className={QUIET.head}><Opens look={QUIET} /><span dir="auto" className="min-w-0 wrap-anywhere">{askTitle(t, ask, model)} · {t(ASK_STATES[ask.state])}</span></summary>
          <Ask ask={ask} model={model} said={said} onSay={null} />
        </details>
      ))}
      {answer.text !== '' && <AnswerText text={answer.text} sources={answer.sources} isWritten={isWritten && open.length === 0} onSource={onSource} />}
      {answer.sheets.length > 0 && <SheetCards made={answer.sheets} sheets={sheets} />}
      {held && held.claims > 0 && !isWritten && <Held sentences={held} />}
      {tables.map(({ tool, found }) => (
        <div key={tool.key} className="flex min-w-0 flex-col gap-2">
          <TableOfTool tool={tool} answer={found} model={model} />
          {!isWritten && ratingOf(one, tool, { question, isFirst, model }).map((rating) => <WasItRight key={rating.of.read} {...rating} look="line" />)}
        </div>
      ))}
      {answer.by === 'area' && <p className="text-label-sm text-secondary" data-by-area="">{t(BY_AREA[whyHeld(fit)])}</p>}
      {fit?.became === 'part' && <FitOfStep fit={fit} />}
      {isWritten && !has && <Reading text={t(tried.state === 'waiting' ? 'studio.try.page.notTaken' : 'studio.try.chat.thinks', { runtime: tried.runtime.name })} />}
      {open.map((ask) => <Ask key={ask.id} ask={ask} model={model} said={said} onSay={mayEdit && tried.state === 'running' ? say : null} />)}
      {failure && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-destructive/40 p-2" data-answer-failure={failure.reason}>
          <p className="text-destructive">{failureWords(t, failure)}</p>
          {failure.message && <p dir="auto" className="text-label-sm wrap-anywhere">{failure.message}</p>}
        </div>
      )}
      {problem && !failure && <p dir="auto" className="rounded-md border border-destructive/40 p-2 text-destructive wrap-anywhere" data-answer-problem={problem.code}>{problem.message}</p>}
      {tried.state === 'stopped' && !failure && <p className="text-secondary" data-answer-stopped="">{t(answer.text === '' ? 'studio.try.chat.stoppedBefore' : 'studio.try.chat.stopped')}</p>}
      {!isWritten && !has && !failure && !problem && tried.state === 'done' && <p className="text-secondary" data-answer-empty="">{t('studio.try.chat.empty')}</p>}
      {answer.tools.length + memory.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1 text-secondary" aria-label={t('studio.try.step.tools')}>
          {answer.tools.map((tool) => <Tool key={tool.key} tool={tool} model={model} files={answer.files} look={QUIET} hasTable={tables.some((one) => one.tool.key === tool.key)} />)}
          {memory.map((used, index) => <Memory key={index} used={used} look={QUIET} />)}
        </ul>
      )}
      <CodeRuns runs={code} />
      <WrittenFiles files={steps.flatMap((step) => step.written ?? [])} runsAt={runsAtOf(tried)} />
      {lists && !isWritten && <ListsOfStep lists={lists} model={model} />}
      {(answer.leftOut > 0 || seen.isCut) && <p className="text-secondary">{t('studio.try.chat.leftOut')}</p>}
      {!isLast && !isWritten && <p className="text-label-sm text-secondary" data-answer-numbers="">{numbersOf(t, one, answer)}</p>}
      {onAgain && <SecondaryButton onClick={onAgain} className="w-fit" data-send-again="">{t('studio.try.chat.sendAgain')}</SecondaryButton>}
    </div>
  )
})
