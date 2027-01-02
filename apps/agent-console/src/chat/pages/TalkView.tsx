/** A conversation: what was said, the cards for what somebody has to decide, the sources beside it, and the field to go on. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { isHere, seesAllRuns } from '../../pages/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { deedOf, titleOfQuestion } from '../../inbox/own-title.ts'
import { EVERY_MS, useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { ForNow } from '../../stopped/ForNow.tsx'
import { OF_A_MESSAGE } from '../../stopped/of-a-message.ts'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { Said } from '../../ui/Voice.tsx'
import { daysAbove, entriesOf } from '../entries.ts'
import { toldOf } from '../sheets.ts'
import { type AnswerMessage, isOver, partsOf, type PersonMessage, Talk, type TalkState, textOf } from '../talk.ts'
import { problemWords, standingOf } from '../words.ts'
import { answerReader } from './LaterAnswerText.tsx'
import type { TalkPlace } from './Card.tsx'
import { Composer } from './Composer.tsx'
import { NotTaken } from './NotTaken.tsx'
import { DayAbove, OfOthers, Stop, TalkEntry } from './TalkEntry.tsx'
import { useSheets } from './use-sheets.tsx'
import { useSource } from './use-source.ts'

type Conversation = Answer<'conversations.get'>
/** Loaded with the first one that somebody opens. */
const SOURCE = { path: 'chat/source', load: async () => (await withLateTexts(import('./SourcePanel.tsx'), 'chat', 'files', 'inbox.data', 'inbox.files', 'inbox.values', 'onPaper', 'sentences')).SourcePanel }
/** Loaded with the first chart, table or document that opens beside a conversation. */
const SHEET = { path: 'chat/sheet', load: async () => (await withLateTexts(import('./SheetPanel.tsx'), 'figures', 'sheet')).SheetPanel }
const SUMMARY = { path: 'chat/summary', load: async () => (await withLateTexts(import('./SummaryWindow.tsx'), 'chat', 'chat.summary', 'runs.budget')).SummaryWindow }
/** Only where work is judged, and for whoever sees all runs of the area. */
const WHOLE = { path: 'chat/whole', load: async () => (await withLateTexts(import('../../quality/pages/AtItsPlace.tsx'), 'quality', 'quality.problem', 'quality.result', 'severity')).WholeTalk }
/** From here on a source stands beside the conversation, and does not cover it. */
const BESIDE = 1280

/** The conversation as the Runtime tells it, as long as the page is open. */
export function useTalk(area: string, conversation: string): { talk: Talk; state: TalkState } {
  const console = useConsole()
  const talk = useMemo(() => new Talk(console, { area, conversation }), [console.client, area, conversation])
  useEffect(() => talk.open(), [talk])
  return { talk, state: useSyncExternalStore(talk.subscribe, talk.get) }
}

export interface TalkViewProps {
  place: TalkPlace
  /** What `conversations.get` says of it, and how it is asked again. */
  about: Conversation
  onChange(): Promise<void>
  talk: Talk
  state: TalkState
  /** The person comes to write, and not to read. */
  isFirst?: boolean
}

