/**
 * Six numbers above the runs, each with its change against the time before and a small line of its course (SEE-3, #2196). A press on one opens the runs
 * that it is counted from. Each person chooses which six of the twelve stand there. The numbers of the time before are asked on their own, so those of
 * now never wait for them.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { isHere, seesAllRuns, type AreaOfMe } from '../../pages/index.ts'
import type { Known } from '../../state/answers.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Before, besideTime, type Card, CARDS, courseOf, filterOfCard, MOST_CARDS, nameOfCard, type Numbers, pathsOf, shownCard, timeBefore, USUAL_CARDS, withOf } from '../cards.ts'
import { type Against, type Filter, hasBefore, queryOf, timeOfBar } from '../filter.ts'
import { spanIn } from '../times.ts'

/** The time before hardly changes, and nobody waits for it. */
const BEFORE_EVERY_MS = 30_000

/** The cards that this person can have here: a score is for whoever sees all runs, in an area whose agents are judged. */
export const cardsFor = (area: AreaOfMe): readonly Card[] => CARDS.filter((card) => card !== 'scores' || (seesAllRuns(area.roles) && isHere({ feature: 'quality' }, area)))

export interface RunNumbersShown {
  cards: readonly Card[]
  look: Pick<Shown<{ cards: Card[] }>, 'data' | 'at' | 'refresh'>
  /** Of now. While other cards are asked for, those of before stay. */
  numbers: Shown<Numbers>
  before: Before
  /** Asks for the time before again. */
  again(): void
}

/** The numbers of a filter, and beside them those of the time before. */
export function useRunNumbers(area: AreaOfMe, filter: Filter, against: Against, every: number | ((last: Numbers | undefined) => number), /** Somebody has stopped them, because they take too long. */ isStopped = false): RunNumbersShown {
  const params = { area: area.id }
  const look = useAnswer('run_look.get', { params }, { every: BEFORE_EVERY_MS })
  const isKnown = look.data !== undefined || look.error !== null
  const chosen = (look.data?.cards ?? USUAL_CARDS).filter((card) => cardsFor(area).includes(card))
  const cards = chosen.length > 0 ? chosen : USUAL_CARDS
  const more = withOf(cards)
  const query = { ...queryOf(filter), ...(more !== undefined && { with: more }) }
  const numbers = useAnswer('runs.numbers', { params, query }, { every, waits: !isKnown || isStopped })
  // whoever chooses other cards keeps the charts, and the cards that were there already
  const place = JSON.stringify([area.id, queryOf(filter)])
  const last = useRef<{ place: string; known: Known<Numbers> }>(undefined)
  useEffect(() => {
    if (numbers.data !== undefined) last.current = { place, known: numbers }
  })
  const now = numbers.data === undefined && numbers.error === null && last.current?.place === place ? { ...numbers, data: last.current.known.data, at: last.current.known.at } : numbers
  const isThere = now.data !== undefined && hasBefore(filter, now.data.timeZone, Date.parse(now.data.at))
  const known = useAnswer('runs.numbers', { params, query: { ...query, against } }, { every: BEFORE_EVERY_MS, waits: !isKnown || !isThere || isStopped })
  const before: Before =
    now.data !== undefined && !isThere ? { is: 'none' }
    : known.data?.back !== undefined ? { is: 'known', numbers: known.data, time: timeBefore(filter, against, known.data.back) }
    // the area went into another day while this was on its way: then there is a time before in a moment
    : known.error !== null && known.error.status !== 400 ? { is: 'lost' } : { is: 'coming' }
  return { cards, look, numbers: now, before, again: () => void known.refresh() }
}

export interface RunCardsProps extends RunNumbersShown {
  area: AreaOfMe
  filter: Filter
  against: Against
  /** What stands at the beginning of the line above the cards: the time of the numbers. */
  time: ReactNode
  /** Where a press on a card leads. */
  pathOf(filter: Filter): string
  onAgainst(against: Against): void
  /** Beside the two buttons. */
  children?: ReactNode
}

export function RunCards({ area, filter, against, time, pathOf, onAgainst, cards, look, numbers, before, again, children }: RunCardsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const now = numbers.data
  const old = now && before.is === 'known' ? before : null
  const span = old && timeOfBar(old.numbers, old.numbers.timeZone)
  return (
    <section aria-label={t('runs.cards')} className="@container mb-5">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-label text-secondary">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          {time}
          {old ? (
            <span>
              {t('runs.cards.beside', { before: besideTime(texts, old.time) })}
              <span className="hidden @5xl:inline"> ({spanIn(language, old.numbers.timeZone, span!.from, span!.to)})</span>
            </span>
          ) : before.is === 'none' ? (
            <span>· {t('runs.cards.noBefore')}</span>
          ) : null}
        </div>
        {before.is !== 'none' && (
          <Button aria-pressed={against === 'year_ago'} onClick={() => onAgainst(against === 'year_ago' ? 'before' : 'year_ago')} className={`min-h-8 ${against === 'year_ago' ? 'border-accent bg-accent-tint' : ''}`}>
            {t('runs.cards.yearAgo')}
          </Button>
        )}
        <ChooseCards area={area} cards={cards} look={look} />
        {children}
        {before.is === 'lost' && (
          <span className="inline-flex flex-wrap items-center gap-2">
            {t('runs.cards.lost.more')}
            <Button onClick={again}>{t('shell.again')}</Button>
          </span>
        )}
      </div>
      {/* as high as the cards, so that nothing below them moves away under a finger when they come */}
      <div className={numbers.error === null ? heightOf(cards.length) : undefined}>
        <KnownPart known={numbers} isSecond>
          {now && (
            <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @5xl:grid-cols-6">
              {cards.map((card) => (
                <li key={card} className="flex min-w-0">
                  <OneCard card={card} filter={filter} now={now} before={before} to={pathOf(filterOfCard(card, filter))} />
                </li>
              ))}
            </ul>
          )}
        </KnownPart>
      </div>
    </section>
  )
}

