/** One message on the page of a conversation: what the person said, or the answer with its cards, its sources and how it stands. */
import { memo, useRef, useState, type ReactNode } from 'react'
import { addressOf, type Answer, ApiError, Unreachable } from '../../api/client.ts'
import { withLateTexts, type TextKey } from '../../i18n/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import { FileIsRead } from '../../runs/pages/FileIsRead.tsx'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, type Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Entry } from '../entries.ts'
import { sheetsOf } from '../sheets.ts'
import { tablesOf } from '../tables.ts'
import { heldInWords, heldOf, leftOutOf } from '../held.ts'
import { type AnswerMessage, isOver, type Part, partsOf, type PersonMessage, type Talk, textOf } from '../talk.ts'
import { drawsPicture, problemWords, showsSheet } from '../words.ts'
import { AgentTile } from './AgentTile.tsx'
import { AnswerButtons } from './AnswerButtons.tsx'
import type { AnswerTextProps } from './AnswerText.tsx'
import type { TalkPlace } from './Card.tsx'
import { LaterAnswerText } from './LaterAnswerText.tsx'
import { NotTaken } from './NotTaken.tsx'
import type { SheetCardsProps } from './SheetCards.tsx'
import { TABLE, ToolLines } from './ToolLines.tsx'

/** Loaded with the first file that an agent has made. */
const MADE = { path: 'files/made', load: async () => (await withLateTexts(import('../../files/MadeFile.tsx'), 'files', 'inbox.files', 'made')).MadeFile }
/** Loaded with the first chart, table or document that stands beside a conversation. */
const SHEETS = { path: 'chat/sheet-cards', load: async () => (await withLateTexts(import('./SheetCards.tsx'), 'figures', 'sheet')).SheetCards }
/** Loaded with the first answer that was judged. */
const SCORES = { path: 'chat/scores', load: async () => (await withLateTexts(import('../../quality/pages/AtItsPlace.tsx'), 'quality', 'quality.problem', 'quality.result', 'severity')).AtItsPlace }
/** Loaded with the first thing that somebody is asked: most answers ask nothing, and hardly one asks for a yes and for something to know. */
const APPROVAL = { path: 'chat/approval', load: async () => (await withLateTexts(import('./ApprovalCard.tsx'), 'chat', 'content.kind', 'files', 'inbox.changes', 'inbox.data', 'inbox.decide', 'inbox.done', 'inbox.earlier', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.no', 'inbox.now', 'inbox.problem', 'inbox.question', 'inbox.said', 'inbox.sight', 'inbox.values', 'inbox.what', 'inbox.when', 'unsure')).ApprovalCard }
const QUESTION = { path: 'chat/question', load: async () => (await withLateTexts(import('./QuestionCard.tsx'), 'chat', 'content.kind', 'files', 'inbox.done', 'inbox.field', 'inbox.files', 'inbox.limit', 'inbox.lost', 'inbox.problem', 'inbox.question', 'inbox.said', 'inbox.values', 'inbox.when', 'unsure')).QuestionCard }

export interface TalkEntryProps {
  entry: Entry
  place: TalkPlace
  conversation: string
  agent: string
  /** What the person had asked, for a part of an answer that stands further down. */
  asked: string
  talk: Talk
  times: Times
  onSource: AnswerTextProps['onSource']
  /** What stands beside the conversation, and how to open it. */
  sheets: Pick<SheetCardsProps, 'about' | 'open' | 'onOpen'>
  /** What judges say about this answer, for whoever sees the scores of the area (EVA-3). */
  judged: Answer<'quality.talk'>['answers'][number] | undefined
}

/** Words come in many times a second, and only the last one of perhaps a thousand messages changes with them. */
export const TalkEntry = memo(
  function TalkEntry({ entry, ...rest }: TalkEntryProps) {
    return entry.by === 'person' ? <Said message={entry.message} {...rest} /> : <Answered entry={entry} {...rest} />
  },
  ({ entry: before, ...others }, { entry: now, ...rest }) =>
    before.message === now.message && (before.by === 'person' || now.by === 'person' || (before.isFirst === now.isFirst && before.isLast === now.isLast)) && (Object.keys(others) as Array<keyof typeof others>).every((name) => others[name] === rest[name]),
)

/** From which day the messages below it are. The time below a message says no day. */
export const DayAbove = ({ day }: { day: string | undefined }) => (day === undefined ? null : <p data-day-above className="mb-6 text-center text-label text-secondary">{day}</p>)

function Said({ message, place, times }: Pick<TalkEntryProps, 'place' | 'times'> & { message: PersonMessage }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const text = textOf(message)
  const files = partsOf(message, 'file')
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
      {partsOf(message, 'before').map(({ from, messages }) => {
        const words = t(from === 'elsewhere' ? 'chat.before.elsewhere' : 'chat.before', { count: messages.length })
        return (
          <details key={from} className="mt-2 text-label">
            <summary className="min-h-6 text-secondary pointer-coarse:min-h-11">{words}</summary>
            <OfOthers messages={messages} isOwn={from === 'elsewhere'} label={words} times={times} className="mt-1 max-h-64 overflow-y-auto" />
          </details>
        )
      })}
      <p className="mt-1 text-end text-label text-secondary">{times.time(message.at)}</p>
    </article>
  )
}

/** In a conversation at a memory service, the messages of the person themselves have this name. */
const PERSON = 'user'

/** What others have said, and what the person has said at another place (`isOwn`). */
export function OfOthers({ messages, isOwn, label, times, className }: { messages: Part<'before'>['messages']; isOwn: boolean; label: string; times: Times; className: string }) {
  const { t } = useTexts()
  return (
    <ul className={`space-y-2 ${className}`} tabIndex={0} aria-label={label}>
      {messages.map(({ by, at, text }, index) => (
        <li key={index} className="min-w-0">
          <p className="text-secondary">
            <bdi>{isOwn && by === PERSON ? t('chat.you') : visible(by)}</bdi> · {times.moment(at)}
          </p>
          <p dir="auto" className="break-words whitespace-pre-wrap">
            {visible(text)}
          </p>
        </li>
      ))}
    </ul>
  )
}

function FileChip({ file, href }: { file: Part<'file'>; href: string }) {
  const { t, language } = useTexts()
  if (file.staysIn !== undefined)
    return (
      <span className="inline-flex min-h-6 max-w-full flex-wrap items-center gap-x-1.5 rounded-2xl bg-paper px-3 text-label">
        <Icon name="file" />
        <bdi className="truncate">{visible(file.name)}</bdi> <span className="text-secondary">{sizeOf(language, file.size)} · {t('files.stays', { place: visible(file.staysIn) })}</span>
      </span>
    )
  return (
    <a href={href} target="_blank" rel="noopener" className="inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full bg-paper px-3 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <Icon name="file" />
      <bdi className="truncate">{visible(file.name)}</bdi> <span className="shrink-0 text-secondary">{sizeOf(language, file.size)}</span>
    </a>
  )
}

function Answered({ entry: { message, blocks, isFirst, isLast }, place, conversation, agent, asked, talk, times, onSource, sheets, judged }: Omit<TalkEntryProps, 'entry'> & { entry: Extract<Entry, { by: 'agent' }> }) {
  const texts = useTexts()
  const { t } = texts
  if (!isFirst && !isLast && blocks.length === 0) return null
  const tools = partsOf(message, 'tool')
  const sources = partsOf(message, 'source')
  const held = heldOf(message)
  const heldWords = held ? heldInWords(texts, held) : ''
  const leftOut = leftOutOf(held)
  const isWritten = isLast && message.state === 'works'
  return (
    <article aria-label={t('chat.agent.at', { agent, at: times.moment(message.at) })} data-tour-at={isLast ? 'answer' : undefined} className="flex min-w-0 gap-3">
      <AgentTile title={agent} />
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <p className="font-semibold break-words">{agent}</p>
          {isFirst && <ToolLines place={place} conversation={conversation} answer={message} times={times} />}
        </div>
        {isFirst && message.isNewer && <p className="text-label text-secondary">{t('chat.newer', { version: visible(message.release.version) })}</p>}
        {asked !== '' && <p className="text-label break-words text-secondary">{t('chat.goesOn', { text: visible(inShort(asked)) })}</p>}
        {!message.isReadable && <p className="text-secondary">{t('chat.notReadable')}</p>}
        {blocks.map((block, index) =>
          block.kind === 'text' ? (
            <LaterAnswerText key={index} text={block.text} from={block.from} held={held} sources={sources} isWritten={isWritten && index === blocks.length - 1} onSource={onSource} />
          ) : block.asked.kind === 'approval' ? (
            <OpenPage key={block.asked.id} page={APPROVAL} place={place} asked={block.asked} tool={tools.find(({ call }) => call === block.asked.call)} times={times} />
          ) : (
            <OpenPage key={block.asked.id} page={QUESTION} place={place} asked={block.asked} times={times} />
          ),
        )}
        {isLast && leftOut.length > 0 && (
          <div className="rounded-lg bg-info-tint px-3 py-2 text-label">
            <p className="font-medium">{t('sentences.asked.leftOut')}</p>
            <ul className="mt-1 list-disc space-y-1 ps-5">
              {leftOut.map((what, index) => <li key={index} className="break-words"><bdi>{what}</bdi></li>)}
            </ul>
          </div>
        )}
        {isLast && heldWords !== '' && <p className="text-label text-secondary">{heldWords}</p>}
        {isLast && message.isReadable && tablesOf(message).map(({ id }) => <OpenPage key={id} page={TABLE} area={place.area.id} conversation={conversation} id={id} />)}
        {isLast && message.isReadable && sheetsOf(message).length > 0 && <OpenPage page={SHEETS} shown={sheetsOf(message)} {...sheets} />}
        {isLast && partsOf(message, 'file').map((file) => <OpenPage key={file.id} page={MADE} area={place.area.id} file={file} />)}
        {isLast && <HowItStands place={place} answer={message} conversation={conversation} talk={talk} times={times} />}
        {isLast && judged && <OpenPage page={SCORES} area={place.area.id} one={judged} />}
        {isLast && isOver(message) && message.isReadable && <AnswerButtons place={place} answer={message} talk={talk} />}
      </div>
    </article>
  )
}

const inShort = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`
}

/** What a person has to know of an answer that is not there. */
function HowItStands({ place, answer, conversation, talk, times }: Pick<TalkEntryProps, 'place' | 'conversation' | 'talk' | 'times'> & { answer: AnswerMessage }) {
  const texts = useTexts()
  const { t } = texts
  switch (answer.state) {
    case 'in_line':
      return <Quiet>{answer.waitsFor ? toldSentence(texts, answer.waitsFor, { does: 'waits', isTheirs: true, moment: times.moment }) : t('chat.state.in_line')}</Quiet>
    case 'works': {
      if (answer.reads) return <FileIsRead {...answer.reads} then="answer" />
      const tool = partsOf(answer, 'tool').findLast(({ state }) => state === 'works')
      return (
        <Quiet>
          <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />
          {tool?.tool.kind === 'code' ? t('chat.state.calculates') : tool?.tool.kind === 'file' ? t('chat.state.opens') : tool?.tool.kind === 'write' ? t(drawsPicture(tool) ? 'chat.state.draws' : 'chat.state.writes') : tool && showsSheet(tool) ? t('chat.state.shows') : tool ? t('chat.state.uses', { tool: visible(tool.title) }) : t('chat.state.works')}
        </Quiet>
      )
    }
    case 'waits':
      return (
        <div className="flex flex-wrap gap-2">
          <Stop place={place} conversation={conversation} talk={talk} turn={answer.turn} text="chat.stop.one" />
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
          {answer.run !== null && FOR_OTHERS.has(answer.problem?.code ?? 'failed') && <p className="wrap-anywhere text-secondary select-all">{t('shell.error.number', { number: answer.run })}</p>}
          {answer.canTryAgain && <Again place={place} conversation={conversation} talk={talk} />}
        </Notice>
      )
    default:
      return null
  }
}

/** Other words do not help here. Whoever looks after the agent finds the run by its number (`FOR_OTHERS` in `packages/agent-runtime/src/conversations/sentences.ts`). */
const FOR_OTHERS: ReadonlySet<string> = new Set(['failed', 'model_away', 'model_not_ready', 'overdue', 'result_unknown'])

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
export function Stop({ place, conversation, talk, turn, text }: { place: TalkPlace; conversation: string; talk: Talk; turn?: number; text: TextKey }) {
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
