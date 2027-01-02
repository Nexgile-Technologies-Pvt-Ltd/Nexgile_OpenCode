/**
 * One question of Ask and what came of it (USE-10, docs/cloud/company-map-ask.md): what is done now, the number on its card with what can be done next, or why there is
 * none and what can be asked instead. The page of Ask and the chat of Cowork show the same.
 */
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, MoveRight } from 'lucide-react'
import type { MapAnswer, MapAskReason } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { UnderRulesNote } from '@nexgile/ui/chat/under-rules-note'
import { ANSWER_BUTTON, DataAnswerCard, DataAnswerEntryContext, DataAnswerWorkedOutContext, type DataAnswerEntryProps } from '@nexgile/ui/data-answer'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { withCoworkStrings } from '../../app-strings'
import { WhyNot } from '../../cloud/data/kept-parts'
import { wrongCode } from '../../cloud/data/this-is-wrong'
import { LINK } from '../../cloud/looks'
import { SecondaryButton } from '../../pages/page-parts'
import { ButtonWaits } from '../../shell/LoadingState'
import { platform } from '../../shell/platform'
import type { Asked, AskBook } from './ask-book'
import { cannotWords, exampleLabel, exampleQuestion, stepWords } from './ask-words'

// with the parts of the app that it stands on, which nobody needs for a question that no rule stops
const MessageRuleBeforeSend = lazy(() => import('@/components/app-shell/input/structured/MessageRuleRequest').then((module) => ({ default: module.MessageRuleBeforeSend })))
const actionsCode = withCoworkStrings(i18n, () => import('../../cloud/data/AnswerActions'))
const AnswerActions = lazy(actionsCode)
const WorkedOutBelow = lazy(withCoworkStrings(i18n, () => import('../../cloud/data/WorkedOut')))
const WrongDialog = lazy(() => import('./WrongDialog'))
const FromTheMap = lazy(() => import('../chat/FromTheMap'))

export interface AskedPlace {
  orgId: string
  slug: string
  /** Who can go on in a chat of Cowork: not where the answer stands in one already. */
  goOn: ((answer: MapAnswer) => Promise<void>) | null
  /** What no source can answer may be a question for the agent of Cowork. Null: this person has none, or it stands there already. */
  inCowork: ((question: string) => Promise<void>) | null
}
/** The agent of Cowork can do these; for the others nobody has the answer there either. */
const FOR_COWORK: ReadonlySet<MapAskReason> = new Set(['other', 'reason', 'list', 'change', 'missing'])
const TINTED = 'flex min-w-0 flex-col gap-2 rounded-xl border border-info/30 bg-info-tint p-4 text-foreground'
const QUIET = 'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 text-foreground'

