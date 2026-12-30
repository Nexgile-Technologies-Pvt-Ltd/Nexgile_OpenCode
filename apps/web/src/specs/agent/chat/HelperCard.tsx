/**
 * LIV-4: a card for each helper of an answer: what it looks into, how it stands and for how long, and the step it is at or why it
 * did not finish. It opens its steps and what it told the agent. While it works, **Stop this one** ends it alone; the button
 * stands where the state is, on hover and focus, and beside it on a touch screen.
 *
 * Once all of them have ended the cards are one line, "3 helpers, 2 min 40 s", which opens; it stays open for somebody who opened
 * a card while they worked. In the copy of a chat (AGT-6) the cards say only that there were helpers and how they ended.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { Circle, CircleCheck, CircleX, CirclePause, type LucideIcon } from 'lucide-react'
import { useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { AnswerMarkdown } from './AnswerMarkdown'
import type { ChatPlace } from './answer'
import { helperKey, helperLine, helpersLine, helpersOver, helpersTime, helperStateWords, helperTitle, isHelperOver, type HelperNote, type HelperResult, type ShownHelper } from './helpers'
import { setPartOpen, useOpenPart, type AnswerPart } from './open-parts'
import { NO_STEPS, type AnswerSteps } from './progress'
import { FoldLine, StepList } from './StepsLine'
import { GoesOn, PRESSED } from './TodoCard'

/** What the cards of the open chat need: what was read of each helper, and what a press does. */
export interface HelperActions {
  notes: Readonly<Record<string, HelperNote>>
  /** Reads what a helper told the agent. */
  onRead(messageId: string, helperId: string): void
  onStop(messageId: string, helperId: string): void
}

const ICONS: Record<Exclude<ShownHelper['state'], 'running'>, { icon: LucideIcon; mark: string }> = {
  waiting: { icon: Circle, mark: 'text-foreground/65' },
  done: { icon: CircleCheck, mark: 'text-success' },
  failed: { icon: CircleX, mark: 'text-destructive' },
  stopped: { icon: CirclePause, mark: 'text-info' },
}

function Mark({ state }: { state: ShownHelper['state'] }) {
  if (state === 'running') return <GoesOn />
  const { icon: Icon, mark } = ICONS[state]
  return <Icon aria-hidden="true" className={`size-4 shrink-0 ${mark}`} />
}

