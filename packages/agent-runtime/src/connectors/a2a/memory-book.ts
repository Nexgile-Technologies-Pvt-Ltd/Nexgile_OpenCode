/** A book for one process and as long as it runs: for a command at a terminal, and for tests of the connector. The Runtime has `StoredTalks`. */
import { type NewTalk, type Talk, talkOf } from '../../store/index.ts'
import type { TalkBook } from './book.ts'

export class MemoryBook implements TalkBook {
  readonly talks: Array<Talk & Pick<NewTalk, 'callBackDigest' | 'isWrite'>> = []
  readonly told: number[] = []

  async ofWork(_area: string, work: string): Promise<Talk | null> {
    return structuredClone(this.talks.find((one) => one.work === work) ?? null)
  }
  async begin(_area: string, talk: NewTalk): Promise<{ talk: Talk; isNew: boolean }> {
    const there = this.talks.find((one) => one.work === talk.work)
    if (there) return { talk: structuredClone(there), isNew: false }
    const row = { ...talk, state: 'sending' as const, turn: 1, taskId: null, contextId: null, question: null, isGivenUp: false }
    this.talks.push(row)
    return { talk: structuredClone(row), isNew: true }
  }
  async answer(_area: string, wait: string, { runId, work, messageId }: { runId: string; work: string; messageId: string }): Promise<Talk | null> {
    const about = talkOf(wait)
    const row = this.talks.find((one) => one.id === about?.id && one.turn === about.turn && one.state === 'asks' && one.runId === runId)
    if (!row) return null
    Object.assign(row, { state: 'sending', turn: row.turn + 1, work, messageId })
    return structuredClone(row)
  }
  async became(_area: string, { id, turn }: Pick<Talk, 'id' | 'turn'>, { state, taskId, contextId, question }: Parameters<TalkBook['became']>[2]): Promise<void> {
    const row = this.talks.find((one) => one.id === id && one.turn === turn)
    if (row) Object.assign(row, { state, taskId, contextId, ...(question && { question }) })
  }
  async forget(_area: string, id: string): Promise<void> {
    const at = this.talks.findIndex((one) => one.id === id)
    if (at >= 0) this.talks.splice(at, 1)
  }
  async mayTell(_area: string, _connection: string, aMinute: number): Promise<number | null> {
    const now = Date.now()
    const recent = this.told.filter((at) => at > now - 60_000)
    if (recent.length >= aMinute) return recent.at(-aMinute)! + 60_000 - now
    this.told.push(now)
    return null
  }
}
