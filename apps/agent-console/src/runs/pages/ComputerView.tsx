/**
 * The computer on which an agent works (SBX-4), as it is now: the page with a mark at what it is about to press, what it does and why, how long it has
 * worked and what it has cost. Whoever the step asks takes it over here, does a step with their own hands and gives it back. Below stands every act.
 */
import { type FormEvent, type MouseEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { plainWord, type TextKey, type TextValues } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed as NotRead } from '../../ui/Page.tsx'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { actsOf, actWords, filesOf, placeOfBrowser, type ShownAct } from '../computer.ts'
import { amountIn, clockOf, lengthIn } from '../lengths.ts'
import { placeName } from '../places.ts'
import type { Tone } from '../sentence.ts'
import type { Times } from '../times.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { Frame, pictureAt, Shot, WouldPress } from './ComputerScreen.tsx'
import { LongList } from './LongList.tsx'
import { Dot } from './StateMark.tsx'

export interface ComputerViewProps {
  area: Pick<AreaOfMe, 'id'>
  /** The id of the person who reads the page. */
  me: string
  run: string
  /** The run can go on. */
  isGoing: boolean
  events: readonly RunEventView[]
  words: Words
  times: Times
  /** Stops the run. */
  stop: ReactNode
  /** A stop holds it now. What the agent has begun to think about comes to its end, and nothing is pressed. */
  isHeld: boolean
  /** Asks for new events at once. */
  ask(): Promise<void>
  /** It stands at this question, and shows the computer that it is about. */
  question?: string
}

type Computer = Answer<'runs.computers'>['computers'][number]
type Seen = NonNullable<Computer['seen']>
type Picture = NonNullable<Seen['picture']>

/** As often as it does something, about once a second. */
const WATCHED_MS = 1000
const QUIET_MS = 10_000

export function ComputerView({ area, run, isGoing, stop, question, ...rest }: ComputerViewProps) {
  const { t } = useTexts()
  const isAtWork = (last: Answer<'runs.computers'> | undefined): boolean => last === undefined || last.computers.some(({ state }) => state !== 'over')
  const known = useAnswer('runs.computers', { params: { area: area.id, run } }, { every: (last) => (isGoing && isAtWork(last) ? WATCHED_MS : isGoing ? QUIET_MS / 2 : 5 * 60_000) })
  // it is over a moment before the run is, and the last page comes with that
  useEffect(() => {
    if (!isGoing) void known.refresh()
  }, [isGoing])
  if (known.error && !known.data) return <NotRead error={known.error} />
  if (!known.data) return <p className="text-label text-secondary">{t('computers.loads')}</p>
  const computers = known.data.computers.filter((one) => question === undefined || one.question === question)
  // it stands beside what is at work now
  const live = computers.findLast(({ state }) => state !== 'over')
  const apart = !live && stop && <div className="mt-4">{stop}</div>
  if (computers.length === 0) return <><Notice>{t(isGoing ? 'computers.none' : 'computers.none.over')}</Notice>{apart}</>
  return (
    <div className="max-w-4xl space-y-10">
      {computers.map((computer) => (
        <OneComputer key={computer.step} computer={computer} area={area} run={run} isGoing={isGoing} question={question} at={known.at} refresh={known.refresh} stop={computer === live && stop} {...rest} />
      ))}
      {apart}
    </div>
  )
}

const STATES: Record<Computer['state'] | 'held', readonly [TextKey, PillTone]> = {
  held: ['computers.state.held', 'none'],
  works: ['computers.state.works', 'info'], asks: ['computers.state.asks', 'info'], taken: ['computers.state.taken', 'info'], waits: ['computers.state.waits', 'none'], over: ['computers.state.over', 'none'],
}

type OneProps = ComputerViewProps & { computer: Computer; at: number | null; refresh(): Promise<void> }

