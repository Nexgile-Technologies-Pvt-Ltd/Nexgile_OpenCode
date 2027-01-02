/**
 * Looks after the tasks for which runs wait (OPN-3). A run that waits for another agent holds nothing in any program: this one asks from time to
 * time how the task stands, wakes the runs when it goes on, and gives up what took too long or what nobody wants any more.
 *
 * Several programs may do it at once: each due task belongs to one of them for a moment. Whatever fails is done again by a later round.
 */
import { pause } from '../../clock/index.ts'
import { type Clock, type DurableEngine, type StopQuestion, workerSignal } from '../../contracts/index.ts'
import { addTrouble, type AreaTx, attemptGoesOn, deleteTrouble, type DueTalk, endTalkWait, giveUpTalk, lookAtTalkNow, type Store, takeDueTalks, takeTalkWaits, type Talk, talkBecame, talkIsTold, talkLooked, waitOf } from '../../store/index.ts'
import type { A2aConnector } from './connector.ts'
import { isOver, isStillAtWork } from './protocol.ts'
import { digestOfToken } from './work.ts'

export const FOLLOW_TIMES = {
  /** Between two rounds. */
  roundMs: 2_000,
  /** So long a task belongs to the program that looks at it. */
  leaseMs: 60_000,
  /** Between two looks at the same task: first short, then the last one again and again. */
  pausesMs: [5_000, 10_000, 20_000, 30_000, 60_000, 120_000, 300_000] as readonly number[],
  /** While a person holds the connection back. */
  heldMs: 60_000,
  /** So often in a row nobody answered before the operators hear of it: about an hour. */
  silences: 16,
}
export type FollowTimes = typeof FOLLOW_TIMES
const LIMIT = 50
const AT_ONCE = 8
const NOT_ASKED = { isSilent: false, isHeard: false }

