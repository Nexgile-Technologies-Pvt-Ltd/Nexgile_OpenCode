/**
 * TIM-4: what a chat shows of the line for a free workspace. An answer that waits has its place in the card below its question, with **Change** and **Take it out of
 * the line**; what the person asked for elsewhere and waits too has a card below the messages. Both cards go away by themselves when the work begins.
 *
 * With `specs.full_depth` off nothing waits. What waited when it was switched off still begins, and its card says so without its place.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_CHAT_LIMITS, type AgentChatMessage, type WaitingWork } from '@nexgile/platform-client'
import { LineCard, PlaceLive } from '../../../cloud/line/LineCard'
import { useWorkspaceLine, type LineClient } from '../../../cloud/line/line-store'
import { kindWords, titleWords, waitsOf, whyWords } from '../../../cloud/line/line-words'
import { stopWork } from '../../../cloud/line/stop-work'
import { WhoIsBusyDialog } from '../../../cloud/line/WhoIsBusy'
import { formatNumber } from '../../../format'
import { nameProps } from '../../../shell/display'
import { useSetFlag } from '../../../shell/flags'
import { isInLine } from './code-repositories'
import { streamingAnswer, type ChatState, type ChatStore } from './store'

export interface ChatLineSource {
  client: LineClient
  orgId: string
  projectId: string
}

export interface LineInChat {
  /** In the place of an answer that waits. */
  own: ReactNode
  /** Below the messages: what else of the person waits. Also what is read out, and the open dialog. */
  below: ReactNode
}

/** The question that an answer which has not begun belongs to, when it can still get other words: the answers to a card, and what was begun, cannot. */
export function questionInLine(messages: readonly AgentChatMessage[], answer: AgentChatMessage): AgentChatMessage | null {
  if (answer.text !== '' || (answer.stepCount ?? 0) > 0 || answer.summary) return null
  const at = messages.findIndex((m) => m.id === answer.id)
  const asked = messages.slice(0, at).findLast((m) => m.role === 'person' && !m.steeredInto)
  return asked?.status === 'done' && !asked.answers ? asked : null
}

/** What waits beside this chat. A chat shows its own request in its place. */
export const othersInLine = (mine: readonly WaitingWork[], chatId: string | null): WaitingWork[] =>
  mine.filter((w) => !(w.work && 'chatId' in w.work && w.work.chatId === chatId))

export function useLineInChat(source: ChatLineSource | null, store: Pick<ChatStore, 'cancel' | 'changeWaiting' | 'keepWords' | 'open'>, state: Pick<ChatState, 'messages' | 'chatId' | 'busy'>, onGone: () => void): LineInChat {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const isOn = useSetFlag('specs.full_depth', source?.orgId ?? null)
  const answer = streamingAnswer(state.messages)
  const waiting = answer && isInLine(answer) ? answer : null
  const { line, load } = useWorkspaceLine(source?.client ?? null, source?.orgId ?? '', source?.projectId ?? null, waiting ? 'now' : isOn ? 'seldom' : null)
  const [isAsking, setAsking] = useState(false)
  const [taken, setTaken] = useState(0)
  if (!source || (!isOn && !waiting)) return { own: null, below: null }

  const entry = waiting ? (line?.mine.find((w) => w.work && 'messageId' in w.work && w.work.messageId === waiting.id) ?? null) : null
  const waits = line && entry ? waitsOf(line, entry) : null
  const others = line ? othersInLine(line.mine, state.chatId) : []
  const [other] = others
  const who = () => setAsking(true)
  const gone = () => {
    setTaken((n) => n + 1)
    onGone()
  }
  /** The chat's own request ends as its answer does; the part of a long run pauses the run. */
  const takeOwn = async () => {
    if (entry?.work && entry.work.type !== 'chat') {
      await stopWork(source.client, source.orgId, entry.work).catch(() => undefined)
      if (state.chatId) await store.open(state.chatId)
    } else await store.cancel()
    gone()
    void load()
  }
  const asked = waiting ? questionInLine(state.messages, waiting) : null
  const own = waiting && (
    <LineCard
      of="request"
      waits={waits}
      locale={locale}
      {...(isOn ? { onWho: who } : {})}
      onOut={takeOwn}
      {...(entry?.work?.type === 'recovery' ? { outLabel: t('cloud.line.pauseRun') } : {})}
      busy={state.busy}
      {...(asked && isOn && entry?.work?.type !== 'recovery'
        ? { change: { text: asked.text, maxLength: AGENT_CHAT_LIMITS.messageChars, save: (text: string) => store.changeWaiting(asked.id, text), keep: store.keepWords } }
        : {})}
    />
  )
  return {
    own,
    below: (
      <>
        {line && other && (others.length === 1 ? <Other source={source} waits={waitsOf(line, other)} entry={other} onWho={who} onOut={gone} load={load} /> : (
          <LineCard
            of="other"
            waits={{ ...waitsOf(line, other), aboutSeconds: null }}
            title={t('cloud.line.title.others', { count: others.length + line.mineMore, n: formatNumber(others.length + line.mineMore, { locale }), place: formatNumber(other.place, { locale }) })}
            words={`${whyWords(waitsOf(line, other), t, locale)} ${t('cloud.line.starts.all')}`}
            locale={locale}
            onWho={who}
          />
        ))}
        <PlaceLive waits={waits} after={taken > 0 ? `${t('cloud.line.outDone')}${taken % 2 === 0 ? '\u00a0' : ''}` : ''} />
        {isAsking && <WhoIsBusyDialog place={source} onClose={() => setAsking(false)} onStopped={() => state.chatId && void store.open(state.chatId)} />}
      </>
    ),
  }
}

function Other({ source, waits, entry, onWho, onOut, load }: { source: ChatLineSource; waits: ReturnType<typeof waitsOf>; entry: WaitingWork; onWho(): void; onOut(): void; load(): Promise<void> }) {
  const { t, i18n } = useTranslation()
  const [hasFailed, setFailed] = useState(false)
  const work = entry.work
  const out = async () => {
    setFailed(false)
    try {
      await stopWork(source.client, source.orgId, work!)
      await load()
      onOut()
    } catch {
      // it began or ended meanwhile, or the platform is not reached: what is so now, and why the press did nothing
      await load()
      setFailed(true)
    }
  }
  return (
    <LineCard of="other" waits={waits} title={titleWords('other', waits, t, i18n.language)} locale={i18n.language} onWho={onWho} {...(work ? { onOut: out, ...(work.type === 'recovery' ? { outLabel: t('cloud.line.pauseRun') } : {}) } : {})}>
      <p className="min-w-0 wrap-anywhere text-foreground/80" data-line-what="">
        {kindWords(entry.kind, t)}
        {entry.title && <>{': '}<span {...nameProps(entry.title, 120)} /></>}
      </p>
      {hasFailed && <p role="alert" className="wrap-anywhere text-destructive">{t('cloud.line.outFailed')}</p>}
    </LineCard>
  )
}
