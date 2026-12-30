/**
 * What was said in a conversation (CHT-1), for whoever has to find or to give out what the Runtime holds of a person. It stands in no event: the
 * record of a run names the message by its digest.
 */
import type { AnswerSource, ChatSummary } from '../agent-step/index.ts'
import { shownOf } from '../conversations/shown.ts'
import { TalkTexts } from '../conversations/texts.ts'
import type { SheetContent } from '@nexgile/agent-spec/sheets'
import { getTurnOfRun, listSheetsOfRun, listSummariesOfRun, listTalkEvents, type Store } from '../store/index.ts'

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
  const found = await store.inArea(place.areaId, async (tx) => {
    const turn = await getTurnOfRun(tx, place.runId)
    return turn && { turn, events: turn.answered ? [] : await listTalkEvents(tx, turn.conversationId, { turn: turn.number, limit: null }) }
  }, 'record.spoken')
  if (!found) return null
  const texts = new TalkTexts(store.objects)
  const { conversationId, personId, number, said, saidAt, answered, answeredAt, stoppedAt, shown, isFirst, title } = found.turn
  const messages: SpokenMessage[] = [{ by: 'person', at: saidAt, text: (await texts.openSaid(place, caseKey, said))?.text ?? null, sources: [] }]
  if (answered && answeredAt) {
    const answer = await texts.openAnswer(place, caseKey, answered)
    messages.push({ by: 'agent', at: answeredAt, text: answer?.text ?? null, sources: answer?.sources ?? [] })
  } else if (shown || found.events.some(({ type }) => type === 'text')) {
    // an answer that did not come to its end, or not yet: the person has read this much of it
    const read = await shownOf(texts, place, caseKey, shown, found.events)
    messages.push({ by: 'agent', at: found.events.at(-1)?.at ?? stoppedAt ?? saidAt, text: caseKey ? read.text : null, sources: read.sources })
  }
  return { conversationId, personId, number, messages, title: isFirst ? await texts.openTitle(place, caseKey, title) : null }
}

/** A summary of older messages (CHT-5), as a model has written it for the answer of this run, or as the person has corrected that one. */
export interface KeptSummary {
  conversationId: string
  personId: string
  number: number
  upTo: number
  by: 'agent' | 'person'
  at: Date
  /** Null: its key is lost. */
  holds: ChatSummary | null
}

export async function summariesIn(store: Pick<Store, 'inArea' | 'objects'>, place: { areaId: string; runId: string }, caseKey: Uint8Array | null): Promise<KeptSummary[]> {
  const rows = await store.inArea(place.areaId, (tx) => listSummariesOfRun(tx, place.runId), 'record.summaries')
  const texts = new TalkTexts(store.objects)
  return Promise.all(rows.map(async ({ conversationId, personId, number, upTo, by, madeAt, body }) => ({ conversationId, personId, number, upTo, by, at: madeAt, holds: await texts.openSummary(place, caseKey, body) })))
}

/** What stands beside a conversation (TLK-1), as an agent has made it for the answer of this run, or as the person has changed it by hand after that. */
export interface KeptSheet {
  conversationId: string
  personId: string
  sheet: number
  version: number
  by: 'agent' | 'person'
  at: Date
  title: string | null
  /** Null: its key or its bytes are lost. */
  holds: SheetContent | null
}

export async function sheetsIn(store: Pick<Store, 'inArea' | 'objects'>, place: { areaId: string; runId: string }, caseKey: Uint8Array | null): Promise<KeptSheet[]> {
  const rows = await store.inArea(place.areaId, (tx) => listSheetsOfRun(tx, place.runId), 'record.sheets')
  const texts = new TalkTexts(store.objects)
  return Promise.all(rows.map(async ({ conversationId, personId, number, version, by, madeAt, head, body }) => ({
    conversationId, personId, sheet: number, version, by, at: madeAt, title: (await texts.openSheetHead(place, caseKey, head))?.title ?? null, holds: await texts.openSheet(place, caseKey, body),
  })))
}
