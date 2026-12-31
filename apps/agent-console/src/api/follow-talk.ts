/** What happens in a conversation, while it happens (#1984), for a page that shows it. */
import { ApiError, type Answer, type Client, type OpenStream, Unreachable } from './client.ts'
import { follow, type FollowTimes } from './follow-stream.ts'

export type TalkEvent = Answer<'conversations.events'>['events'][number]

export type { FollowTimes }

export interface TalkToFollow {
  area: string
  conversation: string
  /** `events` of the messages that the page shows already. */
  after: number
}

export interface TalkFollower {
  /** In their order, and each thing with a number once. */
  onEvents(events: TalkEvent[]): void
  /** Nothing comes any more: the conversation is gone, or the person is not signed in. */
  onEnd(why: ApiError): void
}

/** Gives what ends it. */
export function followTalk({ client, openStream }: { client: Client; openStream: OpenStream }, { area, conversation, after }: TalkToFollow, { onEvents, onEnd }: TalkFollower, times: Partial<FollowTimes> = {}): () => void {
  const params = { area, conversation }
  return follow<TalkEvent>({
    open: (last, signal) => openStream('conversations.events', { params }, { signal, lastEvent: last }),
    ask: (last, signal) => client('conversations.events', { params, query: { as: 'list', after: last } }, { signal }),
    // 429: too many pages of this person have a stream
    means: (error) => (error instanceof ApiError ? (error.status === 429 ? 'ask' : 'end') : error instanceof Unreachable ? 'away' : 'cut'),
  }, after, { onEvents, onEnd: (why) => onEnd(why as ApiError) }, times)
}

/** An answer as the page shows it while it is written. */
export interface LiveAnswer {
  text: string
  sources: Array<Extract<TalkEvent, { type: 'source' }>['source']>
}

/** The answer behind this event. */
export function answerAfter(answer: LiveAnswer, event: TalkEvent): LiveAnswer {
  if (event.type === 'text') return { ...answer, text: answer.text.slice(0, event.from) + event.text }
  if (event.type === 'source') return { ...answer, sources: [...answer.sources.filter(({ number }) => number !== event.source.number), event.source] }
  return answer
}
