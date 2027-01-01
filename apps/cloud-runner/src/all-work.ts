/**
 * CLI-8, the runner's half: the platform knows what the chats and threads of the workspace are now, for the list of all work
 * (docs/cloud/all-work.md, `packages/platform-client/src/internal/all-work.ts`), and hands a person's answer from there to the one that asks.
 *
 * What there is now is read anew each time (`@nexgile/server-core/all-work/here`) and compared with what the platform took: a second after
 * something happened, and every 30 seconds in any case. So nothing is lost when a call, an event or this process is. Only what
 * differs is told, an entry always whole. An entry of a call that got no answer is told again, since nobody knows whether it arrived.
 *
 * It is not told: anything while the switch `cloud.handoff` is off, and the last words of a chat that did not change for 30 days.
 * Logs carry numbers only.
 */
import { randomUUID } from 'node:crypto'
import { AllWorkEntry } from '@nexgile/platform-client/schemas/all-work'
import { ALL_WORK_PER_CALL, ALL_WORK_ROUTE, AllWorkRunnerAnswer, type AllWorkRunnerTell, RunnerAllWorkAnswer, type RunnerAllWork } from '@nexgile/platform-client/internal'
import { VOICE_TALK_FEATURE } from '@nexgile/shared/talk'
import { ALL_WORK_FEATURE, type WorkAnswer, type WorkAnswerResult, type WorkEntry, type WorkKind, type WorkTellResult } from '@nexgile/shared/all-work/types'
import { CodedError } from '@nexgile/shared/protocol'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

const AFTER_CHANGE_MS = 1_000
const EVERY_MS = 30_000
/** After a call that failed: twice as long each time. */
const AGAIN_MS = 3_000
const AGAIN_MAX_MS = 60_000
/** A platform that does not know the route yet. */
const OLD_PLATFORM_MS = 60 * 60_000
/** `ALL_WORK_WORDS_DAYS` of platform-api, which forgets them too while the workspace sleeps. */
const WORDS_KEPT_MS = 30 * 86_400_000

interface WorkspaceHere {
  id: string
  name: string
  root: string
}

/** `WorkHere` of `@nexgile/server-core/all-work/here`, by its shape: platform-api's test of the two together does not read the sessions' code. */
interface WorkHere {
  entries(workspace: WorkspaceHere): Promise<WorkEntry[]>
  answer(workspace: WorkspaceHere, kind: WorkKind, id: string, askId: string, answer: WorkAnswer, by: { id: string; name: string }): Promise<WorkAnswerResult>
  tell(workspace: WorkspaceHere, kind: WorkKind, id: string, key: string, text: string, by: { id: string; name: string }): Promise<WorkTellResult>
}

export interface WorkTellerOptions {
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  workspace: () => WorkspaceHere | null
  work: () => WorkHere | null
  timeScale?: number
  now?: () => number
}

type Gone = RunnerAllWork['gone'][number]
const keyOf = ({ kind, id }: Gone) => `${kind}/${id}`

export class WorkTeller {
  private readonly scale: number
  private readonly now: () => number
  private timer: ReturnType<typeof setTimeout> | undefined
  private dueAt = Infinity
  private round: Promise<void> | null = null
  private isStarted = false
  private hinted = false
  private failures = 0
  private readonly stopListening: () => void

  /** The list that the platform has of this process: its number, the last call and the last one that was answered. */
  private list = randomUUID()
  private n = 0
  private taken = 0
  private isWhole = false
  /** What the platform took of each entry; null: a call with it got no answer, so it has this or what was before. */
  private told = new Map<string, { gone: Gone; text: string | null }>()

  constructor(private readonly o: WorkTellerOptions) {
    this.scale = o.timeScale ?? 1
    this.now = o.now ?? Date.now
    let isOff = isFeatureDisabled(ALL_WORK_FEATURE)
    this.stopListening = onDisabledFeaturesChanged(() => {
      const before = isOff
      isOff = isFeatureDisabled(ALL_WORK_FEATURE)
      if (isOff && !before) this.forget()
      if (!isOff && before) this.hint()
    })
  }

  start(): void {
    this.isStarted = true
    this.wait(0)
  }

  /** Something happened in a chat or a thread. */
  hint(): void {
    this.hinted = true
    if (this.failures === 0) this.wait(AFTER_CHANGE_MS)
  }

  /** Tells what is now, and waits until the platform took it or did not answer. */
  async tell(): Promise<void> {
    await this.round
    await this.begin()
  }

  stop(): void {
    this.isStarted = false
    clearTimeout(this.timer)
    this.stopListening()
  }

