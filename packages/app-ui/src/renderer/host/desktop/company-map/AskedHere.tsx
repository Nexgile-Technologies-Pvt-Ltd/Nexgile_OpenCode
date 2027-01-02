/**
 * What a chat on this computer asked the company map, and what came of it (USE-2, docs/desktop/company-map.md): the same card and the same words as on the page Ask of the web app.
 *
 * The chat keeps which question it was, and nothing of the answer. That lives in the memory of the app (`cloud/own-map.ts` of the engine), so after the app was closed the card says that nothing
 * is kept and counts again when the person wants it. What goes on from an answer here (one of several meanings, something else that can be answered) is shown in its place.
 */
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { ANSWER_BUTTON, DataAnswerCard, Spinner } from '@nexgile/ui'
import { budgetEndedWords } from '@nexgile/ui/budget-ended'
import { UnderRulesNote } from '@nexgile/ui/chat/under-rules-note'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import type { MapAnswer, OwnMapAsked, OwnMapCall, OwnMapProblem, OwnMapStep } from '@nexgile/shared/cloud/company-map'
import { pointInWords } from '@nexgile/shared/databases/point-words'
import { SignIn } from '@/components/chat-to-cloud/parts'
import { cannotWords, exampleLabel, exampleQuestion, numberWords, problemWords, refusedWords, stepWords } from '@/components/company-map/asked-words'
import { noAnswerWords } from '@/components/databases/no-answer-words'
import { Button } from '@/components/ui/button'

// with the parts of a chat's line, which nobody needs for a question that no rule stops
const MessageRuleBeforeSend = lazy(() => import('@/components/app-shell/input/structured/MessageRuleRequest').then((module) => ({ default: module.MessageRuleBeforeSend })))

const TINTED = 'flex min-w-0 flex-col gap-2 rounded-xl border border-info/30 bg-info-tint p-4 text-foreground'
const QUIET = 'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 text-foreground'
const STEP_MS = 700

/** What somebody went on to from a question, while the app runs: they find it again when they come back to the chat. */
const wentOnTo = new Map<string, string>()

type Ask = Omit<Extract<OwnMapCall, { do: 'ask' }>, 'do' | 'orgId'>
/** `reading`: what the app knows is on its way. `unknown`: it knows nothing any more. */
export type Now = { id: string; state: 'reading' | 'unknown' } | { id: string; state: 'asking'; question: string | null } | { id: string; state: 'over'; asked: OwnMapAsked; /** The person pressed something for it, and hears what came out. */ isNew: boolean }

export default function AskedHere({ id: first, organisation }: { id: string; organisation: string }) {
  const api = window.electronAPI
  const [now, setNow] = useState<Now>(() => ({ id: wentOnTo.get(first) ?? first, state: 'reading' }))
  const box = useRef<HTMLDivElement>(null)
  /** Only the last thing that somebody wanted counts. */
  const turn = useRef(0)
  useEffect(() => () => { turn.current += 1 }, [])

  const over = (mine: number, asked: Promise<OwnMapAsked | null>, id: string, isNew: boolean) => {
    void asked.catch(() => null).then((found) => { if (turn.current === mine) setNow(found ? { id, state: 'over', asked: found, isNew } : { id, state: 'unknown' }) })
  }
  const at = now.id
  useEffect(() => {
    if (now.state !== 'reading') return
    const mine = ++turn.current
    void api.ownCompanyMap({ do: 'look', id: at }).catch(() => null).then((found) => {
      if (turn.current !== mine) return
      if (found !== 'asking') return setNow(found ? { id: at, state: 'over', asked: found, isNew: false } : { id: at, state: 'unknown' })
      setNow({ id: at, state: 'asking', question: null })
      over(mine, api.ownCompanyMap({ do: 'wait', id: at }), at, false)
    })
  }, [api, at, now.state])

  const ask = (what: Ask) => {
    const question = what.question ?? (now.state === 'over' ? now.asked.question : null)
    if (what.id !== first) wentOnTo.set(first, what.id)
    setNow({ id: what.id, state: 'asking', question })
    // the button that was pressed goes
    box.current?.focus({ preventScroll: true })
    over(++turn.current, api.ownCompanyMap({ do: 'ask', orgId: organisation, ...what }), what.id, true)
  }
  /** Words that had no answer go along: where somebody had to sign in first, nobody else knows them. */
  const again = () => {
    const said = now.state === 'over' && !('answer' in now.asked.end) ? now.asked : null
    ask({ id: now.id, ...(said?.question != null && { question: said.question, follows: said.follows }) })
  }
  return (
    <AskedView
      box={box} now={now} onAgain={again} onRule={(rules) => ask({ id: now.id, rules })} onStopped={(asked) => setNow({ id: now.id, state: 'over', asked: { ...asked, end: { stopped: true } }, isNew: false })}
      onAsk={(question, follows) => ask({ id: crypto.randomUUID(), question, follows })}
    />
  )
}

