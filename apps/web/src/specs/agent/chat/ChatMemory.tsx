/**
 * LIV-6: how much of the open chat its agent still knows:
 *
 * - `MemoryRing` at the chat's menu: a ring that fills with the chat, with its number, orange once the chat is nearly full. Its
 *   words open beside it, with **Go on in a new chat**.
 * - `MemoryLine` in the chat, before the first message that the agent still gets.
 * - `GoOnOffer` above the question box, once in each chat that is nearly full; `ChatFull` in place of the box when the chat takes
 *   no question any more; `WentOn` where the person went on already.
 */
import { AGENT_CHAT_LIMITS, type AgentChatLink, type AgentChatMemory } from '@nexgile/platform-client'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber, formatPercent } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { isNearlyFull, memoryDetails, memoryWords, offerWords } from './chat-memory'
import { PRESSED } from './TodoCard'

/** What the open chat's view needs of it. */
export interface ChatMemoryPart {
  /** Undefined: not read yet; null: it could not be read. */
  memory: AgentChatMemory | null | undefined
  /** The chat from which the platform is making the next one. */
  goingOnFrom: string | null
  /** Goes on from this chat; `at`: where the button stands, for the sentence of a refusal. */
  onGoOn(chatId: string, at?: 'question'): void
  onNotNow(): void
  /** What stands in the form of the summary; null: it is not being corrected. */
  draft: string | null
  onDraft(text: string | null): void
  /** Null: it was kept; otherwise the sentence to show at the summary, or '' where the chat says it. */
  onCorrect(text: string): Promise<{ key: string; values?: Record<string, string | number> } | '' | null>
}

interface GoOnProps {
  chatId: string
  part: ChatMemoryPart
  busy: boolean
  /** An answer is being written: the new chat could not say what it will say. */
  isAnswering: boolean
}

function GoOnButton({ chatId, part, busy, isAnswering, at, describedBy, isMain = true }: GoOnProps & { at?: 'question'; describedBy?: string; isMain?: boolean }) {
  const { t } = useTranslation()
  const Button = isMain ? PrimaryButton : SecondaryButton
  return (
    <Button className="min-h-8 self-start px-2.5 text-label-sm" disabled={busy || isAnswering} onClick={() => part.onGoOn(chatId, at)} aria-describedby={describedBy} data-chat-go-on="">
      {t(part.goingOnFrom === chatId ? 'specs.agent.chat.memory.starting' : 'specs.agent.chat.memory.goOn')}
    </Button>
  )
}

const RADIUS = 6
const ROUND = 2 * Math.PI * RADIUS

function Ring({ percent }: { percent: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0 -rotate-90" data-memory-ring={percent}>
      <circle cx="8" cy="8" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
      {percent > 0 && <circle cx="8" cy="8" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={`${(ROUND * percent) / 100} ${ROUND}`} />}
    </svg>
  )
}

const GAP = 6
const MARGIN = 8
/** `w-72`. */
const WIDTH = 288

/** Under the ring, or over it where there is no room, and never over the edge of the window. */
function putBeside(panel: HTMLElement, button: HTMLElement) {
  const at = button.getBoundingClientRect()
  // not drawn yet, it has no size: as wide as its style makes it
  const width = panel.offsetWidth || Math.min(WIDTH, window.innerWidth - 2 * MARGIN)
  const height = panel.offsetHeight
  panel.style.left = `${Math.max(MARGIN, Math.min(at.right - width, window.innerWidth - width - MARGIN))}px`
  const under = at.bottom + GAP
  const isOver = under + height > window.innerHeight - MARGIN && at.top - GAP - height >= MARGIN
  panel.style.top = `${isOver ? at.top - GAP - height : under}px`
}