function OneComputer({ computer, area, me, run, isGoing, isHeld, question, events, words, times, stop, ask, at, refresh }: OneProps) {
  const { t, language } = useTexts()
  const id = useId()
  const now = useNow(1000)
  const { step, title, activeMs, mostMs, costUsd, mostUsd, takenBy, sites } = computer
  const state = isHeld && computer.state !== 'over' ? 'held' : computer.state
  const acts = useMemo(() => actsOf(events, step), [events, step])
  const files = useMemo(() => filesOf(events, step), [events, step])
  const place = useMemo(() => placeOfBrowser(events, step), [events, step])
  /** What the last act of this person has shown, until the page is asked for again. */
  const [own, setOwn] = useState<Seen | null>(null)
  const isMine = state === 'taken' && takenBy?.id === me
  const seen = own && isMine && (computer.seen === null || Date.parse(own.at) > Date.parse(computer.seen.at)) ? own : computer.seen
  // the clock goes on between two answers
  const ms = activeMs + (state === 'works' && at !== null ? Math.max(0, now - at) : 0)
  const [says, tone] = Object.hasOwn(STATES, state) ? STATES[state] : [null, 'none' as const]
  // a newer Runtime may have a state that this page does not know: its own word stands there
  const inState = (values: TextValues): string => (says === null ? plainWord(state) : t(says, values))
  const clock = clockOf(ms)
  const last = acts[0]
  const doing = last && actWords(last.act.act, last.act.on, last.act.with, words)
  /** This person has just given it back, and nobody is asked for anything since then. */
  const wasMine = useRef(false)
  if (state !== 'works' && state !== 'waits') wasMine.current = isMine
  const isGiven = wasMine.current && !isMine
  const stateWords = (): string => [inState({ clock: '', who: visible(takenBy?.name ?? '') }).replace(/[,\s]+$/, ''), ...(state === 'asks' && seen?.asks ? [t('computers.asks', { on: words.quoted(seen.asks.on) })] : [])].join('. ')
  // also when the answer to their press got lost
  useHeard(() => (isMine ? t('computers.taken') : isGiven ? t('computers.given') : stateWords()), { when: isMine ? 'mine' : isGiven ? 'given' : `${state} ${computer.approval ?? computer.question ?? ''}` })
  return (
    <section aria-labelledby={id} data-computer={step}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <h2 id={id} className="text-title break-words">{visible(title)}</h2>
        <Pill tone={tone}>{inState({ clock, who: visible(takenBy?.name ?? t('inbox.somebody')) })}</Pill>
      </div>
      <ul aria-label={t('computers.limits')} className="mt-2 flex flex-wrap gap-2 text-label">
        {[
          ...(place === null ? [] : [t('runs.value.outside', { place: placeName(place) })]),
          t('computers.limit.sites', { sites: sites.join(', ') }), t('computers.limit.time', { clock, most: lengthIn(language, mostMs) }),
          mostUsd === null ? t('computers.cost', { cost: amountIn(language, costUsd) }) : t('computers.limit.cost', { cost: amountIn(language, costUsd), most: amountIn(language, mostUsd) }), t('computers.acts', { count: computer.acts }),
        ].map((chip) => (
          <li key={chip} className="max-w-full rounded-2xl border border-subtle bg-paper px-3 py-0.5 break-words tabular-nums">{chip}</li>
        ))}
      </ul>
      <Screen seen={seen} area={area.id} run={run} hands={isMine ? { step, onSeen: setOwn, refresh } : null} words={words}>
        {last && state !== 'over' && (
          <p className="text-label break-words" data-doing>
            <span className="font-medium">{doing}</span>
            {last.act.why && <span className="text-secondary"> · {visible(last.act.why)}</span>}
          </p>
        )}
      </Screen>
      {state === 'waits' && isGoing && <p className="mt-3 text-label text-secondary break-words">{t('computers.waits.more')}</p>}
      <Asks computer={computer} seen={seen} area={area} isAtQuestion={question !== undefined} />
      {isGoing && state !== 'over' && <Ways computer={computer} area={area.id} run={run} isMine={isMine} isHeld={isHeld} stop={stop} at={at} refresh={() => (void ask(), refresh())} onGiven={() => setOwn(null)} />}
      {files.length > 0 && (
        <p className="mt-3 text-label break-words">
          <span className="text-secondary">{t('computers.files')}</span>{' '}
          {files.map(({ id: file, name }, nth) => (
            <span key={file}>
              {nth > 0 && ', '}
              <Link to={areaPath(area.id, 'runs', run, 'files', file)} className="font-medium underline underline-offset-2">{visible(name) || t('computers.files.nth', { number: nth + 1 })}</Link>
            </span>
          ))}
        </p>
      )}
      <Acts acts={acts} area={area.id} run={run} words={words} times={times} />
    </section>
  )
}

/** Which dots of the picture a press on it means. */
function placeIn(event: MouseEvent<HTMLElement>, { width, height }: Picture): { x: number; y: number } {
  const box = event.currentTarget.getBoundingClientRect()
  const on = (at: number, from: number, size: number, dots: number): number => Math.min(dots - 1, Math.max(0, Math.round(((at - from) / size) * dots)))
  return { x: on(event.clientX, box.left, box.width, width), y: on(event.clientY, box.top, box.height, height) }
}