export function TalkView({ place: given, about, onChange, talk, state: { messages, summary, heard, hasEarlier, deleted, cutAfter, at }, isFirst = false }: TalkViewProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  // asked again from time to time, with the same answer
  const place = useMemo(() => given, [JSON.stringify(given)])
  const times = useTimes(messages[0]?.at, heard.at(-1)?.at ?? messages.at(-1)?.at)
  const entries = useMemo(() => entriesOf(messages), [messages])
  const days = daysAbove(entries, times, useNow(60_000))
  const params = { area: place.area.id, conversation: about.id }
  const { data: agents } = useAnswer('conversations.agents', { params: { area: place.area.id } }, { every: 10 * EVERY_MS })
  const { data: judged } = useAnswer('quality.talk', { params }, { every: 10 * EVERY_MS, waits: !isHere({ feature: 'quality' }, place.area) || !seesAllRuns(place.area.roles) })
  // whoever stops what is being written does not mean a question that waits for days: that one has a button of its own
  const isAtWork = messages.some((one) => one.role === 'agent' && !isOver(one) && one.state !== 'waits')
  const newest = messages.findLast((one): one is PersonMessage => one.role === 'person')
  const { list, end, keepPlace, toEnd } = useScrolling(messages, talk)
  useNewsHeard(messages, about.agentTitle, place, isFirst)
  useOthersHeard(at === null ? null : heard.length)
  const agent = visible(about.agentTitle)
  const stopped = agents?.agents.find((one) => one.package === about.package && one.agent === about.agent)?.stopped ?? null
  const stop = isAtWork && <Stop place={place} conversation={about.id} talk={talk} text="chat.stop" />
  const [isSummaryOpen, setSummaryOpen] = useState(false)
  const bar = useKeptBar()
  const isBeside = useIsWide(BESIDE)
  const { open: source, show: openSource, close: closeSource } = useSource()
  const sheets = useSheets(params, messages, at, isBeside, isFirst)
  const { open: sheet, isShown: isSheetShown } = sheets
  const hasPane = isBeside && (source !== null || isSheetShown)
  const earlier = async (): Promise<void> => {
    keepPlace()
    await talk.earlier()
  }
  return (
    <div className={`grow ${hasPane ? `grid gap-6 ${source ? 'grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)]' : 'grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] print:block'}` : 'flex flex-col'}`}>
      <div className="flex min-w-0 grow flex-col gap-6">
        {about.connections && <p className="max-w-4xl text-label text-secondary wrap-anywhere">{about.connections.map(({ name, nameTitle, key, title }) => t('chat.choice', { name: visible(nameTitle ?? name), choice: visible(title ?? key) })).join(' · ')}</p>}
        {about.outside && <AlsoAt outside={about.outside} />}
        {deleted > 0 && !hasEarlier && <p className="text-label text-secondary">{t('chat.deleted', { count: deleted })}</p>}
        {hasEarlier && (
          <div>
            <Button onClick={() => void earlier()}>{t('chat.earlier')}</Button>
          </div>
        )}
        <ol ref={list} aria-label={t('chat.messages')} className="max-w-4xl grow space-y-6">
          {entries.map((entry) => (
            <li key={entry.key} data-entry={entry.key} className="min-w-0">
              <DayAbove day={days.get(entry.key)} />
              <TalkEntry entry={entry} place={place} conversation={about.id} agent={agent} asked={entry.by === 'agent' && !entry.isFirst ? textOf(messages.find((one) => one.role === 'person' && one.turn === entry.message.turn) ?? { parts: [] }) : ''} talk={talk} times={times} onSource={openSource} sheets={sheets.cards} judged={entry.by === 'agent' ? judged?.answers.find((one) => one.message === entry.message.turn) : undefined} />
            </li>
          ))}
        </ol>
        {judged && judged.talk.length > 0 && <OpenPage page={WHOLE} area={place.area.id} talk={judged.talk} />}
        {heard.length > 0 && <HeardElsewhere heard={heard} service={about.outside?.service ?? null} isOpen={about.state !== 'ended'} times={times} />}
        <Said className="max-w-4xl empty:hidden">{cutAfter !== null && cutAfter === messages.at(-1)?.number && <Notice>{t('chat.cut')}</Notice>}</Said>
        <div ref={bar} data-kept-bar className="sticky bottom-0 z-10 max-w-4xl space-y-2 border-t border-subtle bg-paper pt-3 pb-3 print:hidden">
          {summary && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-label text-secondary">
              <p className="min-w-0">{t('chat.older', { count: summary.messages })}{summary.by === 'person' && ` ${t('chat.older.yours')}`}</p>
              <Button onClick={() => setSummaryOpen(true)} className="min-h-8 border-transparent bg-transparent px-2 underline underline-offset-2">
                {t('chat.older.show')}
              </Button>
            </div>
          )}
          {sheets.line}
          {about.state !== 'ended' && !messages.some((one) => one.role === 'agent' && one.state === 'held') && <Said className="empty:hidden"><ForNow stopped={stopped} words={OF_A_MESSAGE} /></Said>}
          {about.state === 'ended' ? (
            <div data-tour-at="ended" className="flex flex-wrap items-start justify-end gap-2">
              <p className="min-w-0 flex-1 basis-32 text-label text-secondary">{t('chat.ended')}</p>
              {stop}
            </div>
          ) : (
            <Composer
              area={place.area.id}
              agent={agent}
              files={agents?.files ?? null}
              isFirst={isFirst}
              draft={about.id}
              newest={newest ? { number: newest.number, text: textOf(newest), files: partsOf(newest, 'file').length } : null}
              at={at}
              send={(message, key) => client('conversations.send', { params, body: { ...message, ...(sheet && { sheet: toldOf(sheet) }) } }, { idempotencyKey: key })}
              // it can have ended in another window, and after an answer that got lost the messages say whether this one came
              onFailed={() => void Promise.all([onChange(), talk.refresh()])}
              onTaken={() => {
                toEnd()
                void talk.refresh()
              }}
            >
              {stop}
            </Composer>
          )}
        </div>
        <div ref={end} />
      </div>
      {source && <OpenPage page={SOURCE} place={place} conversation={about.id} {...source} times={times} isBeside={isBeside} onOpen={(one) => openSource(one, null)} onClose={closeSource} />}
      {!source && sheet && isSheetShown && <OpenPage page={SHEET} area={place.area.id} conversation={about.id} open={sheet} known={sheets.cards.about?.find((one) => one.sheet === sheet.sheet)} onOpen={sheets.look} onClose={sheets.close} onHold={sheets.hold} onVersions={sheets.onVersions} isByPerson={sheets.isByPerson} isBeside={isBeside} cited={(turn, receipt) => messages.flatMap((one) => (one.role === 'agent' && one.turn === turn ? partsOf(one, 'source') : [])).find((one) => one.receipt === receipt)} notTaken={(error, at) => <NotTaken error={error} at={at} />} onSource={openSource} times={times} mayChange={about.state !== 'ended'} onChanged={() => void talk.refresh()} />}
      {sheets.known}
      {isSummaryOpen && <OpenPage page={SUMMARY} area={place.area.id} conversation={about.id} mayCorrect={about.state !== 'ended'} times={times} onClose={() => setSummaryOpen(false)} onChange={() => void talk.refresh()} />}
    </div>
  )
}

