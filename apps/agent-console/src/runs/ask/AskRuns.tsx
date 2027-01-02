/**
 * "Ask about runs" beside the list (OBS-6): a person asks in their own words, and each number in the answer opens the runs behind it. The Runtime does the work
 * (docs/agents/run-questions.md); the conversation is for one person and one day.
 */
import { InBrackets } from '@nexgile/ui/in-brackets'
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Answer, ApiError, Unreachable } from '../../api/client.ts'
import { newUuid } from '../../api/names-of-requests.ts'
import { AgentTile } from '../../chat/pages/AgentTile.tsx'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import type { Filter } from '../filter.ts'
import { type Choices, filterWords } from '../find-words.ts'
import { amountIn } from '../lengths.ts'
import { nameOfRun } from '../name.ts'
import { type AnswerFact, factWords, filterOfFact, type GivenAnswer, isProven, piecesOf, type AskedQuestion, tagOfAnswer } from './facts.ts'

/** While an answer comes, and otherwise: another tab can ask too. */
const SOON_MS = 1_000
const EVERY_MS = 10_000
/** The Runtime takes no longer question. */
const LONGEST = 500
/** "Ask" becomes "Stop" in its place, and back. A click so soon after that is the second one of a double click on the button before. */
const TOO_SOON_MS = 700
const EXAMPLES = ['slower', 'errors', 'dearest', 'these'] as const
/** A rule holds the words themselves back. After everything else the same question can have an answer: in a moment, or when somebody has lifted the stop or raised the money. */
const NEVER_AGAIN = 'held_back'
const SETTINGS = { path: 'runs/ask/settings', load: async () => (await withLateTexts(import('./AskSettings.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'runs.ask', 'setting.answering', 'unsure')).AskSettings }

/** What somebody has written and not sent, until they leave the Console: they open a run, come back, and it is there. */
const drafts = new Map<string, string>()
/** On a narrow window it is folded until somebody opens it, and stays as they left it. */
let isUnfolded = false

export interface AskRunsProps {
  area: AreaOfMe
  /** What the page shows, for "these runs". */
  filter: Filter
  choices: Choices | undefined
  /** It stands beside the list. Else above it, folded. */
  isBeside: boolean
  /** The address of the list with this filter. */
  pathOf(filter: Filter): string
}

export function AskRuns({ area, filter, choices, isBeside, pathOf }: AskRunsProps) {
  const { t } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useState(isUnfolded)
  const known = useAnswer('run_questions.list', { params: { area: area.id } }, { every: (last) => (last?.questions.some(({ state }) => state === 'works') ? SOON_MS : EVERY_MS) })
  const isShown = isBeside || isOpen
  const title = (
    <span className="flex min-w-0 items-center gap-3">
      <AgentTile title={t('runs.ask.title')} />
      <span className="min-w-0">{t('runs.ask.title')}</span>
    </span>
  )
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col rounded-lg border bg-paper ${isBeside ? 'max-h-[min(40rem,calc(100dvh-2rem))]' : 'mb-4'}`}>
      <h2 id={id} className="shrink-0 text-base font-semibold">
        {isBeside ? (
          <span className="block px-4 pt-4">{title}</span>
        ) : (
          <button
            type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-inside` : undefined} className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-start hover:bg-fill-hover"
            onClick={() => {
              isUnfolded = !isOpen
              setOpen(!isOpen)
            }}
          >
            {title}
            <span aria-hidden className={`text-[0.65em] text-secondary ${isOpen ? 'rotate-90' : ''}`}>
              ▶
            </span>
          </button>
        )}
      </h2>
      {isShown && (
        <div id={`${id}-inside`} className="flex min-h-0 min-w-0 flex-col px-4 pt-3 pb-4">
          <KnownPart known={known} isSecond>
            <Talk area={area} filter={filter} choices={choices} isBeside={isBeside} known={known} pathOf={pathOf} />
          </KnownPart>
        </div>
      )}
    </section>
  )
}