export function MemoryRing({ chatId, part, messageCount, busy, isAnswering, locale }: GoOnProps & { messageCount: number; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const { memory } = part
  useLayoutEffect(() => {
    const [at, box] = [button.current, panel.current]
    if (!isOpen || !at || !box) return
    const place = () => putBeside(box, at)
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [isOpen, memory])
  // React 18 has no events of a popover. Before it opens it gets its place, so that it is not drawn somewhere else first
  const isThere = memory != null
  useEffect(() => {
    const [at, box] = [button.current, panel.current]
    if (!at || !box) return
    const onBefore = () => putBeside(box, at)
    const onToggle = () => {
      const opened = box.matches(':popover-open')
      setIsOpen(opened)
      // this comes a moment after the opening: a quick Tab is in the panel already and is not taken back
      if (opened && !box.contains(document.activeElement)) box.focus({ preventScroll: true })
    }
    box.addEventListener('beforetoggle', onBefore)
    box.addEventListener('toggle', onToggle)
    return () => {
      box.removeEventListener('beforetoggle', onBefore)
      box.removeEventListener('toggle', onToggle)
    }
  }, [isThere])
  if (memory === null) return null
  // its place is kept while it is read: the row of the chat's name does not move when it comes
  if (!memory) return <span className="inline-block h-7 w-14 shrink-0" aria-hidden="true" data-memory-reading="" />
  const words = memoryWords(memory, t, locale)
  const name = `${words} ${formatPercent(memory.usedPercent, { locale })}`
  const isFull = isNearlyFull(memory, messageCount)
  // one Escape closes these words and not the agent's panel around them as well; the focus goes back to the ring
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !isOpen) return
    event.preventDefault()
    event.stopPropagation()
    panel.current?.hidePopover()
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`inline-flex h-7 min-w-14 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-label-sm tabular-nums hover:bg-fill-hover ${PRESSED} ${isFull ? 'font-medium text-info' : 'text-foreground/70'}`}
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        // the browser opens and closes it: a second press on the button closes it, which a handler of our own would open again
        {...{ popovertarget: `${id}-panel` }}
        onKeyDown={onKeyDown}
        data-chat-memory={memory.usedPercent}
        data-memory-known={memory.knownPercent}
        data-memory-full={isFull || undefined}
      >
        <Ring percent={memory.usedPercent} />
        <span aria-hidden="true">{formatPercent(memory.usedPercent, { locale })}</span>
      </button>
      <div
        ref={panel}
        id={`${id}-panel`}
        popover="auto"
        role="dialog"
        tabIndex={-1}
        aria-labelledby={`${id}-words`}
        onKeyDown={onKeyDown}
        className="fixed inset-auto m-0 w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-raised p-3 text-label-sm text-foreground shadow-elev-2 outline-none"
        data-chat-memory-panel=""
      >
        <div className="flex flex-col gap-2">
          <p id={`${id}-words`} className="font-medium" data-memory-words="">{words}</p>
          {memoryDetails(memory, messageCount, t, locale).map((line) => <p key={line} className="text-foreground/75">{line}</p>)}
          <GoOnButton chatId={chatId} part={part} busy={busy} isAnswering={isAnswering} describedBy={`${id}-hint`} />
          <p id={`${id}-hint`} className="text-foreground/75">{t(isAnswering ? 'specs.agent.chat.memory.goOnWait' : 'specs.agent.chat.memory.goOnHint')}</p>
        </div>
      </div>
    </>
  )
}

/** Before the first message that the agent gets. */
export function MemoryLine() {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-2 py-1 text-label-sm text-info" data-chat-memory-line="">
      <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-info/50" />
      <span className="min-w-0 text-center">{t('specs.agent.chat.memory.line')}</span>
      <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-info/50" />
    </li>
  )
}

function Card({ title, children, ...data }: { title: string; children: ReactNode; 'data-chat-offer'?: ''; 'data-chat-full'?: '' }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 bg-info-tint px-3 py-2.5 text-label-sm" {...data}>
      <p id={id} className="font-medium">{title}</p>
      {children}
    </section>
  )
}

/** Offered once in each chat; **Not now** closes it for good. */
export function GoOnOffer({ messageCount, locale, ...props }: GoOnProps & { messageCount: number; locale: string }) {
  const { t } = useTranslation()
  const { memory } = props.part
  if (!memory?.offer || props.isAnswering) return null
  return (
    <Card title={t('specs.agent.chat.memory.offer')} data-chat-offer="">
      <p>{offerWords(memory, messageCount, t, locale)} {t('specs.agent.chat.memory.goOnHint')}</p>
      <div className="flex flex-wrap gap-2">
        <GoOnButton {...props} at="question" />
        <SecondaryButton className="min-h-8 px-2.5 text-label-sm" disabled={props.busy} onClick={props.part.onNotNow} data-chat-not-now="">
          {t('specs.agent.chat.memory.notNow')}
        </SecondaryButton>
      </div>
    </Card>
  )
}

/** In place of the question box. */
export function ChatFull({ locale, ...props }: GoOnProps & { locale: string }) {
  const { t } = useTranslation()
  return (
    <Card title={t('specs.agent.chat.memory.full', { max: formatNumber(AGENT_CHAT_LIMITS.messagesPerChat, { locale }) })} data-chat-full="">
      <p>{t(props.isAnswering ? 'specs.agent.chat.memory.goOnWait' : 'specs.agent.chat.memory.goOnHint')}</p>
      <GoOnButton {...props} at="question" />
    </Card>
  )
}

/** The way to another chat of the person. */
export function ChatLinkButton({ chat, untitled, onOpen }: { chat: AgentChatLink; untitled: string; onOpen(chatId: string): void }) {
  return (
    <button type="button" className={`min-w-0 rounded-sm text-start text-accent underline underline-offset-2 wrap-anywhere ${PRESSED}`} onClick={() => onOpen(chat.id)} data-chat-link={chat.id}>
      {chat.title || untitled}
    </button>
  )
}

/** At the end of a chat from which the person went on. */
export function WentOn({ chat, onOpen }: { chat: AgentChatLink; onOpen(chatId: string): void }) {
  const { t } = useTranslation()
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-label-sm text-foreground/75" data-chat-went-on="">
      {t('specs.agent.chat.memory.wentOn')} <ChatLinkButton chat={chat} untitled={t('specs.agent.chat.untitled')} onOpen={onOpen} />
    </p>
  )
}
