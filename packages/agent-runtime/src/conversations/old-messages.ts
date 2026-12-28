/**
 * How long messages stay (CHT-5): the area sets days for them, and as many or more for what a summary says of them. A conversation that goes on
 * loses its oldest messages, with the values of their runs and the files that came with them. What has happened stays in the record.
 */
import { newerThan, isEmptySummary, oldestIn } from '../agent-step/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, deleteValuesOfRuns, type ForgettingEngine, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { type ConversationRow, deleteSummary, getSummary, holdConversation, type AreaTx, listOldSummaries, listOldTurns, listOpenRunsOfCase, shortenSummary, type Store } from '../store/index.ts'
import type { TalkTexts } from './texts.ts'

export interface OldMessagesOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  texts: TalkTexts
  engine?: ForgettingEngine
}

/** The conversation, when nobody works on an answer in it: an answer that waits for a person can rest on everything that was said before. */
async function holdIdle(tx: AreaTx, id: string): Promise<ConversationRow | null> {
  const held = await holdConversation(tx, id)
  return held && held.state !== 'deleting' && (await listOpenRunsOfCase(tx, held.caseId)).length === 0 ? held : null
}

/** Deletes the messages of an area that were sent before this moment. Gives how many. */
export async function deleteOldMessages({ store, clock, keys }: OldMessagesOptions, areaId: string, before: Date): Promise<number> {
  let gone = 0
  const failed = new Set<string>()
  for (;;) {
    const found = (await store.inArea(areaId, (tx) => listOldTurns(tx, before), 'conversations.old_messages')).filter(({ conversationId }) => !failed.has(conversationId))
    if (found.length === 0) return gone
    for (const [id, turns] of Map.groupBy(found, ({ conversationId }) => conversationId)) {
      const isDone = await store.inArea(areaId, async (tx) => {
        const held = await holdIdle(tx, id)
        if (!held || !(await deleteValuesOfRuns(tx, keys, held.caseId, turns.flatMap(({ runIds }) => runIds)))) return false
        const { personId, package: name, agent } = held
        await addAreaEvent(tx, clock, {
          type: 'conversation.messages_deleted', v: 1, actor: { kind: 'system' },
          details: { conversation: id, person: personId, package: name, agent, messages: turns.length, first: turns[0]!.number, last: turns.at(-1)!.number, sentBefore: before.toISOString() },
        })
        return true
      }, 'conversations.delete_messages')
      if (isDone) gone += turns.length
      else failed.add(id)
    }
  }
}

/** Deletes what the summaries of an area say of messages that were sent before this moment. Gives how many summaries lost something. */
export async function deleteOldSummaries({ store, keys, texts, engine }: OldMessagesOptions, areaId: string, before: Date): Promise<number> {
  let changed = 0
  const failed = new Set<string>()
  for (;;) {
    const found = (await store.inArea(areaId, (tx) => listOldSummaries(tx, before), 'conversations.old_summaries')).filter(({ conversationId }) => !failed.has(conversationId))
    if (found.length === 0) return changed
    for (const { conversationId, number, isNewest } of found) {
      const row = await store.inArea(areaId, (tx) => getSummary(tx, conversationId, number), 'conversations.summary')
      if (!row) continue
      const isDone = await store.inArea(areaId, async (tx) => {
        const held = await holdIdle(tx, conversationId)
        if (!held) return false
        const key = isNewest ? await readCaseKey(keys, tx, { areaId, caseId: held.caseId }) : null
        const place = { areaId, runId: row.runId }
        const holds = key && (await texts.openSummary(place, key, row.body))
        const left = holds && newerThan(holds, before)
        // one that is not the newest was only there to show what has changed
        if (!left || isEmptySummary(left)) await deleteSummary(tx, row)
        else await shortenSummary(tx, row, { body: await texts.closeSummary(place, key!, left), oldestAt: new Date(oldestIn(left)!) })
        return true
      }, 'conversations.shorten_summary')
      if (!isDone) {
        failed.add(conversationId)
        continue
      }
      changed++
      // the engine keeps what the model has written, and the run is over
      await engine?.forget(row.runId)
    }
  }
}
