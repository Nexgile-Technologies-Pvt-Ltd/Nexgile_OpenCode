/**
 * How long messages stay (CHT-5): the area sets days for them, and as many or more for what a summary says of them. A conversation that goes on
 * loses its oldest messages, with the values of their runs and the files that came with them. What has happened stays in the record.
 */
import { newerThan, isEmptySummary, oldestIn } from '../agent-step/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, deleteValuesOfRuns, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { type ConversationRow, deleteSummary, getSummary, holdConversation, type AreaTx, letEngineForget, listAnswersWithFilesOf, listOldSummaries, listConversationsWithOldTurns, listOldTurns, listOpenRunsOfCase, shortenSummary, type Store } from '../store/index.ts'
import type { TalkTexts } from './texts.ts'

export interface OldMessagesOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  texts: TalkTexts
}

/** The conversation, when nobody works on an answer in it: an answer that waits for a person can rest on everything that was said before. */
async function holdIdle(tx: AreaTx, id: string): Promise<ConversationRow | null> {
  const held = await holdConversation(tx, id)
  return held && held.state !== 'deleting' && (await listOpenRunsOfCase(tx, held.caseId)).length === 0 ? held : null
}

/** Deletes the messages of an area that were sent before this moment. Gives how many. What the engine keeps of them goes with the next `cleanUp`. */
export async function deleteOldMessages({ store, clock, keys }: OldMessagesOptions, areaId: string, before: Date): Promise<number> {
  let gone = 0
  for (let after = ''; ; ) {
    const found = await store.inArea(areaId, (tx) => listConversationsWithOldTurns(tx, before, { after }), 'conversations.old_messages')
    if (found.length === 0) return gone
    for (const id of found) {
      after = id
      gone += await store.inArea(areaId, async (tx) => {
        const held = await holdIdle(tx, id)
        const turns = held ? await listOldTurns(tx, id, before) : []
        if (!held || turns.length === 0) return 0
        const runIds = turns.flatMap((turn) => turn.runIds)
        const readToo = await listAnswersWithFilesOf(tx, id, runIds)
        if (!(await deleteValuesOfRuns(tx, keys, held.caseId, runIds, clock.now()))) return 0
        // the engine keeps the text of a file with each answer that has read it
        await letEngineForget(tx, readToo)
        const { personId, package: name, agent } = held
        await addAreaEvent(tx, clock, {
          type: 'conversation.messages_deleted', v: 1, actor: { kind: 'system' },
          details: { conversation: id, person: personId, package: name, agent, messages: turns.length, first: turns[0]!.number, last: turns.at(-1)!.number, sentBefore: before.toISOString() },
        })
        return turns.length
      }, 'conversations.delete_messages')
    }
  }
}

/** Deletes what the summaries of an area say of messages that were sent before this moment. Gives how many summaries lost something. */
export async function deleteOldSummaries({ store, keys, texts }: OldMessagesOptions, areaId: string, before: Date): Promise<number> {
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
        // it keeps what the model has written
        await letEngineForget(tx, [row.runId])
        return true
      }, 'conversations.shorten_summary')
      if (isDone) changed++
      else failed.add(conversationId)
    }
  }
}