/** The page in the frame of a screen. With `hands`, a press on it is a press on the page. */
function Screen({ seen, area, run, hands, words, children }: { seen: Seen | null; area: string; run: string; hands: HandsProps | null; words: Words; children: ReactNode }) {
  const { t } = useTexts()
  const hand = useHand(area, run, hands)
  if (seen === null) return <p className="mt-4 rounded-xl border border-dashed px-4 py-8 text-center text-label text-secondary">{t('computers.noPage')}</p>
  const { picture, address, title } = seen
  const name = t('computers.picture', { title: visible(title || address) })
  return (
    <>
      <Frame title={title} address={address} tabs={seen.tabs}>
        {picture === null ? (
          <p className="rounded-b-md bg-paper px-4 py-8 text-center text-label text-secondary">{t('computers.noPicture')}</p>
        ) : hands ? (
          <button type="button" aria-label={t('computers.hand.press', { page: name })} disabled={hand.isBusy} onClick={(event) => event.detail > 0 && hand.send({ do: 'point', ...placeIn(event, picture) })} className="relative block w-full cursor-crosshair! bg-white aria-busy:opacity-80">
            <Shot picture={picture} area={area} run={run} name="" />
          </button>
        ) : (
          <div className="relative bg-white">
            <Shot picture={picture} area={area} run={run} name={name} />
          </div>
        )}
      </Frame>
      <figcaption className="mt-2 space-y-1">
        {children}
        {seen.says && <p className="text-label break-words text-secondary" data-says>{visible(seen.says)}</p>}
        {picture !== null && picture.covered > 0 && <p className="text-label text-secondary">{t('computers.covered', { count: picture.covered })}</p>}
      </figcaption>
      {hands && <Keys seen={seen} hand={hand} words={words} />}
    </>
  )
}

/** Why it waits for a person. */
function Asks({ computer: { state, approval, question, questionFor, mayTake }, seen, area, isAtQuestion }: { computer: Computer; seen: Seen | null; area: ComputerViewProps['area']; isAtQuestion: boolean }) {
  const { t } = useTexts()
  if (state !== 'asks' && state !== 'taken') return null
  const way = (to: string, text: TextKey) => (
    <p className="mt-2">
      <Link to={areaPath(area.id, 'inbox', to)} className="font-medium underline underline-offset-2">{t(text)}</Link>
    </p>
  )
  if (approval !== null && seen?.asks) {
    const { on, for: reason, fields, to, says } = seen.asks
    return (
      <div className="mt-4">
        <Notice title={t('computers.asks', { on: t('runs.quoted', { text: visible(on) }) })}>
          <p>{t(`computers.asks.${reason}`)}</p>
          <WouldPress fields={fields} says={says} to={to} />
          {way(approval, mayTake ? 'computers.asks.decide' : 'computers.asks.look')}
        </Notice>
      </div>
    )
  }
  // a person worked on the page after the agent had asked. A yes to that is no yes to this page
  if (approval !== null && state === 'asks') return (
    <div className="mt-4">
      <Notice title={t('computers.asks.changed')}>
        <p>{t('computers.asks.changed.more')}</p>
        {way(approval, mayTake ? 'computers.asks.decide' : 'computers.asks.look')}
      </Notice>
    </div>
  )
  if (question === null || questionFor === null) return null
  return (
    <div className="mt-4">
      <Notice title={t(`computers.needs.${questionFor}`)}>
        {mayTake && <p>{t(`computers.needs.${questionFor}.more`)}</p>}
        {!isAtQuestion && way(question, mayTake ? 'computers.needs.cannot' : 'computers.asks.look')}
      </Notice>
    </div>
  )
}

const REFUSALS: Readonly<Record<string, TextKey>> = {
  taken: 'computers.no.taken', over: 'computers.no.over', stopped: 'computers.no.stopped', away: 'computers.no.away', gone: 'computers.no.gone', not_asked: 'computers.no.notAsked', not_taken: 'computers.no.notTaken', no_computer: 'computers.no.over', no_run: 'computers.no.over',
}

/** What went wrong with a press, in words. `at`: when the page heard last what holds. */
function Failed({ failure, at, unsure = 'plans.unsure' }: { failure: ApiError | Lost | null; at: number | null; unsure?: TextKey }) {
  const { t } = useTexts()
  const no = failure instanceof ApiError ? REFUSALS[failure.reason ?? ''] : undefined
  return (
    <>
      <div role="alert" className="mt-2 empty:hidden">
        {failure instanceof Lost && <NoAnswer text={unsure} at={at} lost={failure} />}
        {no && <Notice kind="bad">{t(no)}</Notice>}
      </div>
      {failure instanceof ApiError && !no && <ErrorNotice error={failure} />}
    </>
  )
}

