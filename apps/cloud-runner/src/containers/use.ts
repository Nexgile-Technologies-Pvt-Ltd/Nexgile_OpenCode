/**
 * What Docker and the system packages of the workspace use (MCH-5), told to the platform as runner events: `containers.used` when this machine or
 * its packages are news, every ten minutes while Docker runs, and when it ends; `containers.changed` for what a person changed in the settings of a
 * project. The outbox keeps them until the platform has them, and it takes each id once. What was counted since the last event is written down every
 * minute with the id that it will have, so a runner that is killed loses the last minute at most and nothing counts twice.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { CONTAINERS_CHANGED_NAMES_MAX, type RunnerEventData } from '@nexgile/platform-client/internal'
import type { WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'

const COUNT_MS = 60_000
const TELL_MS = 10 * 60_000
/** The platform forgets a machine that said nothing for a month. */
const NEWS_FOR_MS = 24 * 60 * 60_000

type Used = RunnerEventData<'containers.used'>
type Changed = RunnerEventData<'containers.changed'>

interface Kept {
  /** Of the event that is told next. */
  id: string
  /** Milliseconds, so that short runs are not rounded away. */
  ran: number
  memoryBytes: number
  /** What the last event said of the machine and its packages, and when. */
  said: string
  saidAt: number
}

export interface ContainersUseOptions {
  file: string
  state: () => WorkspaceMachineState
  /** Why this machine cannot have Docker, whether or not the organisation wants it; null: it can. */
  whyNot: () => string | null
  tell: (event: RunnerEventEntry) => void
  now?: () => number
  timeScale?: number
}

export class ContainersUse {
  private readonly now: () => number
  private readonly scale: number
  private readonly timer: ReturnType<typeof setInterval>
  private kept: Kept
  /** Docker runs, and was counted until then. */
  private countedTo: number | null = null

  constructor(private readonly o: ContainersUseOptions) {
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    this.kept = this.read()
    // Of a run that was killed: told as it is, because its event may have been on its way already
    if (this.kept.ran > 0) this.tell()
    this.timer = setInterval(() => this.look(), Math.max(200, COUNT_MS * this.scale))
    this.timer.unref()
  }

  /** At each change of the state, and every minute. */
  look(): void {
    const state = this.o.state()
    const isRunning = state.docker.status === 'running'
    const wasRunning = this.countedTo !== null
    if (this.countedTo !== null) {
      // A machine that was put to sleep did not run meanwhile
      const step = Math.min(Math.max(0, this.now() - this.countedTo), 2 * COUNT_MS * this.scale)
      if (step > 0) {
        this.kept.ran += step
        this.write()
      }
    }
    this.countedTo = isRunning ? this.now() : null
    this.kept.memoryBytes = Math.max(this.kept.memoryBytes, state.docker.memoryBytes ?? 0)
    if (state.docker.status === 'off') return
    const hasEnded = wasRunning && !isRunning
    const age = this.now() - this.kept.saidAt
    if (hasEnded || this.newsOf(state) !== this.kept.said || age >= NEWS_FOR_MS * this.scale || (this.kept.ran > 0 && age >= TELL_MS * this.scale)) this.tell(state)
  }

  /** What a person changed in the settings of a project. */
  changed(change: Changed['change'], by: string | undefined, packages?: readonly string[]): void {
    const data: Changed = { change, ...(packages ? { packages: packages.slice(0, CONTAINERS_CHANGED_NAMES_MAX), count: packages.length } : {}) }
    this.o.tell({ id: randomUUID(), type: 'containers.changed', at: new Date(this.now()).toISOString(), ...(by ? { userId: by } : {}), data })
  }

  shutdown(): void {
    clearInterval(this.timer)
    this.look()
  }

  private newsOf({ packages }: WorkspaceMachineState): string {
    return JSON.stringify([this.o.whyNot(), packages.names.length])
  }

  private tell(state = this.o.state()): void {
    const why = this.o.whyNot()
    const { docker, packages } = state
    const data: Used = {
      can: why === null,
      ...(why === null ? {} : { reason: why.slice(0, 500) }),
      seconds: Math.round(this.kept.ran / 1000),
      memoryBytes: Math.round(this.kept.memoryBytes),
      diskBytes: docker.diskBytes,
      packages: packages.names.length,
      packagesBytes: packages.bytes,
    }
    this.o.tell({ id: this.kept.id, type: 'containers.used', at: new Date(this.now()).toISOString(), data })
    this.kept = { id: randomUUID(), ran: 0, memoryBytes: 0, said: this.newsOf(state), saidAt: this.now() }
    this.write()
  }

  private read(): Kept {
    try {
      const { id, ran, memoryBytes, said, saidAt } = JSON.parse(readFileSync(this.o.file, 'utf8')) as Kept
      if (typeof id === 'string' && [ran, memoryBytes, saidAt].every(Number.isFinite) && typeof said === 'string') return { id, ran, memoryBytes, said, saidAt }
    } catch {
      // The first start of the workspace, or a file that was cut short
    }
    return { id: randomUUID(), ran: 0, memoryBytes: 0, said: '', saidAt: 0 }
  }

  private write(): void {
    try {
      writeFileSync(`${this.o.file}.tmp`, JSON.stringify(this.kept), { mode: 0o600 })
      renameSync(`${this.o.file}.tmp`, this.o.file)
    } catch (error) {
      logEvent('containers.use', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
}
