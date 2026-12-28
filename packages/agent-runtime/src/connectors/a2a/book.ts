/** Where the tasks are kept that other agents have taken from us (`../../store/a2a-talks.ts`): in the database, and in memory for whoever has none. */
import type { NewTalk, Talk, TalkState } from '../../store/index.ts'

export interface TalkBook {
  /** The talk that this work has begun, or null. */
  ofWork(areaId: string, work: string): Promise<Talk | null>
  /** Before the first text leaves. When another copy of this program was faster, its talk comes back. */
  begin(areaId: string, talk: NewTalk): Promise<{ talk: Talk; isNew: boolean }>
  /** Before an answer to a question leaves, for the talk of this run that waits for it. From then on it belongs to `work`. Null: no question of this number is open. */
  answer(areaId: string, wait: string, by: { runId: string; work: string; messageId: string }): Promise<Talk | null>
  /** What came of the last text. A talk that has gone on meanwhile is not changed. `lookInMs`: for `at_work`, when to look next. `question`: for `asks`, its mark. */
  became(areaId: string, talk: Pick<Talk, 'id' | 'turn'>, now: { state: Exclude<TalkState, 'sending'>; taskId: string | null; contextId: string | null; lookInMs?: number; question?: string | null }): Promise<void>
  /** The first text has not arrived, or its answer is lost and nothing can come of it any more: the work can begin anew. */
  forget(areaId: string, id: string): Promise<void>
  /** Counts one more text to this connection. Null: it may go. Else for how long there is no place for it. */
  mayTell(areaId: string, connection: string, aMinute: number): Promise<number | null>
}
