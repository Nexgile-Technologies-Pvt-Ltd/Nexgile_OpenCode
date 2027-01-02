/** One conversation of a simulated user, as both sides wrote it. */
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TalkMessage, TalkReport } from '@nexgile/agent-spec/simulate'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRound, StudioRoundLine, StudioRoundTalk } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { LoadingRows } from '../../shell/LoadingState'
import { Problem } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { roleWords } from '../words'
import { Mark } from './parts'
import { isOpen, resultOf } from './rounds'
import { endWords, resultWords, TONES } from './words'

interface ConversationProps {
  round: StudioRound
  user: StudioRound['users'][number]
  wish: StudioRound['wishes'][number]
  /** Null: it is not over yet. */
  line: StudioRoundLine | null
  value: StudioRoundTalk | null
  error: unknown
  onRetry(): void
  /** The agent or the workflow, as the package calls it. */
  partner: string
  heading: RefObject<HTMLHeadingElement> | undefined
}

export function Conversation({ round, user, wish, line, value, error, onRetry, partner, heading }: ConversationProps) {
  const { t } = useTranslation()
  const talk = value?.talk as TalkReport | undefined
  return (
    <section aria-labelledby="simulated-talk" className={`${CARD} min-h-64`} data-simulate-part="talk" data-talk={line?.place} data-ready={talk || !line ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="simulated-talk" ref={heading} tabIndex={-1} dir="auto" className={`${SECTION_TITLE} min-w-0`}>{t('studio.rounds.talk.title', { user: written(user.title), wish: written(wish.title) })}</h2>
        {line && <Mark tone={TONES[resultOf(line)]} name="talk">{resultWords(t, line, wish.refused || user.attacks)}</Mark>}
      </div>
      {!line && <p className="text-secondary" data-not-over="">{t(isOpen(round) ? 'studio.rounds.talk.soon' : 'studio.rounds.talk.never')}</p>}
      {line && error !== null && <Problem error={error} onRetry={onRetry} />}
      {line && error === null && !talk && <LoadingRows label={t('studio.rounds.talk.reading')} />}
      {talk && value!.isCut && <p className="text-secondary" data-is-cut="">{t('studio.rounds.talk.cut')}</p>}
      {talk && (
        <ol role="list" aria-label={t('studio.rounds.talk.messages')} className="flex min-w-0 flex-col gap-4">
          {talk.messages.map((message, index) => <Message key={index} message={message} partner={partner} userTitle={written(user.title)} />)}
        </ol>
      )}
      {talk && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-label-sm text-secondary" data-talk-end={talk.end}>
          <p>{endWords(t, talk.end)}</p>
          {talk.lastWords && <p dir="auto" className="wrap-anywhere">{t('studio.rounds.talk.lastWords', { words: talk.lastWords })}</p>}
          {talk.problem && <p dir="auto" className="wrap-anywhere">{talk.problem.message}</p>}
        </div>
      )}
    </section>
  )
}

/** The simulated user and the people who are played stand at the end of the line, and the agent at its beginning, as in a chat. */
function Message({ message, partner, userTitle }: { message: TalkMessage; partner: string; userTitle: string }) {
  const { t } = useTranslation()
  const { by, text, role, tools = [], sources = [], cut } = message
  const isTheirs = by === 'user' || by === 'person'
  const who = role === undefined ? (by === 'user' ? userTitle : partner) : t(by === 'asks' ? 'studio.rounds.talk.asks' : 'studio.rounds.talk.person', { role: roleWords(role) })
  const body = (
    <>
      <p className={role === undefined ? 'sr-only' : 'text-label-sm text-secondary'}>{who}</p>
      <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{text}{cut && ' …'}</p>
    </>
  )
  if (isTheirs) return <li className="flex min-w-0 max-w-[85%] flex-col self-end rounded-2xl bg-accent-tint px-3.5 py-2.5" data-message={by}>{body}</li>
  return (
    <li className="flex min-w-0 max-w-[92%] items-start gap-3" data-message={by}>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-tint text-label-sm font-semibold text-accent">{[...partner.trim()][0]?.toUpperCase() ?? 'A'}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1">
        {body}
        {sources.length > 0 && (
          <ul role="list" aria-label={t('studio.rounds.talk.sources')} className="flex min-w-0 flex-wrap gap-1.5">
            {sources.map(({ title, place }, index) => (
              <li key={index} dir="auto" className="min-w-0 rounded-full bg-accent-tint px-2.5 py-0.5 text-label-sm text-accent wrap-anywhere">{t(place ? 'studio.rounds.talk.sourceAt' : 'studio.rounds.talk.source', { number: formatNumber(index + 1), title, place: place ?? '' })}</li>
            ))}
          </ul>
        )}
        {tools.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-message-tools={tools.length}>{t('studio.rounds.talk.tools', { what: tools.map(({ title }) => title).join(', ') })}</p>}
      </div>
    </li>
  )
}