/** Where else the conversation stands, so that an agent of the company can go on with it there: its address and the name that the person has in it. */
function AlsoAt({ outside: { service, address, person } }: { outside: NonNullable<Conversation['outside']> }) {
  const { t } = useTexts()
  const name = visible(service)
  return (
    <details className="max-w-4xl text-label print:hidden">
      <summary className="min-h-6 text-secondary pointer-coarse:min-h-11">{t('chat.alsoAt', { service: name })}</summary>
      <div className="mt-2 space-y-3 rounded-lg border border-subtle bg-paper p-4">
        <p className="max-w-prose">{t('chat.alsoAt.what')}</p>
        <CopyText text={address} name={t('chat.alsoAt.address', { service: name })} label={t('chat.alsoAt.copy')} copied="chat.alsoAt.copied" notCopied="chat.notCopied" />
        <p className="wrap-anywhere text-secondary">{t('chat.alsoAt.person', { person: visible(person) })}</p>
      </div>
    </details>
  )
}

/** What somebody has added to the conversation there since the last message here. */
function HeardElsewhere({ heard, service, isOpen, times }: { heard: TalkState['heard']; /** Null: it does not stand there any more. */ service: string | null; isOpen: boolean; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  const title = service === null ? t('chat.heard.before') : t('chat.heard', { service: visible(service) })
  return (
    <section aria-labelledby={id} className="max-w-4xl space-y-2 rounded-2xl border border-subtle bg-paper px-4 py-3">
      <h2 id={id} className="text-label font-semibold wrap-anywhere">{title}</h2>
      <OfOthers messages={heard} isOwn label={title} times={times} className="text-label" />
      {isOpen && <p className="text-label text-secondary">{t('chat.heard.next')}</p>}
    </section>
  )
}

/** What the person was reading: what goes through the upper edge of the window, or stands next below it, and where it begins. */
interface Reading {
  entry: string
  top: number
}
const isReading = (kept: unknown): kept is Reading => typeof kept === 'object' && kept !== null && 'entry' in kept && 'top' in kept
/** How long the page looks for what was read, and how long it stays there once that is found: cards and pictures get their size after the words. */
const COMES_WITHIN_MS = 30_000
const STAYS_MS = 3_000
const ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/**
 * A page opens at its end and stays there while words come, as long as the person has not gone up to read. Whoever fills in a form is not moved.
 * Older messages come in above, and what the person sees stays where it is. Whoever went on from an older message and goes back, or reads the page again,
 * is at that message again, with all that had to be asked for above the end.
 */
function useScrolling(messages: TalkState['messages'], talk: Talk) {
  const { address } = useConsole()
  const list = useRef<HTMLOListElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const wanted = useRef<Reading | null>(null)
  const isFound = useRef(false)
  const isAtEnd = useRef(true)
  const height = useRef<number | null>(null)
  useLayoutEffect(() => {
    const kept = address.kept('reading')
    if (!isReading(kept)) return
    wanted.current = kept
    isAtEnd.current = false
  }, [])
  /** Whether the page is still being brought to what the person was reading. */
  const bring = useCallback((): boolean => {
    if (wanted.current === null) return false
    const entry = list.current?.querySelector(`[data-entry="${CSS.escape(wanted.current.entry)}"]`)
    if (!entry) return true
    if (!isFound.current) setTimeout(() => (wanted.current = null), STAYS_MS)
    isFound.current = true
    const by = entry.getBoundingClientRect().top - wanted.current.top
    if (Math.abs(by) > 1) window.scrollBy(0, by)
    return true
  }, [])
  useEffect(() => {
    let last = window.scrollY
    let timer: ReturnType<typeof setTimeout> | undefined
    const { visits } = address
    const keep = (): void => {
      if (address.visits !== visits || wanted.current !== null) return
      const entry = isAtEnd.current ? undefined : [...(list.current?.children ?? [])].find((one) => one.getBoundingClientRect().bottom > 0)
      const reading = entry ? { entry: (entry as HTMLElement).dataset.entry!, top: Math.round(entry.getBoundingClientRect().top) } : null
      if (reading !== null || isReading(address.kept('reading'))) address.keep('reading', reading)
    }
    // the page can have grown before the browser tells of the way to its old end: only who goes up leaves the end
    const look = (): void => {
      // the browser brings a page back by itself too, and knows less: only how many pixels it was
      if (bring()) return
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80) isAtEnd.current = true
      else if (window.scrollY < last) isAtEnd.current = false
      last = window.scrollY
      clearTimeout(timer)
      timer = setTimeout(keep, 150)
    }
    const goOn = (): void => {
      wanted.current = null
      last = window.scrollY
    }
    const late = setTimeout(goOn, COMES_WITHIN_MS)
    window.addEventListener('scroll', look, { passive: true })
    for (const name of ACTS) window.addEventListener(name, goOn, { capture: true, passive: true })
    return () => {
      wanted.current = null
      clearTimeout(timer)
      clearTimeout(late)
      window.removeEventListener('scroll', look)
      for (const name of ACTS) window.removeEventListener(name, goOn, true)
    }
  }, [])
  const follow = useCallback((): void => {
    if (bring()) return
    if (isAtEnd.current && !document.activeElement?.closest('[data-card]')) window.scrollTo(0, document.documentElement.scrollHeight)
  }, [])
  useLayoutEffect(() => {
    if (height.current !== null) {
      // a browser that keeps the place by itself has done so already
      const grown = document.documentElement.scrollHeight - height.current
      if (grown > 0 && window.scrollY < grown) window.scrollTo(0, window.scrollY + grown)
      height.current = null
    } else follow()
  }, [messages])
  // what was read stands in the older messages
  const isThere = messages.length > 0
  useEffect(() => {
    const ask = async (): Promise<void> => {
      while (wanted.current !== null) {
        const { messages: [first], hasEarlier } = talk.get()
        if (!first || !hasEarlier || first.number <= Number.parseInt(wanted.current.entry, 10)) return
        if (!(await talk.earlier())) await new Promise((done) => setTimeout(done, 2000))
      }
    }
    void ask()
  }, [isThere, talk])
  // a card gets its values some time after the message, and the keyboard of a telephone takes half of the window: whoever reads the end is still there
  useEffect(() => {
    const seen = new ResizeObserver(follow)
    seen.observe(list.current!)
    window.addEventListener('resize', follow)
    return () => {
      seen.disconnect()
      window.removeEventListener('resize', follow)
    }
  }, [])
  return {
    list, end,
    keepPlace: (): void => {
      height.current = document.documentElement.scrollHeight
      isAtEnd.current = false
    },
    toEnd: (): void => {
      isAtEnd.current = true
    },
  }
}

