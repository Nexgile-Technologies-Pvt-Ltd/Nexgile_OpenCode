/** The tasks of other agents in the database of the Runtime, for all copies of the program together. */
import { randomUUID } from 'node:crypto'
import type { Clock } from '../../contracts/index.ts'
import { answerTalk, beginTalk, countText, forgetTalk, getTalkOfWork, type Store, talkBecame, waitForTalk } from '../../store/index.ts'
import { type NewTalk, type Talk, type TalkBook, talkOf } from './book.ts'

export interface StoredTalksDeps {
  store: Store
  clock: Pick<Clock, 'now'>
}

export class StoredTalks implements TalkBook {
  constructor(private readonly deps: StoredTalksDeps) {}

  ofWork(areaId: string, work: string): Promise<Talk | null> {
    return this.deps.store.inArea(areaId, (tx) => getTalkOfWork(tx, work), 'other_agents.of_work')
  }

  begin(areaId: string, talk: NewTalk): Promise<{ talk: Talk; isNew: boolean }> {
    return this.deps.store.inArea(areaId, (tx) => beginTalk(tx, talk, this.deps.clock.now()), 'other_agents.begin')
  }

  async answer(areaId: string, wait: string, by: { runId: string; work: string; messageId: string }): Promise<Talk | null> {
    const about = talkOf(wait)
    return about && this.deps.store.inArea(areaId, (tx) => answerTalk(tx, about, by, this.deps.clock.now()), 'other_agents.answer')
  }

  async became(areaId: string, talk: Pick<Talk, 'id' | 'turn'>, now: Parameters<TalkBook['became']>[2]): Promise<void> {
    await this.deps.store.inArea(areaId, (tx) => talkBecame(tx, talk, now, this.deps.clock.now()), 'other_agents.became')
  }

  forget(areaId: string, id: string): Promise<void> {
    return this.deps.store.inArea(areaId, (tx) => forgetTalk(tx, id), 'other_agents.forget')
  }

  mayTell(areaId: string, connection: string, aMinute: number): Promise<number | null> {
    return this.deps.store.inArea(areaId, (tx) => countText(tx, connection, aMinute, this.deps.clock.now()), 'other_agents.may_tell')
  }

  /** `waitsFor` of an outcome. From now on, the run gets `workerSignal(<what this gives>)` when the task goes on. Null: it has gone on already. */
  async wait(areaId: string, waitsFor: string, by: { runId: string; requestKey: string }): Promise<string | null> {
    const about = talkOf(waitsFor)
    return about && this.deps.store.inArea(areaId, (tx) => waitForTalk(tx, about, by, randomUUID()), 'other_agents.wait')
  }
}