export interface FollowerDeps {
  store: Store
  clock: Clock
  engine: Pick<DurableEngine, 'signal'>
  agents: Pick<A2aConnector, 'stateOf' | 'giveUp'>
  /** `Stops.covering`: while a person holds a connection back, nothing leaves over it, also not the question how a task stands. */
  stopped(question: StopQuestion): Promise<unknown>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export class TaskFollower {
  private readonly times: FollowTimes
  private readonly closing = new AbortController()
  private rounds: Promise<void> = Promise.resolve()
  private wake: (() => void) | null = null
  /** True while it looks. */
  isLooking = false
  /** How many rounds had something to do and are over: who has read the tasks in the middle of one sees that they have changed since. */
  roundsDone = 0

  constructor(
    private readonly deps: FollowerDeps,
    times: Partial<FollowTimes> = {},
  ) {
    this.times = { ...FOLLOW_TIMES, ...times }
  }

  start(): void {
    this.rounds = this.goRound()
  }

  async stop(): Promise<void> {
    this.closing.abort(new Error('The program ends.'))
    this.wake?.()
    await this.rounds
  }

  /** The other agent says that a task has gone on. What it says is not read: this only makes us look at once. False: it has not the word for it. */
  async called(areaId: string, talkId: string, token: string): Promise<boolean> {
    const { store, clock } = this.deps
    const isOurs = await store.inArea(areaId, (tx) => lookAtTalkNow(tx, talkId, digestOfToken(token), clock.now()), 'other_agents.called')
    if (isOurs) this.wake?.()
    return isOurs
  }

  private async goRound(): Promise<void> {
    const { signal } = this.closing
    while (!signal.aborted) {
      let isMore = false
      try {
        isMore = (await this.round()) === LIMIT
      } catch (error) {
        this.deps.log.warn('other_agents.round_failed', { error: errorName(error) })
      }
      if (signal.aborted || isMore) continue
      const waking = new AbortController()
      this.wake = () => waking.abort()
      await pause(this.deps.clock, this.times.roundMs, AbortSignal.any([signal, waking.signal])).catch(() => {})
      this.wake = null
    }
  }

  /** Does what is due now. How many tasks it has looked at. */
  async round(): Promise<number> {
    this.isLooking = true
    return this.look().finally(() => (this.isLooking = false))
  }

  private async look(): Promise<number> {
    const { store, clock, log } = this.deps
    const now = clock.now()
    const due = await store.asAdministrator((tx) => takeDueTalks(tx, { now, until: new Date(now.getTime() + this.times.leaseMs), limit: LIMIT }), 'other_agents.due')
    const many = due.length
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let one = due.shift(); one !== undefined && !this.closing.signal.aborted; one = due.shift()) {
          const { areaId, talk } = one
          // the task is due again when this program has no hold on it any more
          await this.lookAfter(one).catch((error: unknown) => log.warn('other_agents.look_failed', { area: areaId, task: talk.id, error: errorName(error) }))
        }
      }),
    )
    if (many > 0) this.roundsDone++
    return many
  }

  private async lookAfter(due: DueTalk): Promise<void> {
    const { store, clock, agents } = this.deps
    const { areaId, talk, isWrite } = due
    if (talk.state === 'over') return this.tell(areaId, talk, isWrite)
    const isLate = clock.now() >= talk.endsAt
    if (talk.isGivenUp || isLate) {
      await agents.giveUp(areaId, talk, this.closing.signal)
      // What an action has done there is found out as long as somebody can: nobody knows whether the other agent has stopped in time. While it
      // asks, it has done nothing
      if (!isWrite || isLate || talk.state === 'asks') {
        if (await store.inArea(areaId, (tx) => giveUpTalk(tx, talk, clock.now()), 'other_agents.give_up')) await this.tell(areaId, { ...talk, state: 'over' }, isWrite)
        return
      }
    }
    if (talk.state === 'sending' || talk.taskId === null) return this.later(due, this.pauseFor(Number.MAX_SAFE_INTEGER), NOT_ASKED)
    // its question is in the hands of a person or of an agent of ours. When its run ends, that is seen at once
    if (talk.state === 'asks') return this.tell(areaId, talk, isWrite)
    if (await this.deps.stopped({ areaId, connection: talk.connection, runId: talk.runId })) return this.later(due, this.times.heldMs, NOT_ASKED)
    const seen = await agents.stateOf(areaId, talk, this.closing.signal)
    if (this.closing.signal.aborted) return
    if (seen === null || (seen !== 'gone' && isStillAtWork(seen, talk))) return this.later(due, this.pauseFor(due.looks), { isSilent: seen === null, isHeard: seen !== null })
    const state = seen === 'gone' || isOver(seen.state) ? 'over' : 'asks'
    const { taskId, contextId } = seen === 'gone' ? talk : { taskId: seen.id, contextId: seen.contextId }
    const isNews = await store.inArea(areaId, async (tx) => {
      await this.answersAgain(tx, due)
      return talkBecame(tx, talk, { state, taskId, contextId }, clock.now())
    }, 'other_agents.became')
    if (isNews) await this.tell(areaId, { ...talk, state }, isWrite)
  }

  /** What the operators were told when it was silent for long is over. */
  private async answersAgain(tx: AreaTx, { talk, silences }: DueTalk): Promise<void> {
    if (silences >= this.times.silences) await deleteTrouble(tx, { code: 'agent.silent', about: { connection: talk.connection, agent: talk.agent } })
  }

  private pauseFor(looks: number): number {
    const { pausesMs } = this.times
    return pausesMs[Math.min(looks, pausesMs.length - 1)]!
  }

  /** `isHeard`: the other agent has answered now. */
  private async later(due: DueTalk, ms: number, { isSilent, isHeard }: { isSilent: boolean; isHeard: boolean }): Promise<void> {
    const { areaId, talk, silences } = due
    const { store, clock } = this.deps
    const now = clock.now()
    await store.inArea(areaId, async (tx) => {
      await talkLooked(tx, talk, { lookAt: new Date(Math.min(now.getTime() + ms, Math.max(talk.endsAt.getTime(), now.getTime() + 1_000))), isSilent })
      if (isHeard) await this.answersAgain(tx, due)
      if (!isSilent || silences + 1 !== this.times.silences) return
      const { agent, connection } = talk
      await addTrouble(tx, { code: 'agent.silent', about: { connection, agent }, message: `"${agent}", an agent of another platform behind the connection "${connection}", has a task of ours and does not answer when we ask how it stands. The run waits until ${talk.endsAt.toISOString().slice(0, 10)}, and then it gives the task up.`, at: now })
    }, 'other_agents.later')
  }

  /**
   * Wakes whoever waited for this turn. First the action in the ledger, so that whoever asks finds one that can be looked at; then the runs. The
   * task stays due until all of them have heard it.
   */
  private async tell(areaId: string, talk: Talk, isWrite: boolean): Promise<void> {
    const { store, clock, engine } = this.deps
    if (isWrite) await store.inArea(areaId, (tx) => attemptGoesOn(tx, talk.work, waitOf(talk), clock.now()), 'other_agents.goes_on')
    for (const { id, runId } of await store.inArea(areaId, (tx) => takeTalkWaits(tx, talk, clock.now()), 'other_agents.waits')) {
      const name = workerSignal(id)
      await engine.signal({ runId, name, signalId: name, value: null }).catch((error: unknown) => {
        // a run that no engine knows, such as one of a test, has nobody to tell
        if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
      })
      await store.inArea(areaId, (tx) => endTalkWait(tx, id), 'other_agents.told')
    }
    await store.inArea(areaId, (tx) => talkIsTold(tx, talk, clock.now()), 'other_agents.is_told')
  }
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error)