export function AskedAnswer({ book, asked, place, onAsk, onOff, hasQuestion = true, before }: {
  book: AskBook
  asked: Asked
  place: AskedPlace
  /** Asks something else that fits; `follows` is the question that it goes on from. */
  onAsk(question: string, follows: string | null): void
  onOff?(): void
  /** In a chat the question stands above it already. */
  hasQuestion?: boolean
  /** What stands under the question, such as the one that it went on from. */
  before?: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  // here, because the answer goes while it is asked again, and the button that had the focus with it
  const [isWritten, setWritten] = useState(false)
  const written = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (isWritten) written.current?.focus({ preventScroll: true }) }, [isWritten])
  const { question, state, answer, problem, asks, underRules } = asked
  const Box = hasQuestion ? 'article' : 'div'
  return (
    <Box {...(hasQuestion && { 'aria-labelledby': id })} className="flex min-w-0 scroll-mt-4 flex-col gap-2" data-asked={asked.id} data-asked-state={state === 'done' ? answer!.result : state}>
      {hasQuestion && (
        <h3 id={id} dir="auto" className="text-label-lg font-semibold wrap-anywhere whitespace-pre-line" data-asked-question="">
          {question === null ? t('companyMap.ask.opening') : <TextWithSigns text={question} />}
        </h3>
      )}
      {before}
      {hasQuestion && underRules && <UnderRulesNote underRules={underRules} className="self-start" />}
      {state === 'asking' && <Working book={book} asked={asked} />}
      {state === 'rule' && asks && <Suspense fallback={null}><MessageRuleBeforeSend asked={{ of: asks.of, names: asks.rules }} onAnswer={({ goesOn }) => book.answerRule(asked.id, goesOn)} onCancel={() => book.answerRule(asked.id, null)} /></Suspense>}
      {state === 'stopped' && <div className={QUIET} data-asked-stopped=""><p className="text-label text-secondary">{t('companyMap.ask.stopped')}</p><Again book={book} id={asked.id} /></div>}
      {state === 'failed' && problem && !problem.isSilent && (
        <div className={QUIET} data-asked-problem="">
          <p role="alert" className="text-label wrap-anywhere">{t(problem.key, problem.values)}{problem.contact && ` ${t('chat.hidden.whomToAsk', { contact: problem.contact })}`}</p>
          {problem.isOff ? onOff && <SecondaryButton className="self-start" onClick={onOff}>{t('common.close')}</SecondaryButton>
            : problem.isGone ? question !== null && <SecondaryButton className="self-start" onClick={() => onAsk(question, null)} data-ask-anew="">{t('companyMap.ask.askAnew')}</SecondaryButton>
              : !problem.isFinal && <Again book={book} id={asked.id} />}
        </div>
      )}
      {state === 'done' && answer && <Answer asked={asked} book={book} answer={answer} place={place} onAsk={onAsk} onWrong={() => setWritten(false)} onWritten={() => { setWritten(true); book.again(asked.id) }} />}
      <p ref={written} role="status" tabIndex={-1} className="rounded-sm text-label-sm text-secondary outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-wrong-said="">{isWritten ? t('companyMap.ask.wrongSaved') : null}</p>
    </Box>
  )
}

const Again = ({ book, id }: { book: AskBook; id: string }) => {
  const { t } = useTranslation()
  return <SecondaryButton className="self-start" onClick={() => book.again(id)} data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
}

function Working({ book, asked: { id, step } }: { book: AskBook; asked: Asked }) {
  const { t } = useTranslation()
  // the buttons under the answer come with it, and not after it
  useEffect(() => { void Promise.allSettled([actionsCode(), wrongCode()]) }, [])
  return (
    // the words change with each step: a long one takes two lines, and "Stop" stays where it is
    <div className={`${QUIET} !flex-row items-center`} data-asked-step={step?.do ?? 'begin'} data-answer-waits="">
      <p role="status" className="flex min-w-0 flex-1 items-center gap-2 text-label text-secondary">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" /><span className="min-w-0 wrap-anywhere">{stepWords(step, t)}</span>
      </p>
      <SecondaryButton className="shrink-0" onClick={() => book.stop(id)} data-stop="">{t('companyMap.ask.stop')}</SecondaryButton>
    </div>
  )
}