/** What it told the agent: material for the answer, in the helper's words, so it says whose they are. */
function Told({ result, place, onRead }: { result: HelperResult | undefined; place: ChatPlace | null; onRead(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const wanted = result === undefined
  useEffect(() => {
    if (wanted) onRead()
  }, [wanted, onRead])
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-helper-told={result?.status ?? 'reading'}>
      <h4 id={id} className="font-medium text-foreground/80">{t('specs.agent.chat.helpers.told')}</h4>
      {result?.status === 'ready' ? (
        // a long one scrolls in itself, as the list of steps does
        <div role="region" aria-labelledby={id} tabIndex={0} className={`relative max-h-80 min-w-0 overflow-y-auto overscroll-contain rounded-sm border-s border-border ps-3 pe-1 ${PRESSED}`}>
          {result.told.result ? <AnswerMarkdown text={result.told.result} citations={result.told.citations} place={place} /> : <p>{t('specs.agent.chat.helpers.line.empty')}</p>}
        </div>
      ) : result?.status === 'failed' ? (
        <p className="flex flex-wrap items-baseline gap-x-2" role="status">
          {t('specs.agent.chat.helpers.toldFailed')}
          <button type="button" className={`rounded-sm font-medium underline decoration-foreground/40 underline-offset-2 hover:text-accent ${PRESSED}`} onClick={onRead} data-helper-told-again="">{t('specs.agent.chat.progress.stepsAgain')}</button>
        </p>
      ) : (
        <p role="status">{t('specs.agent.chat.helpers.toldReading')}</p>
      )}
    </section>
  )
}

/**
 * The head of a card: in the narrow panel beside a document the title, and under it the state with the step; where there is room
 * the state stands at the end of the title's line. The step is one line, so that four cards leave the answer in sight; it is whole
 * in the steps of the opened card.
 */
function Head({ helper, steps, now, isSwapped }: { helper: ShownHelper; steps: AnswerSteps; now: number; /** On hover and focus a button stands where the state is. */ isSwapped: boolean }) {
  const { t } = useTranslation()
  const line = helperLine(helper, steps, t)
  const isStep = !isHelperOver(helper)
  return (
    <span className="flex min-w-0 flex-1 items-start gap-2">
      <span className="flex h-[1.5em] shrink-0 items-center"><Mark state={helper.state} /></span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 leading-normal @xs:gap-x-3">
        <span className="min-w-0 basis-full font-semibold text-foreground wrap-anywhere @xs:flex-1 @xs:basis-0" dir="auto" data-helper-title="">{helperTitle(helper, t)}</span>
        <span
          className={`shrink-0 tabular-nums ${helper.state === 'failed' ? 'font-medium text-destructive' : 'text-foreground/80'} ${isSwapped ? '@xs:pointer-fine:group-hover:opacity-0 @xs:pointer-fine:group-focus-within:opacity-0 @xs:finger:opacity-0' : ''}`}
          data-helper-state-words=""
        >
          {helperStateWords(helper, now, t)}
        </span>
        {line !== null && (
          <span
            className={`min-w-0 text-foreground/70 ${isStep ? 'flex-1 truncate @xs:flex-none @xs:basis-full' : 'basis-full wrap-anywhere'}`}
            dir="auto"
            title={isStep ? line : undefined}
            data-helper-line=""
          >
            {line}
          </span>
        )}
      </span>
    </span>
  )
}

export interface HelperCardsProps {
  message: Pick<AgentChatMessage, 'id' | 'createdAt' | 'stepCount' | 'status'>
  helpers: readonly ShownHelper[]
  steps: AnswerSteps | undefined
  place: ChatPlace | null
  now: number
  /** Reads the steps that are missing here. */
  onRead(messageId: string): void
  /** Absent in a copy of a chat: nothing is read or stopped there. */
  actions?: HelperActions | undefined
  onFollow?: (() => void) | undefined
}

function HelperCard({ helper, message, helpers, steps = NO_STEPS, place, now, onRead, actions, onFollow }: HelperCardsProps & { helper: ShownHelper }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, toggle] = useOpenPart(message.id, helper.id as AnswerPart)
  const note = actions?.notes[helperKey(message.id, helper.id)]
  const canStop = actions !== undefined && message.status === 'streaming' && !isHelperOver(helper)
  const isStopping = note?.stop === 'asked'
  const readTold = actions?.onRead
  return (
    <li className="@container min-w-0 rounded-lg border border-border bg-raised" data-helper={helper.id} data-helper-state={helper.state}>
      <div className="group relative flex min-w-0 items-start pointer-coarse:items-center">
        <button
          type="button"
          onClick={() => {
            // the line that the cards become when all have ended opens on what the person looks at
            if (!isOpen) setPartOpen(message.id, 'helpers', true)
            toggle()
          }}
          aria-expanded={isOpen}
          aria-controls={`${id}-more`}
          className={`flex min-w-0 flex-1 rounded-lg px-3 py-1 text-start hover:bg-fill-hover pointer-coarse:min-h-11 pointer-coarse:items-center ${PRESSED} focus-visible:ring-inset`}
          data-helper-open=""
        >
          <Head helper={helper} steps={steps} now={now} isSwapped={canStop} />
        </button>
        {canStop && (
          <button
            type="button"
            aria-label={t(isStopping ? 'specs.agent.chat.helpers.stoppingOf' : 'specs.agent.chat.helpers.stopOf', { title: helperTitle(helper, t) })}
            aria-disabled={isStopping || undefined}
            onClick={() => !isStopping && actions.onStop(message.id, helper.id)}
            className={`shrink-0 rounded-md px-2 font-medium pointer-fine:absolute pointer-fine:end-1.5 pointer-fine:bottom-0.5 pointer-fine:h-6 @xs:pointer-fine:top-0.5 @xs:pointer-fine:bottom-auto pointer-fine:bg-raised pointer-coarse:min-h-11 ${isStopping ? 'text-foreground/70' : 'text-destructive hover:bg-destructive/10 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100 finger:opacity-100'} ${PRESSED}`}
            data-helper-stop=""
          >
            {t(isStopping ? 'specs.agent.chat.helpers.stopping' : 'specs.agent.chat.helpers.stop')}
          </button>
        )}
      </div>
      {note?.stop === 'failed' && !isHelperOver(helper) && <p role="alert" className="px-3 pb-1.5 text-destructive" data-helper-stop-failed="">{t('specs.agent.chat.helpers.stopFailed')}</p>}
      <div id={`${id}-more`} hidden={!isOpen} className="flex min-w-0 flex-col gap-2 border-t border-border px-3 py-2">
        {isOpen && (
          <>
            <StepList message={message} steps={steps} place={place} onRead={onRead} helper={helper.id} onFollow={onFollow} />
            {helper.hasResult && readTold && <Told result={note?.result} place={place} onRead={() => readTold(message.id, helper.id)} />}
          </>
        )}
      </div>
    </li>
  )
}

export function HelperCards(props: HelperCardsProps) {
  const { t } = useTranslation()
  const { helpers, message, now } = props
  if (helpers.length === 0) return null
  const cards = (
    <ul aria-label={t('specs.agent.chat.helpers.label')} className="flex min-w-0 flex-col gap-1 text-label-sm" data-answer-helpers={helpers.length}>
      {helpers.map((helper) => <HelperCard key={helper.id} {...props} helper={helper} />)}
    </ul>
  )
  if (!helpersOver(helpers)) return cards
  return (
    <FoldLine messageId={message.id} part="helpers" words={helpersLine(helpers, t)} time={helpersTime(helpers, now, t)}>
      {cards}
    </FoldLine>
  )
}
