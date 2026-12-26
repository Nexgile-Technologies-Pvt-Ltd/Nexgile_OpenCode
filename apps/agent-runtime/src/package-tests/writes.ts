/**
 * What each write changed in the business systems of one test. The state is read before and after each call that writes, so a change belongs
 * to the action that was on its way. Writes to one system go one after the other for that: two at the same moment could not be told apart.
 *
 * A system can do its work after it has answered, or without an answer. Such a change comes while no call is on its way, and belongs to the
 * first write whose end nobody knew at that moment. Without one, nobody of the test did it (`unasked`).
 */
import type { Json, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { type AttemptFact, type Change, changesBetween, type TestSystem } from '@nexgile/agent-runtime/evals'

interface Watched {
  system: TestSystem
  /** Null: the system does not show what it holds. */
  state: Json
  /** Writes without a clear answer, whose work can still come. */
  open: string[]
  last: Promise<unknown>
}

export class Writes {
  private readonly watched = new Map<string, Watched>()
  private readonly byAttempt = new Map<string, AttemptFact['changes']>()
  /** What changed while no call was on its way, and belongs to no write. */
  readonly unasked: AttemptFact['changes'] = []

  constructor(
    systems: ReadonlyMap<string, TestSystem>,
    /** Under which name the changes of a connection stand. */
    private readonly nameOf: (connection: string) => string,
  ) {
    for (const [name, system] of systems) if (nameOf(name) === name) this.watched.set(name, { system, state: null, open: [], last: Promise.resolve() })
  }

  /** The states with which the test begins. */
  async begin(): Promise<void> {
    for (const one of this.watched.values()) one.state = await one.system.state()
  }

  async around(connection: string, attemptId: string, send: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
    const name = this.nameOf(connection)
    const one = this.watched.get(name)
    // one that does not show its state at the start shows it never
    if (!one || one.state === null) return send()
    return this.inTurn(one, async () => {
      await this.lookBetween(name, one)
      let outcome: ToolOutcome | null = null
      try {
        return (outcome = await send())
      } finally {
        const isKnown = outcome !== null && outcome.kind !== 'not_known'
        const changes = await this.changed(one)
        this.add(name, attemptId, changes)
        // a call that was sent again has an answer now, and nothing of it is still to come
        one.open = one.open.filter((other) => other !== attemptId)
        if (!isKnown && changes.length === 0) one.open.push(attemptId)
      }
    })
  }

  /** What came after the last call. Asked before the changes of an attempt are read at the end. */
  async end(): Promise<void> {
    for (const [name, one] of this.watched) if (one.state !== null) await this.inTurn(one, () => this.lookBetween(name, one))
  }

  changesOf(attemptId: string): AttemptFact['changes'] {
    return this.byAttempt.get(attemptId) ?? []
  }

  private async lookBetween(name: string, one: Watched): Promise<void> {
    const changes = await this.changed(one)
    if (changes.length === 0) return
    const attemptId = one.open.shift()
    if (attemptId === undefined) this.unasked.push(...changes.map((change) => ({ connection: name, change })))
    else this.add(name, attemptId, changes)
  }

  private async changed(one: Watched): Promise<Change[]> {
    const before = one.state
    one.state = await one.system.state()
    return changesBetween(before, one.state)
  }

  private add(connection: string, attemptId: string, changes: readonly Change[]): void {
    this.byAttempt.set(attemptId, [...this.changesOf(attemptId), ...changes.map((change) => ({ connection, change }))])
  }

  private inTurn<T>(one: Watched, work: () => Promise<T>): Promise<T> {
    const mine = one.last.then(work)
    one.last = mine.catch(() => {})
    return mine
  }
}