export function AskedView({ box, now, onAsk, onAgain, onRule, onStopped }: {
  /** It takes the focus of a button that goes when it is pressed. */
  box?: Ref<HTMLDivElement>
  now: Now
  /** Asks something else; `follows` is the question that it goes on from. */
  onAsk(question: string, follows: string | null): void
  onAgain(): void
  /** What somebody says to a rule for messages that asks first. */
  onRule(rules: NonNullable<Ask['rules']>): void
  /** They said that the words do not go. */
  onStopped(asked: OwnMapAsked): void
}) {
  const { t, i18n } = useTranslation()
  const name = useId()
  const asked = now.state === 'over' ? now.asked : null
  const question = asked?.question ?? (now.state === 'asking' ? now.question : null)
  const answer = asked && 'answer' in asked.end ? asked.end.answer : null
  const number = answer?.card ? numberWords(answer.card, i18n.resolvedLanguage ?? i18n.language) : null
  return (
    <div ref={box} tabIndex={-1} role="group" aria-labelledby={name} className="flex min-w-0 flex-col gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent" data-asked={now.id} data-asked-state={answer ? answer.result : asked ? Object.keys(asked.end)[0] : now.state}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <p id={name} dir="auto" className="m-0 text-label font-semibold wrap-anywhere whitespace-pre-line" data-asked-question="">{question === null ? t('dataAnswer.title') : <TextWithSigns text={question} />}</p>
        {asked?.organisation && <span dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-asked-organisation="">{asked.organisation.name}</span>}
      </div>
      {asked?.underRules && <UnderRulesNote underRules={asked.underRules} className="self-start" />}
      {now.state === 'reading' && <Said><Spinner className="text-caption" />{t('dataAnswer.reading')}</Said>}
      {now.state === 'unknown' && <div className={QUIET} data-asked-not-kept=""><p className="m-0 text-label text-secondary wrap-anywhere">{t('companyMap.ask.notKept')}</p><Go onClick={onAgain} data-count-again="">{t('companyMap.ask.countAgain')}</Go></div>}
      {now.state === 'asking' && <Working id={now.id} />}
      {asked && 'stopped' in asked.end && <div className={QUIET} data-asked-stopped=""><p className="m-0 text-label text-secondary">{t('companyMap.ask.stopped')}</p><TryAgain onClick={onAgain} /></div>}
      {asked && 'asks' in asked.end && <Rule asks={asked.end.asks} onAnswer={onRule} onCancel={() => onStopped(asked)} />}
      {asked && 'refused' in asked.end && <Refused words={refusedWords(asked.end.refused)} onAgain={onAgain} />}
      {asked && 'problem' in asked.end && <Problem problem={asked.end.problem} onAgain={onAgain} onAnew={asked.question === null ? null : () => onAsk(asked.question!, null)} />}
      {asked && answer && <Answer answer={answer} asked={asked} onAsk={onAsk} onAgain={onAgain} />}
      <p role="status" className="sr-only" data-asked-said="">{now.state !== 'over' || !now.isNew || !answer ? null : number !== null ? t('companyMap.ask.said.number', { number }) : t(answer.card ? 'companyMap.ask.said.rows' : 'companyMap.ask.said.none')}</p>
    </div>
  )
}

const Said = ({ children }: { children: ReactNode }) => <p role="status" className="m-0 flex min-w-0 items-center gap-2 text-label text-secondary">{children}</p>
const Go = ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <Button type="button" variant="secondary" size="md" className="h-auto min-h-control max-w-full self-start text-start whitespace-normal wrap-anywhere" {...props}>{children}</Button>
const TryAgain = ({ onClick }: { onClick(): void }) => {
  const { t } = useTranslation()
  return <Go onClick={onClick} data-try-again="">{t('cloud.common.tryAgain')}</Go>
}

/** What is done now, which the app is asked while it is done. */
function Working({ id }: { id: string }) {
  const { t } = useTranslation()
  const [step, setStep] = useState<OwnMapStep | null>(null)
  useEffect(() => {
    const look = () => void window.electronAPI.ownCompanyMap({ do: 'step', id }).then(setStep, () => undefined)
    const clock = setInterval(look, STEP_MS)
    return () => clearInterval(clock)
  }, [id])
  return (
    <div className={`${QUIET} !flex-row flex-wrap items-center justify-between`} data-asked-step={step?.do ?? 'begin'}>
      <Said><Spinner className="text-caption" /><span className="min-w-0 wrap-anywhere">{stepWords(step, t)}</span></Said>
      <Go onClick={() => void window.electronAPI.ownCompanyMap({ do: 'stop', id })} data-stop="">{t('companyMap.ask.stop')}</Go>
    </div>
  )
}

function Rule({ asks: { of, rules, asked, key }, onAnswer, onCancel }: { asks: Extract<OwnMapAsked['end'], { asks: unknown }>['asks']; onAnswer(rules: NonNullable<Ask['rules']>): void; onCancel(): void }) {
  return <Suspense fallback={null}><MessageRuleBeforeSend asked={{ of, names: rules }} onAnswer={({ goesOn }) => onAnswer({ key, through: [], said: { of, goesOn, asked } })} onCancel={onCancel} /></Suspense>
}