function Answer({ book, asked: { id }, answer, place, onAsk, onWrong, onWritten }: {
  book: AskBook
  asked: Asked
  answer: MapAnswer
  place: AskedPlace
  onAsk(question: string, follows: string | null): void
  /** Somebody begins to say what is right; `onWritten`: it is kept. */
  onWrong(): void
  onWritten(): void
}) {
  const { t } = useTranslation()
  const [isWrong, setWrong] = useState(false)
  const [isWorkedOut, setWorkedOut] = useState(false)
  const { orgId, slug } = place
  const Entry = useMemo(() => function EntryOfMap(props: DataAnswerEntryProps) { return <Suspense fallback={null}><FromTheMap show="entry" place={{ client: platform, orgId, slug }} {...props} /></Suspense> }, [orgId, slug])
  const workedOut = useMemo(() => ({ show: () => setWorkedOut((was) => !was), isShown: () => isWorkedOut }), [isWorkedOut])
  const { card, connection, result, reasons, closest, which, no } = answer
  if (result === 'card' && card) {
    const from = connection?.name ?? card.connection
    return (
      <div className="flex min-w-0 flex-col gap-1.5" data-asked-answer="">
        <DataAnswerWorkedOutContext.Provider value={workedOut}><DataAnswerEntryContext.Provider value={Entry}><DataAnswerCard
          card={card} hasTitle isStatementClosed
          // with the company map it can be out of several sources, which the card names
          said={from !== '' && <span dir="auto" className="max-w-60 truncate rounded-full bg-fill-selected px-2.5 py-0.5 text-caption font-medium text-secondary" title={from} data-asked-source="">{from}</span>}
          actions={
            <>
              <Suspense fallback={<ButtonWaits />}><AnswerActions place={{ client: platform, orgId: place.orgId, slug: place.slug, workspaceId: null }} card={card} first={card} chat={null} onCard={() => {}} onKept={null} onlyKeep={t('companyMap.ask.keep')} wrong={{ about: { kind: 'asked', id }, note: connection && { source: connection.name, onNote: () => { onWrong(); setWrong(true) } } }} /></Suspense>
              {place.goOn && <GoOn goOn={() => place.goOn!(answer)} />}
            </>
          }
        /></DataAnswerEntryContext.Provider></DataAnswerWorkedOutContext.Provider>
        {isWorkedOut && card.across && <Suspense fallback={null}><WorkedOutBelow place={{ client: platform, orgId: place.orgId, slug: place.slug }} id={card.across.id} /></Suspense>}
        {isWrong && connection && (
          <Suspense fallback={null}>
            <WrongDialog
              orgId={place.orgId} slug={place.slug} connection={connection} tables={card.tables} onClose={() => setWrong(false)}
              onSaved={() => { setWrong(false); onWritten() }}
            />
          </Suspense>
        )}
      </div>
    )
  }
  if (result === 'which' && which) {
    return (
      <div className={TINTED} data-asked-which="">
        <p className="text-label wrap-anywhere" dir="auto">{which.question ?? t('companyMap.ask.which')}</p>
        <ul role="list" className="flex flex-wrap gap-2">{which.options.map((option) => <li key={option} className="min-w-0"><SecondaryButton className="h-auto min-h-9 max-w-full whitespace-normal wrap-anywhere" onClick={() => onAsk(option, id)} data-which-option=""><bdi>{option}</bdi></SecondaryButton></li>)}</ul>
      </div>
    )
  }
  return (
    <div className={TINTED} data-asked-none={no ? no.why : reasons.map(({ why }) => why).join(' ')}>
      {no ? <WhyNot no={no} /> : <p className="text-label wrap-anywhere">{cannotWords(reasons, t)}</p>}
      {closest.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-label" data-closest="">
          <span>{t('companyMap.ask.closest')}</span>
          <ul role="list" className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
            {closest.map((example) => <li key={`${example.kind} ${example.text}`} className="min-w-0"><button type="button" className={`${LINK} text-start text-label wrap-anywhere pointer-coarse:min-h-11`} title={exampleQuestion(example, t)} onClick={() => onAsk(exampleQuestion(example, t), null)} data-closest-one=""><bdi>{exampleLabel(example, t)}</bdi></button></li>)}
          </ul>
        </div>
      )}
      {no && <Again book={book} id={id} />}
      {!no && place.inCowork && reasons.some(({ why }) => FOR_COWORK.has(why)) && <SecondaryButton className="self-start" onClick={() => void place.inCowork!(answer.question)} data-ask-in-cowork="">{t('companyMap.ask.inCowork')}</SecondaryButton>}
    </div>
  )
}

function GoOn({ goOn }: { goOn(): Promise<void> }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" className={ANSWER_BUTTON} disabled={busy} onClick={() => { setBusy(true); void goOn().finally(() => setBusy(false)) }} data-go-on-in-cowork="">
      <MoveRight aria-hidden="true" className="rtl:rotate-180" />{t('companyMap.ask.goOn')}
    </button>
  )
}
