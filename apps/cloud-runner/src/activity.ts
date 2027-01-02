/**
 * Whether the runner is busy (RUN-08 step 1), for the status heartbeat and so PLT-07's idle stop.
 *
 * Busy while any reason holds:
 * - `session_processing`: a session's turn runs (server-core's `onSessionStarted` / `onSessionStopped`), or an agent
 *   goes on in the background after it;
 * - `thread_working`: a thread's turn runs (its record says `running`), or a thread keeps the runner awake
 *   (`keepThreadsAwake`, installed here; null on a headless server before RUN-08);
 * - `waits_for_answer`: a turn that only waits for somebody (an approval, an answer, a form), for `WAITS_FOR_ANSWER_MS`;
 * - `coordinator_turn`: a project coordinator's turn runs;
 * - `clone`: RUN-03's sync clones or fetches a connected repository for somebody (a start, a person, a repository
 *   just connected); its refresh every 10 minutes runs in the background and is not work;
 * - `terminal`, `dev_server`: RUN-07's terminals and dev servers, once RUN-07 gives a source (see below);
 * - `debug_session`: a debug session that has not ended, which may stand at a breakpoint;
 * - `spec_tasks`: a spec's task run (the Specs panel's Run all Tasks);
 * - `workflow_run`: a Conductor workflow run on the Tasks board (step 10: its steps run as sessions, but a run
 *   waits between them, and an idle stop must not cut it off);
 * - `environment_build`: the build of an environment runs, on the machine that was made for it (MCH-3);
 * - `person_active`: for 60 s after the last request of a person (RUN-10's guard calls `touch`). Requests of a
 *   platform principal never count (they start work that is busy by its own reasons).
 *
 * What stands there for a person (`dev_server`, `debug_session`, `waits_for_answer`) is no work: an agent that forgot its
 * test server on Friday, or asked something, kept the machine running all weekend. So each counts only for a while after
 * it came and after the last request of a person. Programs in the terminals that still write or compute (`JobSigns`) are
 * a job, and count for a day.
 *
 * The runner keeps no idle timer of its own (step 2): PLT-07 stops it when nothing is busy for the workspace's
 * `idle_stop_minutes`. `activeClients` counts the open connections whose principal is a person; a tab left open
 * keeps the workspace running through PLT-07's open-connection rule, not through `busy`.
 */
import type { Principal } from '@nexgile/server-core/transport'
import { logEvent } from './log.ts'

export type BusyReason =
  | 'session_processing'
  | 'thread_working'
  | 'coordinator_turn'
  | 'clone'
  | 'terminal'
  | 'dev_server'
  | 'debug_session'
  | 'spec_tasks'
  | 'workflow_run'
  | 'environment_build'
  | 'waits_for_answer'
  | 'person_active'

/** The order reasons are listed in. */
export const BUSY_REASONS: readonly BusyReason[] = ['session_processing', 'thread_working', 'coordinator_turn', 'clone', 'terminal', 'dev_server', 'debug_session', 'spec_tasks', 'workflow_run', 'environment_build', 'waits_for_answer', 'person_active']

/** What breaks off in the middle when the workspace stops. The platform asks a person about the same ones (`AT_WORK` of its `runners/at-work.ts`). */
const WORK: readonly BusyReason[] = ['session_processing', 'thread_working', 'coordinator_turn', 'spec_tasks', 'workflow_run']
const isWork = (reasons: BusyReason[]): boolean => reasons.some(reason => WORK.includes(reason))

/** How long a person's request keeps the runner busy. */
export const PERSON_ACTIVE_MS = 60_000
/** A test server or a paused program that nobody uses. */
export const FORGOTTEN_AFTER_MS = 2 * 60 * 60_000
/** A question that nobody answers: one of the late afternoon still stands there the next morning, but not after a weekend. After a stop the agent asks again. */
export const WAITS_FOR_ANSWER_MS = 16 * 60 * 60_000
/** A job in a terminal, as long as it shows signs of life at least every `JOB_QUIET_MS`. */
export const JOB_AT_MOST_MS = 24 * 60 * 60_000
export const JOB_QUIET_MS = 15 * 60_000
/** How often the sources that have no events (threads, coordinators, clones, runs) are read. */
export const ACTIVITY_POLL_MS = 2_000

export interface ActivityState {
  busy: boolean
  reasons: BusyReason[]
  /** When the runner last became idle (epoch ms); null while busy. */
  idleSince: number | null
  /** The last time a reason other than the person's hold was seen, or a person made a request (epoch ms); null before either. */
  lastActivityAt: number | null
  /** Open client connections whose principal is a person. */
  activeClients: number
  /** Sessions whose turn runs now. */
  busySessions: number
}

