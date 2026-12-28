/**
 * What was said in a conversation (CHT-1), for whoever has to find or to give out what the Runtime holds of a person. It stands in no event: the
 * record of a run names the message by its digest.
 */
import type { AnswerSource } from '../agent-step/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { getTurnOfRun, type Store } from '../store/index.ts'

export interface SpokenMessage {
  by: 'person' | 'agent'
  at: Date
  /** Null: its key or its bytes are lost. */
  text: string | null
  sources: AnswerSource[]
}

/** One message of a person with its answer, if there is one. */
export interface SpokenTurn {
  conversationId: string
  personId: string
  number: number
  messages: SpokenMessage[]
  /** Of the whole conversation, with its first run. Null: with another one, or nobody can read it. */
  title: string | null
}

/** What was said in this run. Null: it is no run of a conversation. */
export async function spokenIn(store: Pick<Store, 'inArea' | 'objects'>, place: { areaId: string; runId: string }, caseKey: Uint8Array | null): Promise<SpokenTurn | null> {
  const row = await store.inArea(place.areaId, (tx) => getTurnOfRun(tx, place.runId), 'record.spoken')
  if (!row) return null
  const texts = new TalkTexts(store.objects)
  const { conversationId, personId, number, said, saidAt, answered, answeredAt, isFirst, title } = row
  const messages: SpokenMessage[] = [{ by: 'person', at: saidAt, text: (await texts.openSaid(place, caseKey, said))?.text ?? null, sources: [] }]
  if (answered && answeredAt) {
    const answer = await texts.openAnswer(place, caseKey, answered)
    messages.push({ by: 'agent', at: answeredAt, text: answer?.text ?? null, sources: answer?.sources ?? [] })
  }
  return { conversationId, personId, number, messages, title: isFirst ? await texts.openTitle(place, caseKey, title) : null }
}