function Refused({ words: { key, values, contact, isFinal }, onAgain }: { words: ReturnType<typeof refusedWords>; onAgain(): void }) {
  const { t } = useTranslation()
  return <div className={QUIET} data-asked-problem="refused"><p role="alert" className="m-0 text-label wrap-anywhere">{t(key, values)}{contact && ` ${t('chat.hidden.whomToAsk', { contact })}`}</p>{!isFinal && <TryAgain onClick={onAgain} />}</div>
}

function Problem({ problem: { why, end, seconds }, onAgain, onAnew }: { problem: OwnMapProblem; onAgain(): void; onAnew: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const words = problemWords(why === 'away' ? 'unavailable' : why)
  const mustSignIn = why === 'signed_out' || why === 'sign_in'
  const ended = end && budgetEndedWords(end, i18n.resolvedLanguage ?? i18n.language)
  return (
    <div className={QUIET} data-asked-problem={why}>
      <p role="alert" className="m-0 text-label wrap-anywhere">
        {ended ? t(ended.key, ended.values) : mustSignIn ? t(why === 'sign_in' ? 'companyMap.own.signInOnceMore' : 'companyMap.own.signedOut') : why === 'limited_calls' ? t('web.common.rateLimited', { seconds }) : t(words.key)}
      </p>
      {mustSignIn ? <SignIn again={why === 'sign_in'} onSignedIn={onAgain} />
        : words.isGone ? onAnew && <Go onClick={onAnew} data-ask-anew="">{t('companyMap.ask.askAnew')}</Go>
          : !words.isFinal && <TryAgain onClick={onAgain} />}
    </div>
  )
}

function Answer({ answer, asked, onAsk, onAgain }: { answer: MapAnswer; asked: OwnMapAsked; onAsk(question: string, follows: string | null): void; onAgain(): void }) {
  const { t, i18n } = useTranslation()
  const { card, connection, result, reasons, closest, which, no } = answer
  if (result === 'card' && card) {
    const from = connection?.name ?? card.connection
    const { address, organisation } = asked
    return (
      <DataAnswerCard
        card={card} hasTitle isStatementClosed
        said={from !== '' && <span dir="auto" className="max-w-60 truncate rounded-full bg-fill-selected px-2.5 py-0.5 text-caption font-medium text-secondary" title={from} data-asked-source="">{from}</span>}
        // what an entry says, whether it is right, and keeping it: all of that is there
        actions={organisation && <button type="button" className={ANSWER_BUTTON} onClick={() => void window.electronAPI.openUrl(askedInTheWeb(address, organisation.slug, asked.id))} data-asked-in-browser=""><ExternalLink aria-hidden="true" className="rtl:-scale-x-100" />{t('companyMap.own.openAnswer')}</button>}
      />
    )
  }
  if (result === 'which' && which) {
    return (
      <div className={TINTED} data-asked-which="">
        <p className="m-0 text-label wrap-anywhere" dir="auto">{which.question ?? t('companyMap.ask.which')}</p>
        <ul role="list" className="!m-0 flex list-none flex-wrap gap-2 p-0">{which.options.map((option) => <li key={option} className="m-0 min-w-0 !p-0"><Go onClick={() => onAsk(option, asked.id)} data-which-option=""><bdi>{option}</bdi></Go></li>)}</ul>
      </div>
    )
  }
  const language = i18n.resolvedLanguage ?? i18n.language
  const why = no && noAnswerWords(no, t, language, (text) => pointInWords(text, language, (key, values) => t(key, values)))
  return (
    <div className={TINTED} data-asked-none={no ? no.why : reasons.map((one) => one.why).join(' ')}>
      {why ? <div role="alert" className="text-label wrap-anywhere">{why.said}{why.more !== null && <span className="block text-secondary">{why.more}</span>}</div> : <p className="m-0 text-label wrap-anywhere">{cannotWords(reasons, t)}</p>}
      {closest.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-label" data-closest="">
          <span>{t('companyMap.ask.closest')}</span>
          <ul role="list" className="!m-0 flex min-w-0 list-none flex-wrap gap-x-3 gap-y-1 p-0">
            {closest.map((example) => <li key={`${example.kind} ${example.text}`} className="m-0 min-w-0 !p-0"><Button type="button" variant="link" className="min-h-6 text-start whitespace-normal wrap-anywhere" title={exampleQuestion(example, t)} onClick={() => onAsk(exampleQuestion(example, t), null)} data-closest-one=""><bdi>{exampleLabel(example, t)}</bdi></Button></li>)}
          </ul>
        </div>
      )}
      {no && <TryAgain onClick={onAgain} />}
    </div>
  )
}

/** Of a question only its id stands in the address. */
export const askedInTheWeb = (address: string, slug: string, id: string): string => `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/map/ask?question=${encodeURIComponent(id)}`