/** Reads out that somebody has added something at the other place. Null: nobody knows yet what is there. */
function useOthersHeard(count: number | null): void {
  const { t } = useTexts()
  const { voice } = useConsole()
  const known = useRef<number | null>(null)
  useEffect(() => {
    if (count !== null && known.current !== null && count > known.current) voice.say(t('chat.heard.said', { count: count - known.current }), { from: 'heard' })
    known.current = count
  }, [count])
}

const failedAt = ({ state, at }: AnswerMessage): string | null => (state === 'failed' ? at : null)

/**
 * Reads out each answer once, when it is whole, and each new card. What was there when the page came is not read out, unless the person has begun the
 * conversation just now: a quick answer, or the sentence that there is none, is there before the page is. An answer is no aside of what the person has just
 * done: it can come in the same moment as "You said yes", and is what they wait for.
 */
export function useNewsHeard(messages: TalkState['messages'], agentTitle: string, place: TalkPlace, isBegun: boolean): void {
  const texts = useTexts()
  const { voice } = useConsole()
  const known = useRef<Map<number, { isOver: boolean; failedAt: string | null; heard: string; asked: Set<string> }> | null>(null)
  useEffect(() => {
    if (messages.length === 0 || agentTitle === '') return
    const answers = messages.filter((one): one is AnswerMessage => one.role === 'agent')
    const before = known.current
    known.current = new Map(answers.map((one) => [one.turn, { isOver: isOver(one), failedAt: failedAt(one), heard: isOver(one) ? textOf(one) : (before?.get(one.turn)?.heard ?? ''), asked: new Set([...partsOf(one, 'approval'), ...partsOf(one, 'question')].map(({ id }) => id)) }]))
    if (!before && !isBegun) return
    const oldest = before ? Math.min(...before.keys()) : 0
    for (const answer of answers.filter(({ turn }) => turn >= oldest)) {
      const was = before?.get(answer.turn)
      for (const one of [...partsOf(answer, 'approval'), ...partsOf(answer, 'question')]) {
        if (one.state !== 'open' || was?.asked.has(one.id)) continue
        const title = one.kind === 'approval' ? deedOf(texts, { title: one.title ?? texts.t('inbox.approval'), amount: one.amount }) : titleOfQuestion(texts, one.title ?? '') || texts.t('inbox.question')
        voice.say(`${title}. ${standingOf(texts, one).words}.`, { from: one.id })
      }
      // one that had failed can be over again without a word in between: it was tried once more while the page was cut off
      if (!isOver(answer) || (was?.isOver && was.failedAt === failedAt(answer))) continue
      // whoever hears it cannot see which sentences are marked. What they have heard already is not said once more
      const heard = was?.heard && textOf(answer).startsWith(was.heard) ? was.heard.length : 0
      const words = answerReader().then(({ inWords, spoken }) => spoken(heard > 0 ? textOf(answer).slice(heard) : inWords(texts, answer)), () => textOf(answer).slice(heard))
      const why = answer.state === 'failed' && answer.problem ? problemWords(texts, answer.problem) : answer.state === 'stopped' ? texts.t('chat.state.stopped') : ''
      void words.then((said) => voice.say([`${visible(agentTitle)}:`, visible(said), why].filter((part) => part !== '').join(' '), { from: `answer ${answer.turn}` }))
    }
  }, [messages, agentTitle, place.area.id])
}

