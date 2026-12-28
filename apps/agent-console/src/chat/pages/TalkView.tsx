/** A conversation: what was said, the cards for what somebody has to decide, what the agent used for each answer, and the field to go on. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { addressOf, ApiError, Unreachable, type Answer } from '../../api/client.ts'
import { withLateTexts, type TextKey } from '../../i18n/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import type { Times } from '../../runs/times.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, type Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { entriesOf, type Entry } from '../entries.ts'
import { type AnswerMessage, isOver, type Part, partsOf, type PersonMessage, Talk, type TalkState, textOf } from '../talk.ts'
import { problemWords, standingOf } from '../words.ts'
import { AnswerText, spoken } from './AnswerText.tsx'
import type { TalkPlace } from './Card.tsx'
import { Composer } from './Composer.tsx'
import { NotTaken } from './NotTaken.tsx'
import { ToolLines } from './ToolLines.tsx'
import { deedOf } from '../../inbox/words.ts'

type Conversation = Answer<'conversations.get'>
/** Loaded with the first thing that somebody is asked: most answers ask nothing. */
const CARD = { path: 'chat/card', load: async () => (await withLateTexts(import('./AskedCard.tsx'), 'chat', 'documents')).AskedCard }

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
}

export function TalkView({ place, about, onChange, talk, state: { messages, hasEarlier, deleted, at } }: TalkViewProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const times = useTimes(messages[0]?.at, messages.at(-1)?.at)
  const entries = useMemo(() => entriesOf(messages), [messages])
  const params = { area: place.area.id, conversation: about.id }
  // whoever stops what is being written does not mean a question that waits for days: that one has a button of its own
  const isAtWork = messages.some((one) => one.role === 'agent' && !isOver(one) && one.state !== 'waits')
  const newest = messages.findLast((one): one is PersonMessage => one.role === 'person')
  const { list, end, keepPlace, toEnd } = useScrolling(messages)
  useNewsHeard(messages, about.agentTitle, place)
  const agent = visible(about.agentTitle)
  const stop = isAtWork && <Stop place={place} conversation={about.id} talk={talk} text="chat.stop" />
  const earlier = async (): Promise<void> => {
    keepPlace()
    await talk.earlier()
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {deleted > 0 && !hasEarlier && <p className="text-label text-secondary">{t('chat.deleted', { count: deleted })}</p>}
      {hasEarlier && (
        <div>
          <Button onClick={() => void earlier()}>{t('chat.earlier')}</Button>
        </div>
      )}
      <ol ref={list} aria-label={t('chat.messages')} className="space-y-6">
        {entries.map((entry) => (
          <li key={entry.key} className="min-w-0">
            {entry.by === 'person' ? <Said message={entry.message} place={place} times={times} /> : <Answered entry={entry} place={place} about={about} agent={agent} messages={messages} talk={talk} times={times} />}
          </li>
        ))}
      </ol>
      <div className="sticky bottom-0 z-10 space-y-2 border-t border-subtle bg-paper pt-3 pb-3">
        {about.state === 'ended' ? (
          <div className="flex flex-wrap items-start justify-end gap-2">
            <p className="min-w-0 flex-1 basis-32 text-label text-secondary">{t('chat.ended')}</p>
            {stop}
          </div>
        ) : (
          <Composer
            agent={agent}
            newest={newest ? { number: newest.number, text: textOf(newest) } : null}
            at={at}
            send={(text, key) => client('conversations.send', { params, body: { text } }, { idempotencyKey: key })}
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
  )
}

/**
 * A page opens at its end and stays there while words come, as long as the person has not gone up to read. Whoever fills in a form is not moved.
 * Older messages come in above, and what the person sees stays where it is.
 */
function useScrolling(messages: TalkState['messages']) {
  const list = useRef<HTMLOListElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const isAtEnd = useRef(true)
  const height = useRef<number | null>(null)
  useEffect(() => {
    const look = (): void => {
      isAtEnd.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80
    }
    window.addEventListener('scroll', look, { passive: true })
    return () => window.removeEventListener('scroll', look)
  }, [])
  const follow = useCallback((): void => {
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
  // a card gets its values some time after the message
  useEffect(() => {
    const seen = new ResizeObserver(follow)
    seen.observe(list.current!)
    return () => seen.disconnect()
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

/**
 * Reads out each answer once, when it is whole, and each new card. What was there when the page came is not read out. An answer is no aside of what the
 * person has just done: it can come in the same moment as "You said yes", and is what they wait for.
 */
function useNewsHeard(messages: TalkState['messages'], agentTitle: string, place: TalkPlace): void {
  const texts = useTexts()
  const { voice } = useConsole()
  const known = useRef<Map<number, { isOver: boolean; length: number; asked: Set<string> }> | null>(null)
  useEffect(() => {
    if (messages.length === 0) return
    const answers = messages.filter((one): one is AnswerMessage => one.role === 'agent')
    const before = known.current
    known.current = new Map(answers.map((one) => [one.turn, { isOver: isOver(one), length: isOver(one) ? textOf(one).length : (before?.get(one.turn)?.length ?? 0), asked: new Set([...partsOf(one, 'approval'), ...partsOf(one, 'question')].map(({ id }) => id)) }]))
    if (!before) return
    const oldest = Math.min(...before.keys())
    for (const answer of answers.filter(({ turn }) => turn >= oldest)) {
      const was = before.get(answer.turn)
      for (const one of [...partsOf(answer, 'approval'), ...partsOf(answer, 'question')]) {
        if (one.state !== 'open' || was?.asked.has(one.id)) continue
        const title = one.kind === 'approval' ? deedOf(texts, { title: one.title ?? texts.t('inbox.approval'), amount: one.amount }) : visible(one.title ?? '') || texts.t('inbox.question')
        voice.say(`${title}. ${standingOf(texts, one).words}.`, { from: one.id })
      }
      if (!isOver(answer) || was?.isOver) continue
      const words = spoken(textOf(answer).slice(was?.length ?? 0))
      const why = answer.state === 'failed' && answer.problem ? problemWords(texts, answer.problem) : answer.state === 'stopped' ? texts.t('chat.state.stopped') : ''
      voice.say([`${visible(agentTitle)}:`, visible(words), why].filter((part) => part !== '').join(' '), { from: `answer ${answer.turn}` })
    }
  }, [messages, place.area.id])
}

function Said({ message, place, times }: { message: PersonMessage; place: TalkPlace; times: Times }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const text = textOf(message)
  const files = partsOf(message, 'file')
  const before = partsOf(message, 'before')[0]?.messages ?? []
  return (
    <article aria-label={t('chat.you.at', { at: times.moment(message.at) })} className="ms-auto w-fit max-w-[85%] min-w-0 rounded-2xl bg-accent-tint px-4 py-2.5">
      {message.isReadable ? <p dir="auto" className="break-words whitespace-pre-wrap">{visible(text)}</p> : <p className="text-secondary">{t('chat.notReadable')}</p>}
      {files.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.id} className="min-w-0">
              <FileChip file={file} href={address.base + addressOf('files.content', { area: place.area.id, file: file.id })} />
            </li>
          ))}
        </ul>
      )}
      {before.length > 0 && (
        <details className="mt-2 text-label">
          <summary className="min-h-6 text-secondary pointer-coarse:min-h-11">{t('chat.before', { count: before.length })}</summary>
          <ul className="mt-1 max-h-64 space-y-2 overflow-y-auto" tabIndex={0} aria-label={t('chat.before', { count: before.length })}>
            {before.map(({ by, at, text: words }, index) => (
              <li key={index} className="min-w-0">
                <p className="text-secondary">
                  <bdi>{visible(by)}</bdi> · {times.moment(at)}
                </p>
                <p dir="auto" className="break-words whitespace-pre-wrap">
                  {visible(words)}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-1 text-end text-label text-secondary">{times.time(message.at)}</p>
    </article>
  )
}

function FileChip({ file, href }: { file: Part<'file'>; href: string }) {
  const { language } = useTexts()
  return (
    <a href={href} target="_blank" rel="noopener" className="inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full bg-paper px-3 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <Icon name="file" />
      <bdi className="truncate">{visible(file.name)}</bdi> <span className="shrink-0 text-secondary">{sizeOf(language, file.size)}</span>
    </a>
  )
}

interface AnsweredProps {
  entry: Extract<Entry, { by: 'agent' }>
  place: TalkPlace
  about: Conversation
  agent: string
  messages: TalkState['messages']
  talk: Talk
  times: Times
}

function Answered({ entry: { message, blocks, isFirst, isLast }, place, about, agent, messages, talk, times }: AnsweredProps) {
  const { t } = useTexts()
  if (!isFirst && !isLast && blocks.length === 0) return null
  const tools = partsOf(message, 'tool')
  const asked = !isFirst ? textOf(messages.find((one) => one.role === 'person' && one.turn === message.turn) ?? { parts: [] }) : ''
  const isWritten = isLast && message.state === 'works'
  return (
    <article aria-label={t('chat.agent.at', { agent, at: times.moment(message.at) })} className="flex min-w-0 gap-3">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-tint-strong text-label font-semibold text-accent uppercase">
        {[...agent][0]}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <p className="font-semibold break-words">{agent}</p>
          {isFirst && <ToolLines place={place} conversation={about.id} answer={message} times={times} />}
        </div>
        {isFirst && message.isNewer && <p className="text-label text-secondary">{t('chat.newer', { version: visible(message.release.version) })}</p>}
        {asked !== '' && <p className="text-label break-words text-secondary">{t('chat.goesOn', { text: visible(inShort(asked)) })}</p>}
        {!message.isReadable && <p className="text-secondary">{t('chat.notReadable')}</p>}
        {blocks.map((block, index) =>
          block.kind === 'text' ? (
            <AnswerText key={index} text={block.text} sources={partsOf(message, 'source')} isWritten={isWritten && index === blocks.length - 1} />
          ) : (
            <OpenPage key={block.asked.id} page={CARD} place={place} asked={block.asked} tool={tools.find(({ call }) => call === block.asked.call)} times={times} />
          ),
        )}
        {isLast && <HowItStands place={place} answer={message} about={about} talk={talk} times={times} />}
      </div>
    </article>
  )
}

const inShort = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`
}

/** What a person has to know of an answer that is not there. */
function HowItStands({ place, answer, about, talk, times }: { place: TalkPlace; answer: AnswerMessage; about: Conversation; talk: Talk; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  switch (answer.state) {
    case 'in_line':
      return <Quiet>{answer.waitsFor ? toldSentence(texts, answer.waitsFor, { does: 'waits', isTheirs: true, moment: times.moment }) : t('chat.state.in_line')}</Quiet>
    case 'works': {
      const tool = partsOf(answer, 'tool').findLast(({ state }) => state === 'works')
      return (
        <Quiet>
          <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />
          {tool ? t('chat.state.uses', { tool: visible(tool.title) }) : t('chat.state.works')}
        </Quiet>
      )
    }
    case 'waits':
      return (
        <div className="flex flex-wrap gap-2">
          <Stop place={place} conversation={about.id} talk={talk} turn={answer.turn} text="chat.stop.one" />
        </div>
      )
    case 'held':
      return <Notice>{t('chat.state.held')}</Notice>
    case 'stopped':
      return <Quiet>{t('chat.state.stopped')}</Quiet>
    case 'failed':
      return (
        <Notice kind="bad">
          <p>{answer.problem ? problemWords(texts, answer.problem) : t('chat.problem.failed')}</p>
          {answer.canTryAgain && <Again place={place} conversation={about.id} talk={talk} />}
        </Notice>
      )
    default:
      return null
  }
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-2 text-label text-secondary">{children}</p>

/** A button that sends something without words of the person. A second press while it is on its way sends nothing. */
function usePressed(talk: Talk, does: () => Promise<unknown>): { press(): void; isOff: boolean; error: ReactNode } {
  const [state, setState] = useState<'idle' | 'sends' | ApiError | Lost>('idle')
  const isBusy = useRef(false)
  const press = async (): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState('sends')
    try {
      await does()
      setState('idle')
    } catch (error) {
      if (!(error instanceof ApiError || error instanceof Unreachable)) throw error
      setState(failureOf(error))
    } finally {
      isBusy.current = false
      void talk.refresh()
    }
  }
  return {
    press: () => void press(), isOff: state === 'sends',
    error: <NotTaken error={typeof state === 'object' ? state : null} at={talk.get().at} />,
  }
}

/** With `turn` it stops that one answer, also when a person has to decide. Without it, whatever is on its way or in the line. */
function Stop({ place, conversation, talk, turn, text }: { place: TalkPlace; conversation: string; talk: Talk; turn?: number; text: TextKey }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const button = useRef<HTMLSpanElement>(null)
  const { press, isOff, error } = usePressed(talk, async () => {
    // the button goes away. Whoever has pressed it beside the field goes on there, and not at the top of a long page
    const field = button.current?.closest('form')?.querySelector('textarea')
    talk.stopped((await client('conversations.stop', { params: { area: place.area.id, conversation }, body: { ...(turn !== undefined && { turn }) } })).turns)
    if (document.activeElement === document.body) field?.focus()
  })
  return (
    <>
      <span ref={button} className="contents">
        <Button disabled={isOff} onClick={press}>
          <Icon name="stop" />
          {t(text)}
        </Button>
      </span>
      <div className="order-last basis-full empty:hidden has-[>:empty]:hidden">{error}</div>
    </>
  )
}

function Again({ place, conversation, talk }: { place: TalkPlace; conversation: string; talk: Talk }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { press, isOff, error } = usePressed(talk, () => client('conversations.again', { params: { area: place.area.id, conversation } }))
  return (
    <>
      <Button className="mt-2" disabled={isOff} onClick={press}>
        {t('chat.again')}
      </Button>
      {error}
    </>
  )
}