  /** `personId`, `name`: who answers. */
  async answer(input: AllWorkRunnerAnswer, personId: string): Promise<{ result: 'taken' | 'over' }> {
    if (isFeatureDisabled(ALL_WORK_FEATURE)) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'The list of all work is switched off.')
    const workspace = this.o.workspace()
    const work = this.o.work()
    if (!workspace || !work) throw new CodedError('HANDLER_ERROR', 'The workspace is still starting.')
    const result = await work.answer(workspace, input.kind, input.id, input.askId, input.answer, { id: personId, name: input.name || personId })
    logEvent('runner.all_work_answered', { result, kind: input.kind })
    this.hint()
    return { result }
  }

  /** EVR-4: somebody who talks with the agent gives a chat or a thread a message. */
  async message(input: AllWorkRunnerTell, personId: string): Promise<{ result: WorkTellResult }> {
    if (isFeatureDisabled(ALL_WORK_FEATURE) || isFeatureDisabled(VOICE_TALK_FEATURE)) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'Talking with the agent is switched off.')
    const workspace = this.o.workspace()
    const work = this.o.work()
    if (!workspace || !work) throw new CodedError('HANDLER_ERROR', 'The workspace is still starting.')
    const result = await work.tell(workspace, input.kind, input.id, input.key, input.text, { id: personId, name: input.name || personId })
    logEvent('runner.all_work_told', { result, kind: input.kind })
    this.hint()
    return { result }
  }

  private wait(ms: number): void {
    if (!this.isStarted || this.round) return
    const at = this.now() + ms * this.scale
    if (at >= this.dueAt) return
    clearTimeout(this.timer)
    this.dueAt = at
    this.timer = setTimeout(() => void this.begin(), ms * this.scale)
    this.timer.unref?.()
  }

  private begin(): Promise<void> {
    if (this.round) return this.round
    clearTimeout(this.timer)
    this.dueAt = Infinity
    this.hinted = false
    this.round = this.run().then(next => {
      this.round = null
      this.wait(this.hinted && this.failures === 0 ? Math.min(next, AFTER_CHANGE_MS) : next)
    })
    return this.round
  }

  /** How long until the next one. */
  private async run(): Promise<number> {
    const workspace = this.o.workspace()
    const work = this.o.work()
    if (!workspace || !work || isFeatureDisabled(ALL_WORK_FEATURE)) return EVERY_MS
    try {
      const entries = await work.entries(workspace)
      await this.bring(entries)
      this.failures = 0
      return EVERY_MS
    } catch (error) {
      const status = error instanceof PlatformApiError ? error.status : undefined
      // createPlatformApi logged a call that failed
      if (status === undefined) logEvent('runner.all_work', { result: 'not_read', reason: error instanceof Error ? error.name : 'unknown' }, 'warn')
      this.failures++
      return status === 404 ? OLD_PLATFORM_MS : Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** (this.failures - 1))
    }
  }

  private async bring(entries: readonly WorkEntry[]): Promise<void> {
    for (let tries = 0; tries < 3; tries++) {
      if (await this.bringOnce(entries)) return
      this.forget()
    }
    throw new Error('The platform asks for the whole list again and again')
  }

  /** False: the platform does not have the list any more. */
  private async bringOnce(all: readonly WorkEntry[]): Promise<boolean> {
    const wordsSince = new Date(this.now() - WORDS_KEPT_MS).toISOString()
    const isHere = new Set<string>()
    const changed: Array<{ key: string; entry: AllWorkEntry; text: string }> = []
    let unfit = 0
    for (const one of all) {
      const entry: WorkEntry = one.result && one.changedAt < wordsSince ? { ...one, result: null } : one
      const key = keyOf(entry)
      const text = JSON.stringify(entry)
      if (this.told.get(key)?.text === text) {
        isHere.add(key)
        continue
      }
      // One that the platform would not take keeps back none of the others
      const fit = AllWorkEntry.safeParse(entry)
      if (!fit.success) {
        unfit++
        continue
      }
      isHere.add(key)
      changed.push({ key, entry: fit.data, text })
    }
    if (unfit > 0) logEvent('runner.all_work', { result: 'left_out', entries: unfit }, 'warn')
    const gone = [...this.told].flatMap(([key, { gone }]) => (isHere.has(key) ? [] : [gone]))

    while (changed.length > 0 || gone.length > 0 || !this.isWhole) {
      const some = changed.splice(0, ALL_WORK_PER_CALL)
      const others = gone.splice(0, ALL_WORK_PER_CALL)
      const isLast = !this.isWhole && changed.length === 0 && gone.length === 0
      for (const { key, entry: { kind, id } } of some) this.told.set(key, { gone: { kind, id }, text: null })
      for (const one of others) this.told.set(keyOf(one), { gone: one, text: null })
      const n = ++this.n
      const body: RunnerAllWork = { list: this.list, n, after: this.taken, isFirst: this.taken === 0, isLast, entries: some.map(({ entry }) => entry), gone: others }
      const { again } = await this.o.api.call({ method: 'POST', route: ALL_WORK_ROUTE, token: this.o.token(), body, schema: RunnerAllWorkAnswer })
      if (again) return false
      this.taken = n
      if (isLast) this.isWhole = true
      for (const { key, entry: { kind, id }, text } of some) this.told.set(key, { gone: { kind, id }, text })
      for (const one of others) this.told.delete(keyOf(one))
    }
    return true
  }

  private forget(): void {
    this.list = randomUUID()
    this.n = 0
    this.taken = 0
    this.isWhole = false
    this.told = new Map()
  }
}