type Sent = { id: string; text: string; filter: Filter }
type Deed = 'ask' | 'stop' | 'clear'

function Talk({ area, filter, choices, isBeside, known, pathOf }: AskRunsProps & { known: Shown<Answer<'run_questions.list'>> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(() => drafts.get(area.id) ?? '')
  /** What is on its way. */
  const [doing, setDoing] = useState<Deed | null>(null)
  const [wrong, setWrong] = useState<{ deed: Deed; error: ApiError | Lost } | null>(null)
  /** The same question that is sent once more, because nobody knows whether it arrived, has the same id. */
  const sent = useRef<Sent | null>(null)
  const isBusy = useRef(false)
  const changedAt = useRef(-Infinity)
  const { questions, hasModel, model, money, spentUsd, canChange, timeZone } = known.data!
  const newest = questions.at(-1)
  const working = newest?.state === 'works' ? newest : null

  const write = (next: string): void => {
    setText(next)
    if (next === '') drafts.delete(area.id)
    else drafts.set(area.id, next)
  }

  /** What is to do when it was done, also when only the answer to it got lost. */
  const done = (deed: Deed): void => {
    setWrong(null)
    if (deed === 'ask') {
      // what somebody has written on meanwhile stays
      if (text.trim() === sent.current?.text) write('')
      sent.current = null
    }
    // the sentence comes after the new place of the keyboard, which would cut it off
    field.current?.focus()
    voice.say(t(deed === 'ask' ? 'runs.ask.asked' : deed === 'stop' ? 'runs.ask.stop.done' : 'runs.ask.clear.done'))
  }
  const isDone = wrong?.error instanceof Lost && { ask: sent.current !== null && questions.some((one) => one.id === sent.current!.id), stop: working === null, clear: questions.length === 0 }[wrong.deed]
  useEffect(() => {
    if (isDone) done(wrong!.deed)
  }, [isDone])

  const act = async (deed: Deed, send: () => Promise<unknown>): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setDoing(deed)
    setWrong(null)
    try {
      await send()
      await known.refresh()
      done(deed)
    } catch (error) {
      if (!(error instanceof ApiError || error instanceof Unreachable)) throw error
      setWrong({ deed, error: failureOf(error) })
      void known.refresh()
    } finally {
      isBusy.current = false
      setDoing(null)
    }
  }
  const ask = (words: string, about: Filter): void => {
    const wanted = words.trim()
    if (wanted === '') return field.current?.focus()
    if (working) return voice.say(t('runs.ask.busy'))
    if (sent.current?.text !== wanted || JSON.stringify(sent.current.filter) !== JSON.stringify(about)) sent.current = { id: newUuid(), text: wanted, filter: about }
    const { id: question } = sent.current
    void act('ask', () => client('run_questions.ask', { params: { area: area.id }, body: { id: question, text: wanted, filter: { ...about } } }))
  }

  // the newest question is at the upper edge, with as much of its answer as there is room for
  useEffect(() => {
    const box = list.current
    // not `li:last-child`, which is the last number under an answer
    const last = box?.querySelector<HTMLElement>(':scope > ol > li:last-child')
    if (isBeside && box && last) box.scrollTop = last.offsetTop - box.offsetTop
  }, [newest?.id, newest?.state])
  useHeard(() => (newest && newest.state !== 'works' ? wordsOf(texts, newest, timeZone) : ''), { when: `${newest?.id} ${newest?.state}` })

  const last = useRef(working?.id)
  if (last.current !== working?.id) {
    last.current = working?.id
    changedAt.current = performance.now()
  }
  const isTooSoon = (): boolean => performance.now() - changedAt.current < TOO_SOON_MS

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!isTooSoon()) ask(text, filter)
  }
  const press = (event: KeyboardEvent): void => {
    // while somebody writes with an input method, such as for Japanese, Enter chooses a word
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    ask(text, filter)
  }
  return (
    <>
      {questions.length === 0 ? (
        <div className="min-h-0 overflow-y-auto text-label">
          <p className="mb-3">
            {t('runs.ask.first')} {t('runs.ask.night')}
          </p>
          {hasModel && (
            <ul aria-label={t('runs.ask.examples')} className="mb-3 space-y-2">
              {EXAMPLES.map((name) => (
                <li key={name}>
                  <button type="button" disabled={doing !== null} onClick={() => ask(t(`runs.ask.example.${name}`), filter)} className="w-full rounded-lg border border-subtle px-3 py-2 text-start hover:bg-fill-hover pointer-coarse:min-h-11">
                    {t(`runs.ask.example.${name}`)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div ref={list} role="region" aria-label={t('runs.ask.today')} tabIndex={isBeside ? 0 : undefined} className={`-mx-1 mb-2 min-h-0 px-1 pb-1 ${isBeside ? 'overflow-y-auto overscroll-contain' : ''}`}>
          <ol className="space-y-5">
            {questions.map((question) => (
              <li key={question.id} className="space-y-2">
                <p className="ms-auto w-fit max-w-[90%] rounded-xl bg-accent-tint px-3 py-2 text-label wrap-anywhere whitespace-pre-wrap">
                  <span className="sr-only">{t('runs.ask.you')} </span>
                  <bdi>{visible(question.text)}</bdi>
                </p>
                <Outcome question={question} area={area} choices={choices} timeZone={timeZone} pathOf={pathOf} />
                {question === newest && hasModel && question.state !== 'works' && question.reason !== NEVER_AGAIN && question.answer === null && (
                  <Button disabled={doing !== null} onClick={() => ask(question.text, question.filter as Filter)}>
                    {t('runs.ask.retry')}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div role="alert" className="mb-3 shrink-0 empty:hidden">
        {wrong && !isDone && (wrong.error instanceof Lost ? <NoAnswer text={wrong.deed === 'ask' ? 'runs.ask.unsure' : 'runs.ask.unsure.other'} at={known.at} lost={wrong.error} /> : <Refused error={wrong.error} />)}
      </div>
      {hasModel ? (
        <form onSubmit={submit} className="shrink-0">
          <div className="rounded-lg border border-control bg-paper has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1 has-[textarea:focus-visible]:outline-focus">
            <label htmlFor={id} className="sr-only">
              {t('runs.ask.field')}
            </label>
            <textarea
              ref={field} id={id} rows={2} enterKeyHint="send" maxLength={LONGEST} value={text} placeholder={t('runs.ask.hint')} aria-describedby={`${id}-how`} onChange={(event) => write(event.target.value)} onKeyDown={press}
              className="block field-sizing-content max-h-40 min-h-14 w-full resize-none bg-transparent px-3 pt-2 text-label-sm outline-none"
            />
            <p id={`${id}-how`} className="sr-only">
              {t('runs.ask.how')}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 px-2 pb-2">
              {questions.length > 0 && (
                <Button disabled={doing !== null} onClick={() => void act('clear', () => client('run_questions.forget', { params: { area: area.id } }))} className="me-auto border-transparent bg-transparent">
                  {t('runs.ask.clear')}
                </Button>
              )}
              {working ? (
                <Button disabled={doing !== null} onClick={() => isTooSoon() || void act('stop', () => client('run_questions.stop', { params: { area: area.id, question: working.id } }))}>
                  <Icon name="stop" />
                  {t('runs.ask.stop')}
                </Button>
              ) : (
                <Button type="submit" look="main" disabled={doing !== null}>
                  <Icon name="send" />
                  {t('runs.ask.send')}
                </Button>
              )}
            </div>
          </div>
        </form>
      ) : (
        <Notice>
          <p>{t('runs.ask.noModel', { role: visible(model) })}</p>
          <ModelsLink area={area} />
        </Notice>
      )}
      {canChange && (
        <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 text-label text-secondary">
          <p>{t('runs.ask.used', { spent: amountIn(language, spentUsd), money: amountIn(language, money) })}</p>
          <OpenPage page={SETTINGS} area={area.id} known={known} />
        </div>
      )}
    </>
  )
}

/** In whose place the answer stands: that it comes, the answer, or why there is none. */
function Outcome({ question, area, choices, timeZone, pathOf }: Pick<AskRunsProps, 'area' | 'choices' | 'pathOf'> & { question: AskedQuestion; timeZone: string }) {
  const { t } = useTexts()
  const { state, reason, answer } = question
  if (state === 'works') {
    return (
      <p className="flex items-center gap-2 text-label text-secondary">
        <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />
        {t('runs.ask.works')}
      </p>
    )
  }
  if (answer === null) {
    return (
      <Notice kind={state === 'stopped' ? 'info' : 'bad'}>
        <p>{t(whyKey(question))}</p>
        {(reason === 'no_model' || reason === 'no_price' || reason === 'model_not_allowed') && <ModelsLink area={area} />}
      </Notice>
    )
  }
  return <Answered question={question} answer={answer} area={area} choices={choices} timeZone={timeZone} pathOf={pathOf} />
}

const whyKey = ({ state, reason }: AskedQuestion): TextKey => (state === 'stopped' ? 'runs.ask.stopped' : `runs.ask.no.${reason ?? 'no_answer'}`)

function ModelsLink({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  if (!isHere({ feature: 'models' }, area) || !maySee({ needs: 'models.list' }, area.roles)) return null
  return (
    <p className="mt-1">
      <Link to={areaPath(area.id, 'models')} className="font-medium underline underline-offset-2">
        {t('models.title')}
      </Link>
    </p>
  )
}

function Refused({ error }: { error: ApiError }) {
  const { t } = useTexts()
  if (error.reason === 'busy') return <Notice kind="bad">{t('runs.ask.busy')}</Notice>
  return error.code === 'too_many' ? <Notice kind="bad">{t('runs.ask.tooMany')}</Notice> : <ErrorWords error={error} />
}

function Answered({ question, answer, area, choices, timeZone, pathOf }: Pick<AskRunsProps, 'area' | 'choices' | 'pathOf'> & { question: AskedQuestion; answer: GivenAnswer; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isShown, setShown] = useOpened(`runs of ${question.id}`, false)
  const of = { language: answer.language, timeZone, askedAt: question.askedAt }
  const nameOf = (run: string): string | null => {
    const known = answer.runs.find((one) => one.id === run)
    return known ? visible(nameOfRun(known)) : null
  }
  const linkOf = ({ kind, value, filter }: AnswerFact): string | null => {
    if (kind === 'run') return nameOf(String(value)) === null ? null : areaPath(area.id, 'runs', String(value))
    const found = filterOfFact(filter)
    return found && pathOf(found)
  }
  const factIn = (fact: AnswerFact): ReactNode => {
    const words = fact.kind === 'run' ? nameOf(String(fact.value)) ?? t('runs.ask.goneRun') : visible(factWords(fact, of)!)
    const to = linkOf(fact)
    return to === null ? words : (
      <Link to={to} title={fact.kind === 'run' ? undefined : t('runs.ask.open')} data-more-inside className="font-medium underline decoration-dotted underline-offset-2 hover:decoration-solid">
        <bdi>{words}</bdi>
      </Link>
    )
  }
  const filters = answer.filters.flatMap((one) => filterOfFact(one) ?? [])
  const shown = answer.shown.flatMap((mark) => answer.facts.find((fact) => fact.id === mark) ?? []).flatMap((fact) => chipOf(fact) ?? [])

  function chipOf(fact: AnswerFact): { key: string; words: string; to: string } | null {
    if (fact.kind === 'run') {
      const name = nameOf(String(fact.value))
      return name === null ? null : { key: fact.id, words: name, to: linkOf(fact)! }
    }
    const list = linkOf(fact)
    // the page of a release is only for whoever sees the releases
    if (fact.kind === 'release') {
      const to = maySee({ needs: 'releases.changes' }, area.roles) ? areaPath(area.id, 'releases', String(fact.value)) : list
      return to === null ? null : { key: fact.id, words: t('runs.ask.release', { name: visible(fact.name ?? String(fact.value)) }), to }
    }
    return fact.kind === 'count' && list !== null ? { key: fact.id, words: t('runs.ask.runs', { count: Number(fact.value) }), to: list } : null
  }
  return (
    <div className="space-y-2 text-label">
      {answer.cannot !== null && <p>{t(`runs.ask.cannot.${answer.cannot}`)}</p>}
      {answer.sentences.length > 0 && (
        <p lang={tagOfAnswer(answer.language).split('-')[0]} dir="auto" className="wrap-anywhere">
          {answer.sentences.map((sentence, at) => (
            <span key={at}>
              {piecesOf(sentence, answer).map((piece, place) => <span key={place}>{'text' in piece ? visible(piece.text) : factIn(piece.fact)}</span>)}
              {!isProven(sentence) && (
                <>
                  {' '}
                  <span lang={texts.language} className="rounded bg-kind-unclear-tint px-1.5 py-0.5 text-label-sm whitespace-nowrap">
                    <InBrackets>{t('runs.ask.notProven')}</InBrackets>
                  </span>
                </>
              )}{' '}
            </span>
          ))}
        </p>
      )}
      {answer.sentences.some((sentence) => !isProven(sentence)) && <p className="text-label text-secondary">{t('runs.ask.notProven')}: {t('runs.ask.notProven.why')}</p>}
      {answer.leftOut > 0 && <p className="text-label text-secondary">{t('runs.ask.leftOut', { count: answer.leftOut })}</p>}
      {shown.length > 0 && (
        <ul aria-label={t('runs.ask.next')} className="flex flex-wrap gap-2">
          {shown.map(({ key, words, to }) => (
            <li key={key} className="max-w-full min-w-0">
              <Link to={to} className="inline-flex min-h-7 max-w-full items-center rounded-full bg-accent-tint-strong px-3 text-label font-medium text-accent hover:underline pointer-coarse:min-h-11">
                <bdi className="truncate">{words}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {filters.length > 0 && (
        <p className="text-label text-secondary">
          {t('runs.ask.reads')}{' '}
          <button type="button" aria-expanded={isShown} aria-controls={isShown ? id : undefined} onClick={() => setShown(!isShown)} className="font-medium text-accent underline underline-offset-2 pointer-coarse:min-h-11">
            {t(isShown ? 'runs.ask.filter.hide' : 'runs.ask.filter.show')}
          </button>
        </p>
      )}
      {isShown && (
        <div id={id} className="text-label">
          <p>{t('runs.ask.filter.is')}</p>
          <ul className="list-disc ps-5">
            {filters.map((one, at) => (
              <li key={at} className="wrap-anywhere">
                <Link to={pathOf(one)} className="underline underline-offset-2">
                  {filterWords(texts, one, choices, timeZone)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** What is read out when the answer comes. */
function wordsOf({ t }: ReturnType<typeof useTexts>, question: AskedQuestion, timeZone: string): string {
  const { answer } = question
  if (answer === null) return t(whyKey(question))
  const said = answer.sentences.map((sentence) => {
    const words = piecesOf(sentence, answer).map((piece) => {
      if ('text' in piece) return piece.text
      const run = piece.fact.kind === 'run' ? answer.runs.find((one) => one.id === piece.fact.value) : undefined
      return factWords(piece.fact, { language: answer.language, timeZone, askedAt: question.askedAt }) ?? (run ? nameOfRun(run) : t('runs.ask.goneRun'))
    }).join('')
    return isProven(sentence) ? words : `${words} (${t('runs.ask.notProven')})`
  })
  return visible([...(answer.cannot === null ? [] : [t(`runs.ask.cannot.${answer.cannot}`)]), ...said, ...(answer.leftOut > 0 ? [t('runs.ask.leftOut', { count: answer.leftOut })] : [])].join(' '))
}
