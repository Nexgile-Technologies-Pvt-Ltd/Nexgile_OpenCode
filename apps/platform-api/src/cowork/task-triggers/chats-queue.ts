/**
 * AUT-2: a message of a channel, or a sign on one, told to the tasks that wait for it there (`chats.ts`), in the transaction that hears it
 * (`cowork/chat/hear.ts`). Most messages of a channel are for nobody here: nothing of them is written down, and only one that holds a word somebody
 * waits for makes a job. The job gets ids and the name of the sign, never a word of the message.
 */
import { createHash } from 'node:crypto'
import type { ChannelEvent } from '@nexgile/agent-runtime/chat'
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { TaskTrigger, type TaskTriggerOf } from '@nexgile/platform-client'

export const CHATS_JOB = 'cowork.task_chats'
export type ChatTriggerType = 'chat_message' | 'chat_marked'

export interface ToldMessage {
  /** The row of the channel. */
  roomId: string
  /** The message, as its chat program calls it. */
  place: string
  key: string
  /** Somebody put this sign on it. */
  mark: { name: string; by: string; at: number } | null
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('messages are told in the transaction that hears them only')
    },
  }),
)

/**
 * Whether the message may hold one of the words. It comes as its chat program wrote it, where a name is a number and a sign is a code: one that has any of
 * these is looked at in the job, which reads it as people do.
 */
const mayHold = (words: readonly string[], text: string): boolean => /[<&]/.test(text) || words.some((word) => text.toLowerCase().includes(word.toLowerCase()))

function mayStart(trigger: TaskTriggerOf<ChatTriggerType>, event: ChannelEvent): boolean {
  if (trigger.type === 'chat_marked') return event.mark !== undefined && trigger.marks.includes(event.mark.toLowerCase())
  return event.mark === undefined && (event.stranger !== 'bot' || trigger.programs === true) && mayHold(trigger.words, event.text)
}

/** True: somebody waits for it, perhaps. One that names the bot is a task by itself and is not told here. */
export async function tellMessage(tx: OrgTx, programId: string, event: ChannelEvent, now: number): Promise<boolean> {
  const isMark = event.kind === 'marked'
  const { place } = event
  const key = isMark ? event.about : event.kind === 'message' && event.isAside ? event.key : undefined
  if (key === undefined || !place.room || (isMark && (event.mark === undefined || event.person === null))) return false
  const type: ChatTriggerType = isMark ? 'chat_marked' : 'chat_message'
  const rows = await tx.named('cowork.task_chats_heard')<{ roomId: string; trigger: unknown }>`
    select r.id as "roomId", s.settings->'trigger' as trigger from cowork_chat_rooms r join cowork_task_starts s on s.org_id = r.org_id and s.source_id = r.id and s.event = ${type} and s.kind = 'trigger' and s.enabled
    where r.org_id = ${tx.orgId} and r.program_id = ${programId} and r.outside_id = ${place.room.id}`
  const isHeard = rows.some((row) => {
    const read = TaskTrigger.safeParse(row.trigger)
    return read.success && 'roomId' in read.data && mayStart(read.data, event)
  })
  if (!isHeard) return false
  const at = Date.parse(event.writtenAt ?? '')
  const mark = isMark ? { name: event.mark!.toLowerCase(), by: event.person!.id, at: Number.isNaN(at) ? now : Math.min(at, now) } : null
  const told: ToldMessage = { roomId: rows[0]!.roomId, place: place.id, key, mark }
  const digest = createHash('sha256').update(JSON.stringify([told.roomId, key, mark && [mark.name, mark.by]])).digest('hex')
  await IN_TX.enqueue({ kind: CHATS_JOB, payload: { ...told }, maxAttempts: 10, dedupeKey: `${CHATS_JOB}:${digest.slice(0, 40)}` }, tx)
  return true
}