/** Of the rows that so many cards take: two, three or six beside each other. Somebody may have chosen fewer than six. */
const heightOf = (cards: number): string => (cards > 4 ? 'min-h-[28rem] @2xl:min-h-[18.5rem] @5xl:min-h-36' : cards > 3 ? 'min-h-[18.5rem] @5xl:min-h-36' : cards > 2 ? 'min-h-[18.5rem] @2xl:min-h-36' : 'min-h-36')

const TONES = {
  better: { text: 'text-success', line: 'text-success-solid' },
  worse: { text: 'text-destructive', line: 'text-destructive-solid' },
  neither: { text: 'text-foreground', line: 'text-accent-solid' },
} as const

function OneCard({ card, filter, now, before, to }: { card: Card; filter: Filter; now: Numbers; before: Before; to: string }) {
  const texts = useTexts()
  const { value, more, change, tone, says } = shownCard(texts, card, filter, now, before)
  return (
    <Link to={to} data-card={card} className="flex min-w-0 flex-1 flex-col rounded-lg border bg-paper px-3 py-2.5 @max-2xs:px-2 hover:bg-fill-hover sm:px-4">
      {/* one sentence for whoever hears it: a value, a sign and a number in brackets say nothing one after the other */}
      <span className="sr-only">{says}</span>
      <span aria-hidden className="text-label text-secondary">
        {nameOfCard(texts, card)}
      </span>
      <span aria-hidden className="text-xl font-semibold tracking-tight wrap-anywhere tabular-nums">
        {/* an amount goes into the next line between the number and the currency */}
        {value.replaceAll('\u00A0', ' ')}
      </span>
      <span aria-hidden className="min-h-5 text-label-sm text-secondary tabular-nums">
        {more}
      </span>
      <span aria-hidden className={`min-h-5 text-label-sm tabular-nums ${TONES[tone].text}`}>
        {change}
      </span>
      <Course values={courseOf(card, filter, now)} className={TONES[tone].line} />
    </Link>
  )
}

function Course({ values, className }: { values: ReadonlyArray<number | null>; className: string }) {
  const { lines, points } = pathsOf(values, (value) => 22 - value * 20)
  return (
    <svg aria-hidden viewBox="0 0 100 24" preserveAspectRatio="none" className={`mt-auto h-6 w-full overflow-visible pt-1 ${className}`}>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d={lines} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <path d={points} strokeWidth={5} vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  )
}

/** Which six of the twelve stand there. It is kept for the person, so another browser shows the same. */
function ChooseCards({ area, cards, look }: { area: AreaOfMe; cards: readonly Card[]; look: RunNumbersShown['look'] }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const all = cardsFor(area)
  const [chosen, setChosen] = useState<readonly Card[]>(cards)
  const wanted = useRef<readonly Card[]>([])
  const problem = chosen.length === 0 ? 'runs.cards.choose.none' : chosen.length > MOST_CARDS ? 'runs.cards.choose.many' : null
  const label = t(all.length === CARDS.length ? 'runs.cards.choose' : 'runs.cards.choose.eleven')
  const send = async (): Promise<void> => {
    wanted.current = chosen
    await client('run_look.choose', { params: { area: area.id }, body: { cards: [...chosen] } })
  }
  return (
    <ReasonDialog
      label={label} title={label} confirm={t('runs.cards.choose.now')} confirmLook="main" reasonLabel={null} isForm
      onOpen={() => setChosen(cards)}
      isReady={() => problem === null}
      send={send}
      failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'runs.cards.choose.unsure')}</Notice> : <ErrorWords error={error} />)}
      refresh={() => void look.refresh()} at={look.at}
      hasArrived={() => look.data?.cards.join() === wanted.current.join()}
      said={() => t('runs.cards.choose.done')}
      onDone={() => void look.refresh()}
    >
      <p className="text-label">{t('runs.cards.choose.more')}</p>
      <ul className="grid gap-x-4 sm:grid-cols-2">
        {all.map((card) => (
          <li key={card}>
            <label className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.includes(card)} onChange={({ target: { checked } }) => setChosen(all.filter((one) => (one === card ? checked : chosen.includes(one))))} />
              <span className="min-w-0">
                {nameOfCard(texts, card)} <span className="block text-secondary">{t(`runs.cards.${card}.more` as TextKey)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {problem === null ? (
        <p className="text-label text-secondary">{t('runs.cards.choose.count', { count: chosen.length })}</p>
      ) : (
        <p role="alert" className="text-label font-medium text-destructive">
          {t(problem, { count: chosen.length })}
        </p>
      )}
    </ReasonDialog>
  )
}