/** What the tracker reads at each look; each source is optional (a missing one is never busy). */
export interface ActivitySources {
  /** Turns of the sessions that run and only wait for somebody. */
  sessionsWaiting?: () => number
  /** Agents that go on in the background after the turn of their chat. */
  backgroundAgents?: () => number
  /** Threads whose turn runs (their record says `running`) and waits for nobody, in every project of the workspace. */
  threadsWorking?: () => number
  /** Threads whose turn waits for somebody. */
  threadsWaiting?: () => number
  /** Coordinator turns running. */
  coordinatorTurns?: () => number
  /** Whether RUN-03's sync clones or fetches now for somebody (`Checkouts.working`; not the refresh every 10 minutes). */
  cloning?: () => boolean
  /** Shells that somebody types into. */
  terminals?: () => number
  /** Shells that are open. */
  openShells?: () => number
  devServers?: () => number
  /** When a program in a shell or a dev server last showed that it does something (ms). */
  jobSignAt?: () => number
  /** RUN-13: debug sessions that have not ended (a paused program waits for the person, an idle stop must not end it). */
  debugSessions?: () => number
  specTasksRunning?: () => boolean
  workflowRuns?: () => number
  /** MCH-3: the machine builds an environment. */
  environmentBuild?: () => boolean
}

export interface ActivityTrackerOptions {
  now?: () => number
  personActiveMs?: number
  pollMs?: number
  /** Shortens how long a thing counts that only stands there (tests in a real workspace). */
  timeScale?: number
  sources?: ActivitySources
  /** Called when `busy` changes (and when the reasons change while busy). */
  /** `isWorkTurned`: work that breaks off when the workspace stops has begun or ended. */
  onChange?: (state: ActivityState, isWorkTurned: boolean) => void
}