/** To take it over, to give it back and to stop. */
function Ways({ computer: { step, state, mayTake, questionFor }, area, run, isMine, isHeld, stop, at, refresh, onGiven }: { computer: Computer; area: string; run: string; isMine: boolean; isHeld: boolean; stop: ReactNode; at: number | null; refresh(): Promise<void>; onGiven(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  const [isBusy, setBusy] = useState(false)
  // it was done after all, or by now it is another press
  useEffect(() => setFailure(null), [isMine])
  const send = async (id: 'runs.take_computer' | 'runs.give_computer_back'): Promise<void> => {
    if (isBusy) return
    setBusy(true)
    setFailure(null)
    try {
      await client(id, { params: { area, run }, body: { step } })
      if (id === 'runs.give_computer_back') onGiven()
    } catch (error) {
      setFailure(failureOf(error))
    }
    await refresh()
    setBusy(false)
  }
  const canTake = mayTake && !isHeld && !isMine && state !== 'taken'
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        {canTake && <Button look={questionFor ? 'main' : 'usual'} disabled={isBusy} onClick={() => void send('runs.take_computer')}>{t(questionFor ? `computers.take.${questionFor}` : 'computers.take')}</Button>}
        {isMine && <Button look="main" disabled={isBusy} onClick={() => void send('runs.give_computer_back')}>{t('computers.giveBack')}</Button>}
        {stop}
      </div>
      {isMine && <p className="mt-2 text-label text-secondary">{t('computers.mine')}</p>}
      <Failed failure={failure} at={at} />
    </div>
  )
}

interface HandsProps { step: string; onSeen(seen: Seen): void; refresh(): Promise<void> }
type HandAct = { do: 'point'; x: number; y: number } | { do: 'type'; text: string } | { do: 'key'; name: 'Enter' | 'Tab' | 'Shift+Tab' | 'Escape' | 'Backspace' } | { do: 'scroll'; down: number }
interface Hand { isBusy: boolean; failure: ApiError | Lost | null; /** `onDone`: the page has it. */ send(act: HandAct, onDone?: () => void): void }

/** One act after the other: what is pressed while one is on its way counts for nothing, because the page can be another one by then. */
function useHand(area: string, run: string, hands: HandsProps | null): Hand {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const [isBusy, setBusy] = useState(false)
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  const nameOf = useRef(namesOfRequests())
  const send = async (act: HandAct, onDone?: () => void): Promise<void> => {
    if (hands === null || isBusy) return
    setBusy(true)
    setFailure(null)
    const body = { step: hands.step, act }
    try {
      const { seen } = await client('runs.use_computer', { params: { area, run }, body }, { idempotencyKey: nameOf.current(body), timeoutMs: 60_000 })
      nameOf.current = namesOfRequests()
      if (seen) hands.onSeen(seen)
      onDone?.()
      voice.say(t('computers.hand.done'))
    } catch (error) {
      const failed = failureOf(error)
      // the same press after no answer is the same request, and every other one is a new one
      if (failed instanceof ApiError) nameOf.current = namesOfRequests()
      setFailure(failed)
      await hands.refresh()
    }
    setBusy(false)
  }
  return { isBusy, failure, send: (act, onDone) => void send(act, onDone) }
}

const KEYS = [['Tab', 'computers.key.tab'], ['Shift+Tab', 'computers.key.back'], ['Enter', 'computers.key.enter'], ['Backspace', 'computers.key.delete'], ['Escape', 'computers.key.escape']] as const
const TURNS = [[600, 'computers.scroll.down'], [-600, 'computers.scroll.up']] as const

/** Everything that can be done without a mouse, and the field for what is typed into the page. */
function Keys({ seen, hand, words }: { seen: Seen; hand: Hand; words: Words }) {
  const { t } = useTexts()
  const id = useId()
  const [text, setText] = useState('')
  const { focus } = seen
  const type = (event: FormEvent): void => {
    event.preventDefault()
    if (text === '' || !focus?.isField || hand.isBusy) return
    hand.send({ do: 'type', text }, () => setText(''))
    // a password stays in no field of this page
    if (focus.isSecret) setText('')
  }
  const name = words.quoted(visible(focus?.name ?? '') || t('computers.type.noName'))
  const where = focus === null ? t('computers.type.nowhere') : focus.isField ? t('computers.type.where', { field: name }) : t('computers.type.at', { on: name })
  useHeard(() => where, { when: `${focus?.isField} ${focus?.name}` })
  return (
    <div className="mt-4 rounded-xl border bg-paper p-4 text-label" data-hands>
      <form onSubmit={type}>
        <label htmlFor={id} className="block font-semibold">{t('computers.type')}</label>
        <p id={`${id}-where`} className="mb-2 break-words text-secondary">{where}</p>
        <div className="flex flex-wrap gap-2">
          <input id={id} type={focus?.isSecret ? 'password' : 'text'} autoComplete={focus?.isSecret ? 'new-password' : 'off'} autoCapitalize="none" spellCheck={false} maxLength={5000} value={text} aria-describedby={`${id}-where`} onChange={(event) => setText(event.target.value)} className={`${FIELD} min-w-0 flex-1 basis-60`} />
          <Button type="submit" aria-disabled={hand.isBusy || !focus?.isField}>{t('computers.type.send')}</Button>
        </div>
      </form>
      <div role="group" aria-label={t('computers.keys')} className="mt-3 flex flex-wrap gap-2">
        {KEYS.map(([name, words_]) => <Button key={name} aria-disabled={hand.isBusy} onClick={() => hand.send({ do: 'key', name })}>{t(words_)}</Button>)}
        {TURNS.map(([down, words_]) => <Button key={down} aria-disabled={hand.isBusy} onClick={() => hand.send({ do: 'scroll', down })}>{t(words_)}</Button>)}
      </div>
      <Failed failure={hand.failure} at={null} unsure="computers.hand.unsure" />
    </div>
  )
}

const TONES: Record<ShownAct['act']['end'], Tone> = { done: 'good', asks: 'waiting', code: 'waiting', stopped: 'bad', refused: 'bad', gone: 'bad' }

/** Every act, the newest first. Its pictures come when somebody opens it. */
function Acts({ acts, area, run, words, times }: { acts: readonly ShownAct[]; area: string; run: string; words: Words; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  if (acts.length === 0) return null
  return (
    <section aria-labelledby={id} className="mt-6">
      <h3 id={id} className="mb-2 text-label-lg font-semibold">{t('computers.all')}</h3>
      <LongList items={acts} keyOf={({ number }) => number} className="divide-y divide-subtle rounded-xl border bg-paper">
        {(one) => <Act one={one} area={area} run={run} words={words} times={times} />}
      </LongList>
    </section>
  )
}

function Act({ one: { at, person, act, values }, area, run, words, times }: { one: ShownAct; area: string; run: string; words: Words; times: Times }) {
  const { t } = useTexts()
  const [isShown, setShown] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const { act: does, on, with: value, end, why, says, page, before, picture, refused } = act
  return (
    <li>
      <details onToggle={(event) => setShown(event.currentTarget.open)} data-act={act.number}>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-label hover:bg-fill-hover">
          <Dot tone={TONES[end]} />
          <span className="text-secondary tabular-nums">{act.number}</span>
          <span className="min-w-0 flex-1 basis-48 break-words">
            <span className="font-medium">{actWords(does, on, value, words)}</span>
            {person !== null && <span> · {t('computers.by', { who: words.person(person) })}</span>}
            {end !== 'done' && <span className="text-secondary"> · {t(`computers.end.${end}`)}</span>}
          </span>
          <time dateTime={at} className="text-secondary tabular-nums">{times.time(at)}</time>
        </summary>
        {(isShown || isSearched) && (
          <div className="space-y-2 border-t border-subtle bg-sunken px-4 py-3 text-label">
            {values !== 'shown' && <p className="text-secondary">{t('computers.notForYou')}</p>}
            {why && <p className="break-words">{visible(why)}</p>}
            {value !== null && does !== 'key' && <p className="break-words">{t('computers.with', { value: visible(value) })}</p>}
            {says && <p className="break-words">{visible(says)}</p>}
            {refused.length > 0 && <p className="break-words">{t('computers.refused', { sites: refused.join(', ') })}</p>}
            {page && <p className="wrap-anywhere text-secondary">{[visible(page.title), visible(page.address)].filter((text) => text !== '').join(' · ')}</p>}
            {isShown && <div className="grid gap-3 sm:grid-cols-2">
              {([['computers.before', before], ['computers.after', picture]] as const).map(([name, shot]) => shot && (
                <figure key={name} className="min-w-0">
                  <figcaption className="mb-1 text-secondary">{t(before === null ? 'computers.shown' : name)}</figcaption>
                  <div className="relative overflow-hidden rounded-md border bg-white">
                    <Shot picture={shot} area={area} run={run} name={t(before === null ? 'computers.shown' : name)} />
                  </div>
                </figure>
              ))}
            </div>}
          </div>
        )}
      </details>
    </li>
  )
}