export class ActivityTracker {
  private readonly now: () => number
  private readonly personActiveMs: number
  private readonly pollMs: number
  private readonly timeScale: number
  private sources: ActivitySources
  private readonly onChange?: (state: ActivityState, isWorkTurned: boolean) => void
  private processing = 0
  private awake = false
  private lastPersonAt: number | null = null
  private lastActivityAt: number | null = null
  /** What only stands there: how many were seen last, and when there came one more. */
  private readonly standing = new Map<string, { count: number; since: number }>()
  private idleSince: number | null
  private lastReasons: BusyReason[] = []
  private readonly personClients = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private holdTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: ActivityTrackerOptions = {}) {
    this.now = opts.now ?? Date.now
    this.personActiveMs = opts.personActiveMs ?? PERSON_ACTIVE_MS
    this.pollMs = opts.pollMs ?? ACTIVITY_POLL_MS
    this.timeScale = opts.timeScale ?? 1
    this.sources = { ...opts.sources }
    this.onChange = opts.onChange
    this.idleSince = this.now()
  }

  /** Adds or replaces sources (the engine's are known only once it has loaded). */
  setSources(sources: ActivitySources): void {
    this.sources = { ...this.sources, ...sources }
    this.check()
  }

  /** server-core's `onSessionStarted`. */
  sessionStarted(): void {
    this.processing++
    this.check()
  }

  /** server-core's `onSessionStopped`. */
  sessionStopped(): void {
    this.processing = Math.max(0, this.processing - 1)
    this.check()
  }

  /** server-core's `keepThreadsAwake`. */
  keepThreadsAwake(on: boolean): void {
    this.awake = on
    this.check()
  }

  /** A person's request (RUN-10's guard); keeps the runner busy for `personActiveMs`. */
  touch(_reason: 'person_active'): void {
    // A hold that ended before its timer looked (a heartbeat may already have said idle) is seen first, so this
    // request is a change to busy again: logged and reported at once, not folded into the old hold
    this.check()
    const at = this.now()
    this.lastPersonAt = at
    this.lastActivityAt = at
    // The hold ends on its own: look again just after it would
    if (this.holdTimer) clearTimeout(this.holdTimer)
    this.holdTimer = setTimeout(() => { this.holdTimer = null; this.check() }, this.personActiveMs + 50)
    ;(this.holdTimer as { unref?: () => void }).unref?.()
    this.check()
  }

  /** A client connected (the transport's `onClientConnected`); only a person counts. */
  clientConnected(clientId: string, principal: Principal | undefined): void {
    if (principal?.kind !== 'person') return
    this.personClients.add(clientId)
    this.check(true)
  }

  clientDisconnected(clientId: string): void {
    if (this.personClients.delete(clientId)) this.check(true)
  }

  private reasons(at: number): BusyReason[] {
    const s = this.sources
    const read = <T>(fn: (() => T) | undefined, fallback: T): T => {
      if (!fn) return fallback
      try {
        return fn()
      } catch {
        return fallback
      }
    }
    const [sessionsWaiting, threadsWaiting, devServers] = [read(s.sessionsWaiting, 0), read(s.threadsWaiting, 0), read(s.devServers, 0)]
    const on: Record<BusyReason, boolean> = {
      session_processing: this.processing > sessionsWaiting || read(s.backgroundAgents, 0) > 0,
      thread_working: read(s.threadsWorking, 0) > 0 || (this.awake && threadsWaiting === 0),
      coordinator_turn: read(s.coordinatorTurns, 0) > 0,
      clone: read(s.cloning, false),
      terminal: read(s.terminals, 0) > 0,
      dev_server: false,
      debug_session: false,
      spec_tasks: read(s.specTasksRunning, false),
      workflow_run: read(s.workflowRuns, 0) > 0,
      environment_build: read(s.environmentBuild, false),
      waits_for_answer: false,
      person_active: this.lastPersonAt !== null && at - this.lastPersonAt < this.personActiveMs,
    }
    const showsLife = at - read(s.jobSignAt, 0) < JOB_QUIET_MS * this.timeScale
    const servers = this.unused('servers', devServers, at)
    const shells = this.unused('shells', read(s.openShells, 0), at)
    on.dev_server = servers < FORGOTTEN_AFTER_MS || (showsLife && servers < JOB_AT_MOST_MS)
    on.terminal ||= showsLife && shells < JOB_AT_MOST_MS
    on.debug_session = this.unused('debug', read(s.debugSessions, 0), at) < FORGOTTEN_AFTER_MS
    on.waits_for_answer = this.unused('waiting', sessionsWaiting + threadsWaiting, at) < WAITS_FOR_ANSWER_MS
    return BUSY_REASONS.filter(r => on[r])
  }

  /** How long ago a person did something, or one more of these came, whichever is later. Work elsewhere is no use of them: a task that runs each hour would keep them up for ever. */
  private unused(what: string, count: number, at: number): number {
    const before = this.standing.get(what)
    const since = count > (before?.count ?? 0) ? at : before?.since ?? at
    this.standing.set(what, { count, since })
    return count === 0 ? Infinity : (at - Math.max(since, this.lastPersonAt ?? 0)) / this.timeScale
  }

  /** The state now (reads every source). */
  state(): ActivityState {
    const at = this.now()
    const reasons = this.reasons(at)
    const busy = reasons.length > 0
    if (busy) {
      // The hold after a person's request is not activity itself: their request time stays the last one
      if (reasons.some(r => r !== 'person_active')) this.lastActivityAt = at
      this.idleSince = null
    } else if (this.idleSince === null) {
      // It became idle at the end of the person's hold when that was the last reason, else now
      const holdEnd = this.lastPersonAt !== null ? this.lastPersonAt + this.personActiveMs : 0
      this.idleSince = this.lastReasons.length === 1 && this.lastReasons[0] === 'person_active' && holdEnd <= at ? holdEnd : at
    }
    return { busy, reasons, idleSince: this.idleSince, lastActivityAt: this.lastActivityAt, activeClients: this.personClients.size, busySessions: this.processing }
  }

  /** Reads the state and calls `onChange` when `busy` or the reasons changed (`always`: also for a client count change). */
  check(always = false): ActivityState {
    const state = this.state()
    const changed = state.reasons.length !== this.lastReasons.length || state.reasons.some((r, i) => r !== this.lastReasons[i])
    const wasBusy = this.lastReasons.length > 0
    const isWorkTurned = isWork(state.reasons) !== isWork(this.lastReasons)
    this.lastReasons = state.reasons
    if (state.busy !== wasBusy) logEvent('activity.changed', { busy: state.busy, reasons: state.reasons, activeClients: state.activeClients })
    if (changed || always) this.onChange?.(state, isWorkTurned)
    return state
  }

  /** Looks at the sources every `pollMs` (they have no events). */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.check(), this.pollMs)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.holdTimer) clearTimeout(this.holdTimer)
    this.timer = null
    this.holdTimer = null
  }
}
