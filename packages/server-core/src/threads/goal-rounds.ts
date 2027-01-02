/**
 * AUT-7: the regular work on a workstream's goal (`@nexgile/shared/threads/goals`, docs/cloud/workstream-goals.md).
 *
 * A round measures the base branch, looks what the merged work of the rounds before brought, and wakes the coordinator, which chooses the next one or two pieces of
 * work within the approvals of the workstream. The program measures, counts and decides when the work is over; the model chooses and writes.
 *
 * - One round at a time for each workstream. Everything is written down as it comes: a program that is killed goes on where it was, and measures nothing twice.
 * - A round whose time passed while nobody ran the workstream is made up for once, however many there were.
 * - Nothing is asked, and nothing is paid, while the work of the last rounds waits to be merged, or while the week's money is used.
 * - The goal pays for its threads in parts (`moneyFor`). Each stops at the end of a step when nothing is left, and goes on by itself with the next week.
 * - It works on behalf of whoever set the goal: once they may not start work here any more, it stops until somebody else takes it over.
 */
import { randomUUID } from 'node:crypto'
import { basename, relative, sep } from 'node:path'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { cardDecisions, suggestionsStatus } from '@nexgile/shared/threads/cards'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import {
  asksTheMap,
  bestValue,
  changeBetween,
  countedValues,
  type Goal,
  type GoalAction,
  type GoalEnd,
  type GoalFile,
  type GoalInput,
  goalInputSchema,
  type GoalPerson,
  type GoalRound,
  goalRoundText,
  type GoalTried,
  type GoalTry,
  type GoalValue,
  type GoalView,
  type GoalWorker,
  honestReport,
  isOfTime,
  isOpenTry,
  lastValue,
  measureWords,
  moneyPart,
  moreFor,
  nextRoundAt,
  outcomeNow,
  roomForWork,
  shownNumber,
  spentInWeek,
  verdictOf,
  weekAt,
  withUnit,
} from '@nexgile/shared/threads/goals'
import { onOwnMachine } from '@nexgile/shared/threads/machines'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import { threadState, waitsForBudget } from '@nexgile/shared/threads/state'
import type { GOAL_NEWS, GoalRef, ThreadGoal } from '@nexgile/shared/threads/types'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { expandPath } from '@nexgile/shared/utils'
import { resolveBase } from '../services/coding-repos/worktree'
import { AwayNow, changedMeasure, GoalMeasurer, measuringFiles, mergedAs, NotMeasured, takenBackBy, type Measured, type MeasureWhere } from './goal-measure'
import { type GoalStands, goalStands } from './goal-numbers'
import { GoalFileError, pastGoals, readGoal, readGoalOf, updateGoal, writeNewGoal } from './goal-store'
import { git, gitText, type ThreadWorktrees } from './worktrees'

const WEEK_MS = 7 * 86_400_000
/** Commits that one round measures at most; what is left waits for the next one. */
const COMMITS_A_ROUND = 6
/** How far back a commit is looked for whose check is at its end. */
const CHECKS_BACK = 10
/** After so many rounds in a row that could not measure, the goal waits for a person. */
const NOT_MEASURED_MAX = 3
/** The coordinator is asked again after these, when its model did not answer. */
const ASK_AGAIN_MS = [5 * 60_000, 20 * 60_000]
/** A source of the company map, or the platform, does not answer: it is asked again after these, and then this round is given up. */
const AWAY_AGAIN_MS = [60_000, 5 * 60_000, 15 * 60_000]
/** While nobody knows what the person may do (the platform does not answer). */
const LATER_MS = 60_000
/** `setTimeout` takes no more than 24.8 days. */
const LONGEST_MS = 20 * 86_400_000
const SETTLE_MS = 300
/** **Try the measurement**: a person waits for it. */
const TRY_MS = 10 * 60_000

type News = (typeof GOAL_NEWS)[number]

export interface GoalRoundsHost {
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  /** `cloud.workstream_goal`. */
  isOn(): boolean
  /** What measures for this person: a source, and a number of the company map, is asked in their name. `goal`: for which; null while somebody tries the measurement. */
  measurer(workspaceId: string, project: LoadedProject, personId: string | undefined, goal: Goal | null, timeZone: string): Pick<GoalMeasurer, 'at'>
  worktrees: Pick<ThreadWorktrees, 'repoRootOf' | 'namedBase' | 'hasCommits'>
  /** The variables that the workstream's setup command gets. */
  env(workspaceId: string, project: LoadedProject): Promise<Record<string, string>>
  isFolderTrusted(folder: string): boolean
  /** What a thread cost so far, in USD. */
  spentUsd(thread: ThreadRecord): number
  /** It worked with a model whose price is not known, so its cost is 0. */
  isWithoutPrice?(thread: ThreadRecord): boolean
  /** Whether a person may start work here now; `later` while nobody knows. */
  may(personId: string | undefined, act: 'threads' | 'commands'): 'yes' | 'no' | 'later'
  /** Wakes the coordinator with a round; `answered` hears what came of it. */
  ask(workspaceId: string, project: LoadedProject, round: { goal: GoalRef; text: string; by?: string }): void
  /** There may be more money: these threads, which wait for it, look again. */
  moneyCame(workspaceId: string, project: LoadedProject, threadIds: readonly string[]): void
  /** A thread on a machine of its own is given this. */
  giveMoney(workspaceId: string, project: LoadedProject, threadId: string, goal: ThreadGoal): void
  changed(workspaceId: string, projectId: string): void
  /** What a person did with a goal, for the audit log. */
  acted?(done: GoalActed): void
  /** #2470: numbers of the company map can measure a goal here. */
  hasNumbers?(): boolean
  /** #2470: how a goal stands that numbers of the company map measure. */
  stands?(goal: GoalStands): void
  now?(): number
  timers?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void }
  askAgainMs?: readonly number[]
  awayAgainMs?: readonly number[]
  settleMs?: number
  log?: { info(message: string): void; warn(message: string): void }
}

/** What a person did with a goal: ids and numbers, and no words that somebody typed. */
export interface GoalActed {
  workspaceId: string
  projectId: string
  goalId: string
  change: 'set' | 'changed' | 'paused' | 'resumed' | 'ended' | 'counted' | 'round'
  measure: Goal['measure']['kind']
  target: number
  weeklyUsd: number
  by?: string
}

const realTimers = {
  setTimeout: (fn: () => void, ms: number): unknown => {
    const handle = setTimeout(fn, ms)
    ;(handle as { unref?: () => void }).unref?.()
    return handle
  },
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** Two people changed the goal at the same time: the second one is told. */
export class GoalChangedMeanwhile extends Error {
  constructor(by: string | undefined) {
    super(`${by || 'Somebody'} changed this goal meanwhile. Look at it as it is now, then change it.`)
  }
}

interface Place extends MeasureWhere {
  base: string
}

interface Running {
  controller: AbortController
  done: Promise<void>
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What these numbers of the company map are called in this goal. */
const namesOf = ({ measure, guards }: Pick<Goal, 'measure' | 'guards'>, ids: readonly string[]): string[] =>
  [...new Set([measure, ...guards.map(guard => guard.measure)].flatMap(one => (one.kind === 'map' && ids.includes(one.number) ? [one.title] : [])))].slice(0, 20)

/** What became of the thread of a piece of work, by its record. */
function workState(thread: ThreadRecord | undefined): GoalTry['state'] {
  if (!thread) return 'none'
  if (thread.pr?.state === 'merged') return 'merged'
  const state = threadState(thread)
  if (state === 'working' || state === 'queued') return 'works'
  if (thread.pr?.state === 'open' || thread.pr?.state === 'draft' || state === 'needs_you') return 'waits'
  // It said what it waits on. One that only ended without a word waits on nothing, and must not hold up the goal
  if (state === 'blocked' && thread.lastReport?.report.waitsOn?.trim()) return 'waits'
  // A part of the program stopped it, and it goes on by itself or with Resume
  return state === 'stopped' && !thread.resolvedAt && thread.stopped?.reason !== 'person' && thread.stopped?.reason !== 'coordinator' ? 'waits' : 'none'
}

/** It waits for the goal's money. */
const isShort = (thread: ThreadRecord): boolean => waitsForBudget(thread) && thread.retry?.budgetEnd?.scope === 'goal'

/** When the goal needs its workspace awake again: its next round. */
export function goalWakesAt(file: Pick<GoalFile, 'goal' | 'rounds'>): number | null {
  const last = file.rounds.at(-1)
  // One that a person asked for an hour before counts as the one of its day
  return nextRoundAt(file.goal, last ? Date.parse(last.at) + (file.goal.every === 'week' ? 42 : 6) * 3_600_000 : Date.parse(file.goal.setAt))
}

export class GoalRounds {
  private readonly timers = new Map<string, unknown>()
  private readonly settling = new Map<string, unknown>()
  private readonly running = new Map<string, Running>()
  /** **Try the measurement**, one for each workstream. */
  private readonly tries = new Map<string, AbortController>()
  /** The rounds that the coordinator of this process has, by goal and number. */
  private readonly asked = new Set<string>()
  /** What the coordinator's turn for a goal may spend, while it runs. */
  private readonly turns = new Map<string, { budgetUsd: number; spentUsd: number }>()
  /** How often a round found nobody who answers, by goal and number. */
  private readonly away = new Map<string, number>()
  /** What the pages of the numbers heard last when a workstream was saved. */
  private readonly lastTold = new Map<string, string>()
  /** The workstreams whose round asks again soon. */
  private readonly asksAgain = new Set<string>()
  private isStopped = false

  constructor(private readonly host: GoalRoundsHost) {}

  private get clock() {
    return this.host.timers ?? realTimers
  }

  private now(): number {
    return this.host.now?.() ?? Date.now()
  }

  private iso(): string {
    return new Date(this.now()).toISOString()
  }

  /** How many rounds measure now (a workspace does not sleep meanwhile). */
  measuring(): number {
    return this.running.size
  }

  /** How many rounds are under way: one measures, or its coordinator is asked again soon. A workspace does not sleep meanwhile. */
  underWay(): number {
    return this.running.size + this.tries.size + this.asksAgain.size + [...this.timers.keys()].filter(key => key.endsWith('/again')).length
  }

  /** When the workspace must be awake for the goal of this workstream (its folder); null: nothing waits. */
  wakesAt(root: string, slug: string): number | null {
    if (this.isStopped || !this.host.isOn()) return null
    const { paused, threads } = readThreadsIndex(root, slug)
    if (paused) return null
    let file: GoalFile | null
    try {
      file = readGoal(root, slug)
    } catch {
      return null
    }
    // A thread on a machine of its own sleeps with this one, and is given the money of the next week from here
    const waits = threads.filter(thread => onOwnMachine(thread) && !thread.resolvedAt && isShort(thread)).map(thread => Date.parse(thread.retry!.until!))
    const at = [file && goalWakesAt(file), ...waits].filter((time): time is number => !!time)
    return at.length > 0 ? Math.min(...at) : null
  }

  isOn(): boolean {
    return !this.isStopped && this.host.isOn()
  }

  /** The switch: on, what is due begins; off, what runs is dropped, and goes on where it was once it is on again. */
  switched(projects: ReadonlyArray<{ workspaceId: string; projectId: string }>): void {
    if (this.host.isOn()) for (const { workspaceId, projectId } of projects) this.look(workspaceId, projectId)
    else this.drop()
  }

  stop(): void {
    this.isStopped = true
    this.drop()
  }

  private drop(): void {
    for (const timers of [this.timers, this.settling]) {
      for (const handle of timers.values()) this.clock.clearTimeout(handle)
      timers.clear()
    }
    this.asksAgain.clear()
    for (const controller of [...[...this.running.values()].map(run => run.controller), ...this.tries.values()]) controller.abort()
  }

  /** Resolves when no round of this workstream measures (tests). */
  async idle(projectId: string): Promise<void> {
    for (;;) {
      const run = [...this.running].find(([key]) => key.endsWith(`/${projectId}`))?.[1]
      if (!run) return
      await run.done
    }
  }

  // ─── What people read and do ──────────────────────────────────────────────

  async view(workspaceId: string, projectIdOrSlug: string): Promise<GoalView> {
    const project = this.host.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const file = readGoal(root, config.slug)
    const place = await this.placeOf(workspaceId, project).then(({ repoRoot, base }) => ({ name: basename(repoRoot), base: base.replace(/^origin\//, '') }), (error: unknown) => ({ missing: message(error) }))
    const nextAt = file ? goalWakesAt(file) : null
    return {
      // The reports stand in the chat: only the last one goes with it, so that a goal of years is no long answer
      file: file && { ...file, rounds: file.rounds.map((round, index) => (index === file.rounds.length - 1 ? round : { ...round, report: undefined, leftOut: undefined })) },
      past: pastGoals(root, config.slug).map(({ goal, values }) => ({ id: goal.id, title: goal.title, setAt: goal.setAt, unit: goal.unit, ...(goal.over ? { over: goal.over } : {}), ...(bestValue(goal, values) ? { best: bestValue(goal, values)!.value } : {}) })),
      spentUsd: file ? this.spent(project, this.weekOf(project, file)) : 0,
      ...(file && this.isWithoutPrice(project, file) ? { withoutPrice: true as const } : {}),
      ...(file ? { weekEndsAt: new Date(weekAt(file.goal.timeZone, this.now()).endsAt).toISOString() } : {}),
      ...(nextAt ? { nextAt: new Date(nextAt).toISOString() } : {}),
      isMeasuring: this.running.has(`${workspaceId}/${config.id}`),
      ...(this.host.hasNumbers?.() ? { hasNumbers: true as const } : {}),
      place,
    }
  }

  /** Sets the goal, or changes it: then `version` is the one that the person saw. */
  set(workspaceId: string, projectIdOrSlug: string, input: GoalInput, version: number | null, by?: GoalPerson): GoalFile {
    const project = this.host.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const words = goalInputSchema.parse(input)
    const at = this.iso()
    const before = readGoal(root, config.slug)
    if (!before || before.goal.state === 'over') {
      if (version !== null) throw new GoalChangedMeanwhile(undefined)
      const file = writeNewGoal(root, config.slug, {
        version: 1,
        goal: { ...words, id: newThreadsId('goal'), state: 'active', setAt: at, version: 1, stillSince: 0, ...(by ? { setBy: by } : {}) },
        values: [], rounds: [], tries: [], stepUsd: 0,
        wanted: { at, ...(by ? { by } : {}) },
      })
      this.saySet(workspaceId, project, file)
      this.look(workspaceId, config.id)
      return file
    }
    if (version !== before.goal.version) throw new GoalChangedMeanwhile(before.goal.setBy?.name)
    this.cut(workspaceId, project)
    const { goal } = before
    const isMeasuredElse = JSON.stringify([goal.measure, goal.runs, goal.unit, goal.way, goal.measuredBy, goal.guards.map(({ name, measure, way }) => [name, measure, way])]) !== JSON.stringify([words.measure, words.runs, words.unit, words.way, words.measuredBy, words.guards.map(({ name, measure, way }) => [name, measure, way])])
    const isWorkElse = isMeasuredElse || goal.target !== words.target || goal.until !== words.until
    const file = updateGoal(root, config.slug, goal.id, draft => {
      const { measuredAs } = draft.goal
      draft.goal = {
        ...words,
        // What must stay is held against what it was, not against what became of it
        guards: words.guards.map(guard => ({ ...guard, ...(guard.from === undefined && !isMeasuredElse ? { from: goal.guards.find(({ name }) => name === guard.name)?.from } : {}) })),
        id: goal.id, state: goal.state, setAt: goal.setAt, version: goal.version + 1,
        stillSince: isWorkElse ? draft.rounds.at(-1)?.n ?? 0 : goal.stillSince,
        ...(by ? { setBy: by } : {}),
        ...(!isMeasuredElse && measuredAs ? { measuredAs } : {}),
      }
      if (isMeasuredElse) for (const value of draft.values) value.not ??= { why: 'other_measure' }
      if (isWorkElse && goal.state === 'active') draft.wanted = { at, ...(by ? { by } : {}) }
    })!
    this.say(workspaceId, project, file, 'changed', by ? { by: by.name } : {})
    this.acted(workspaceId, config.id, file, 'changed', by)
    this.changed(workspaceId, config.id)
    this.look(workspaceId, config.id)
    return file
  }

  act(workspaceId: string, projectIdOrSlug: string, action: GoalAction, version: number, by?: GoalPerson): GoalFile {
    const project = this.host.resolve(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const before = readGoal(root, config.slug)
    if (!before || before.goal.version !== version) throw new GoalChangedMeanwhile(before?.goal.setBy?.name)
    const { goal } = before
    if (goal.state === 'over') throw new Error('This goal is over. Set a new one.')
    if (action !== 'resume' && action !== 'end' && action !== 'count_from_now' && goal.state === 'paused') throw new Error('This goal is paused. Resume it first.')
    if (action === 'resume' && goal.state === 'active') return before
    if (action === 'round_now' && (this.running.has(`${workspaceId}/${config.id}`) || before.rounds.some(round => !round.doneAt))) throw new Error('A round is under way. Wait for its report.')
    const last = lastValue(before)
    if (action === 'count_from_now' && !last) throw new Error('Nothing was measured yet.')
    if (action !== 'round_now') this.cut(workspaceId, project)
    const at = this.iso()
    const person = by ? { by } : {}
    const file = updateGoal(root, config.slug, goal.id, draft => {
      const next = draft.goal
      next.version++
      // Whoever lets it go on stands for it from then on
      if (by && action !== 'pause' && action !== 'end') next.setBy = by
      next.pausedBecause = undefined
      if (action === 'pause') next.state = 'paused'
      if (action === 'resume') {
        next.state = 'active'
        next.stillSince = draft.rounds.at(-1)?.n ?? 0
        // What was repaired or changed meanwhile is tried now, and not only tomorrow
        if (draft.rounds.at(-1)?.state !== 'done' || !last || last.not?.why === 'other_measure') draft.wanted = { at, ...person }
      }
      if (action === 'end') {
        next.state = 'over'
        next.over = { why: 'ended', at }
      }
      if (action === 'pause' || action === 'end') draft.wanted = undefined
      if (action === 'round_now' || action === 'count_from_now') draft.wanted = { at, ...person }
      if (action === 'count_from_now' && last) {
        next.measuredAs = { commit: last.commit, at, ...person, ...(last.meanings ? { meanings: last.meanings } : {}) }
        next.stillSince = draft.rounds.at(-1)?.n ?? 0
        // What must stay is held against what it is now
        next.guards = next.guards.map(guard => ({ ...guard, from: last.guards?.find(({ name }) => name === guard.name)?.value ?? guard.from }))
        for (const value of draft.values) {
          if (value.commit === last.commit) value.not = undefined
          else value.not ??= { why: 'other_measure' }
        }
      }
    })!
    const news = ({ pause: 'paused', resume: 'resumed', end: 'ended', count_from_now: 'counted', round_now: null } as const)[action]
    if (news) this.say(workspaceId, project, file, news, by ? { by: by.name } : {})
    this.acted(workspaceId, config.id, file, news ?? 'round', by)
    this.host.changed(workspaceId, config.id)
    this.look(workspaceId, config.id)
    return file
  }

  private acted(workspaceId: string, projectId: string, { goal }: GoalFile, change: GoalActed['change'], by: GoalPerson | undefined): void {
    this.host.acted?.({ workspaceId, projectId, goalId: goal.id, change, measure: goal.measure.kind, target: goal.target, weeklyUsd: goal.weeklyUsd, ...(by ? { by: by.id } : {}) })
  }

  /** **Try the measurement**: what it says now, and which files it is made of. Nothing is kept. */
  async tryMeasure(workspaceId: string, projectIdOrSlug: string, input: GoalInput, signal: AbortSignal, by?: GoalPerson): Promise<GoalTried> {
    const project = this.host.resolve(workspaceId, projectIdOrSlug)
    const words = goalInputSchema.parse(input)
    const key = `${workspaceId}/${project.config.id}`
    // A second one takes the place of the first: whoever changed a word tries again
    this.tries.get(key)?.abort()
    const own = new AbortController()
    this.tries.set(key, own)
    try {
      return await this.tried(workspaceId, project, words, AbortSignal.any([signal, own.signal, AbortSignal.timeout(TRY_MS)]), by)
    } catch (error) {
      if (own.signal.aborted) throw new Error('Another measurement was begun meanwhile.')
      if (error instanceof Error && error.name === 'TimeoutError') throw new Error(`This took longer than ${TRY_MS / 60_000} minutes. The rounds have more time: a command may take 15 minutes.`)
      throw error
    } finally {
      if (this.tries.get(key) === own) this.tries.delete(key)
    }
  }

  private async tried(workspaceId: string, project: LoadedProject, words: ReturnType<typeof goalInputSchema.parse>, signal: AbortSignal, by?: GoalPerson): Promise<GoalTried> {
    const place = await this.placeOf(workspaceId, project)
    const head = await this.headOf(place)
    const commits = await this.placesToMeasure(place, words, head)
    let found: Measured | undefined
    let problem: NotMeasured | undefined
    const stop = new AbortController()
    try {
      await this.host.measurer(workspaceId, project, by?.id, null, words.timeZone).at({ ...place, goalId: `try${randomUUID()}` }, words, commits, AbortSignal.any([signal, stop.signal]), (_commit, result) => {
        if (result instanceof NotMeasured) return void (problem ??= result)
        found = result
        stop.abort()
      })
    } catch (error) {
      if (!found) throw error
    }
    if (!found) throw problem ?? new NotMeasured('Nothing could be measured.')
    const { files, scripts } = await measuringFiles(place.repoRoot, found.commit, words, place.subfolder)
    return {
      value: withUnit(found.value, words.unit),
      ...(found.all ? { all: found.all.map(shownNumber) } : {}),
      ...(found.guards ? { guards: found.guards.map(({ name, value }) => ({ name, value: shownNumber(value) })) } : {}),
      commit: found.commit,
      base: place.base.replace(/^origin\//, ''),
      files: [...files, ...Object.keys(scripts).map(name => `package.json (${name})`)],
    }
  }

  // ─── When a round begins ──────────────────────────────────────────────────

  /** Begins what is due, goes on with what was cut off, and sets the timer for the next. */
  look(workspaceId: string, projectId: string): void {
    const key = `${workspaceId}/${projectId}`
    this.clock.clearTimeout(this.timers.get(key))
    this.timers.delete(key)
    this.asksAgain.delete(key)
    if (this.isStopped || !this.host.isOn()) return
    let project: LoadedProject
    let file: GoalFile | null
    try {
      project = this.host.resolve(workspaceId, projectId)
      if (this.isHeld(project)) return
      file = readGoal(project.workspaceRootPath, project.config.slug)
    } catch (error) {
      if (error instanceof GoalFileError) this.host.log?.warn(`[threads] the goal of ${projectId}: ${error.message}`)
      return
    }
    if (!file) return
    this.changed(workspaceId, projectId)
    const { goal } = file
    const open = file.rounds.at(-1)
    // The last report of a goal that is over is still asked for
    if (open?.state === 'asking' && !open.doneAt) {
      if (!this.asked.has(`${goal.id}/${open.n}`)) this.askAgain(workspaceId, project, file, open)
      return
    }
    if (goal.state !== 'active' || this.running.has(key)) return
    if (open && !open.doneAt) return this.begin(workspaceId, project, goal.id, open.n)
    const due = file.wanted ? 0 : goalWakesAt(file)
    if (due === null) return
    if (due > this.now()) return this.lookAt(workspaceId, projectId, due)
    const n = (open?.n ?? 0) + 1
    // The program can have stopped right after it wrote the goal, before it said so
    if (n === 1 && !readProjectChat(project.workspaceRootPath, project.config.slug).some(entry => entry.kind === 'event' && entry.goal?.id === goal.id && entry.goal.what === 'set')) this.saySet(workspaceId, project, file)
    updateGoal(project.workspaceRootPath, project.config.slug, goal.id, draft => {
      draft.rounds.push({ n, at: this.iso(), state: 'measuring', usd: 0, ...(draft.wanted?.by ? { by: draft.wanted.by } : {}) })
      draft.wanted = undefined
    })
    this.begin(workspaceId, project, goal.id, n)
  }

  private saySet(workspaceId: string, project: LoadedProject, file: GoalFile): void {
    const { setBy: by } = file.goal
    this.say(workspaceId, project, file, 'set', by ? { by: by.name } : {})
    this.acted(workspaceId, project.config.id, file, 'set', by)
  }

  private lookAt(workspaceId: string, projectId: string, at: number): void {
    const key = `${workspaceId}/${projectId}`
    this.clock.clearTimeout(this.timers.get(key))
    this.timers.set(key, this.clock.setTimeout(() => this.look(workspaceId, projectId), Math.min(LONGEST_MS, Math.max(0, at - this.now()))))
  }

  /** While the workstream is paused or archived nothing of it goes on. */
  private isHeld(project: LoadedProject): boolean {
    return !!project.config.archivedAt || !!readThreadsIndex(project.workspaceRootPath, project.config.slug).paused
  }

  private begin(workspaceId: string, project: LoadedProject, goalId: string, n: number): void {
    const { id: projectId, slug } = project.config
    const key = `${workspaceId}/${projectId}`
    const controller = new AbortController()
    let again: number | undefined
    const done = this.round(workspaceId, project, goalId, n, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return undefined
        this.host.log?.warn(`[threads] ${slug}: round ${n} of its goal failed: ${message(error)}`)
        this.notMeasured(workspaceId, project, goalId, n, message(error))
        return undefined
      })
      .then(at => {
        again = at
        if (this.running.get(key)?.controller === controller) this.running.delete(key)
        if (this.isStopped) return
        this.host.changed(workspaceId, projectId)
        if (again !== undefined) this.lookAt(workspaceId, projectId, again)
        else this.look(workspaceId, projectId)
      })
    this.running.set(key, { controller, done })
    this.host.log?.info(`[threads] ${slug}: round ${n} of its goal`)
    this.host.changed(workspaceId, projectId)
  }

  /** A person changed what is worked for: the round that measures is dropped, as if it had not begun. */
  private cut(workspaceId: string, project: LoadedProject): void {
    const run = this.running.get(`${workspaceId}/${project.config.id}`)
    run?.controller.abort()
    this.running.delete(`${workspaceId}/${project.config.id}`)
    const file = readGoal(project.workspaceRootPath, project.config.slug)
    if (file?.rounds.at(-1)?.state !== 'measuring') return
    updateGoal(project.workspaceRootPath, project.config.slug, file.goal.id, draft => { draft.rounds.pop() })
  }

  // ─── A round ──────────────────────────────────────────────────────────────

  /** Returns when to look again, when the round is not at its end. */
  private async round(workspaceId: string, project: LoadedProject, goalId: string, n: number, signal: AbortSignal): Promise<number | undefined> {
    const { workspaceRootPath: root, config } = project
    const read = (): GoalFile => {
      signal.throwIfAborted()
      const file = readGoal(root, config.slug)
      if (file?.goal.id !== goalId) throw new Error('The goal is gone.')
      return file
    }
    const change = (how: (draft: GoalFile, round: GoalRound) => void): GoalFile => {
      signal.throwIfAborted()
      return updateGoal(root, config.slug, goalId, draft => how(draft, draft.rounds.find(round => round.n === n)!)) ?? read()
    }
    const { goal } = read()
    const acts = ['threads', ...([goal, ...goal.guards].some(({ measure }) => measure.kind === 'command') ? ['commands'] as const : [])] as const
    const answers = acts.map(act => this.host.may(goal.setBy?.id, act))
    const may = answers.find(answer => answer === 'no') ?? answers.find(answer => answer === 'later') ?? 'yes'
    if (may === 'later') return this.now() + LATER_MS
    if (may === 'no') {
      const why = `${goal.setBy?.name || 'The person who set it'} may not start work here any more. Somebody who may can resume it.`
      const file = change(draft => {
        draft.rounds.pop()
        Object.assign(draft.goal, { state: 'paused', pausedBecause: why.slice(0, 500), version: draft.goal.version + 1 })
      })
      this.say(workspaceId, project, file, 'paused', { why })
      return undefined
    }
    this.sync(project)
    const place = await this.placeOf(workspaceId, project)
    const head = await this.headOf(place)
    await this.findMerged(project, place, change)
    const problem = await this.measure(workspaceId, project, place, head, n, read, change, signal)
    const round = `${goalId}/${n}`
    if (problem instanceof AwayNow) {
      const wait = (this.host.awayAgainMs ?? AWAY_AGAIN_MS)[this.away.get(round) ?? 0]
      if (wait !== undefined) {
        this.away.set(round, (this.away.get(round) ?? 0) + 1)
        this.asksAgain.add(`${workspaceId}/${config.id}`)
        return this.now() + wait
      }
    }
    this.away.delete(round)
    if (problem) {
      this.notMeasured(workspaceId, project, goalId, n, problem.message)
      return undefined
    }
    await this.judge(place, read, change)
    const isEnd = this.stands(workspaceId, project, n, read(), change)
    if (isEnd) return undefined
    this.hand(workspaceId, project, goalId, n)
    return undefined
  }

  private async placeOf(workspaceId: string, project: LoadedProject): Promise<Place> {
    const raw = project.config.workingDirectory?.trim()
    if (!raw || raw === 'none') throw new NotMeasured('This workstream has no folder. A goal is measured in a Git repository.')
    const folder = expandPath(raw)
    if (!this.host.isFolderTrusted(folder)) throw new NotMeasured('The folder of this workstream is not trusted yet.')
    const repoRoot = await this.host.worktrees.repoRootOf(folder)
    if (!repoRoot) throw new NotMeasured('The folder of this workstream is not a Git repository.')
    if (!(await this.host.worktrees.hasCommits(repoRoot))) throw new NotMeasured('The repository has no commit yet.')
    const { baseBranch } = projectThreadSettings(project.config)
    const base = baseBranch ? await this.host.worktrees.namedBase(repoRoot, baseBranch) : await resolveBase(repoRoot)
    const setupCommand = project.config.environment?.setupCommand?.trim()
    const inside = await git(folder, ['rev-parse', '--show-prefix'])
    return {
      repoRoot,
      goalId: project.config.id,
      subfolder: inside.ok ? inside.stdout.trim().replace(/\/$/, '') : relative(repoRoot, folder).split(sep).join('/'),
      base,
      branch: base.replace(/^origin\//, ''),
      env: await this.host.env(workspaceId, project),
      ...(setupCommand ? { setupCommand } : {}),
    }
  }

  private headOf = async ({ repoRoot, base }: Pick<Place, 'repoRoot' | 'base'>): Promise<string> => (await gitText(repoRoot, ['rev-parse', '--verify', `${base}^{commit}`])).trim()

  /** Where to look for the newest value: a check may still run at the head, and is at its end a few commits before. */
  private async placesToMeasure({ repoRoot, base }: Pick<Place, 'repoRoot' | 'base'>, { measure, guards }: Pick<Goal, 'measure' | 'guards'>, head: string): Promise<string[]> {
    if (![measure, ...guards.map(guard => guard.measure)].some(({ kind }) => kind === 'check')) return [head]
    return (await gitText(repoRoot, ['rev-list', '--first-parent', '-n', String(CHECKS_BACK), base])).split('\n').filter(Boolean)
  }

  /** The commits on the base branch that brought the merged work. */
  private async findMerged(project: LoadedProject, { repoRoot, base }: Place, change: (how: (draft: GoalFile) => void) => GoalFile): Promise<void> {
    const file = readGoal(project.workspaceRootPath, project.config.slug)!
    const threads = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads
    for (const { threadId, commit, state, pr, at } of file.tries) {
      if (commit || state === 'works') continue
      const thread = threads.find(({ id }) => id === threadId)
      const tip = thread?.branch ? await git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${thread.branch}`]) : null
      const found = await mergedAs(repoRoot, base, { ...(tip?.ok ? { head: tip.stdout.trim() } : {}), trailer: threadTrailer(project.config.id, threadId), ...(state === 'merged' && pr ? { pr: pr.number } : {}), since: at })
      if (!found) continue
      const when = await git(repoRoot, ['show', '-s', '--format=%cI', found.commit])
      change(draft => {
        const one = draft.tries.find(tried => tried.threadId === threadId)!
        Object.assign(one, { state: 'merged', commit: found.commit, base: found.before, ...(when.ok ? { mergedAt: when.stdout.trim() } : {}) })
      })
    }
  }

  /** Measures the head and what the merged work changed. Returns why the head could not be measured. */
  private async measure(
    workspaceId: string,
    project: LoadedProject,
    place: Place,
    head: string,
    n: number,
    read: () => GoalFile,
    change: (how: (draft: GoalFile, round: GoalRound) => void) => GoalFile,
    signal: AbortSignal,
  ): Promise<NotMeasured | undefined> {
    const { goal } = read()
    const measured = measureWords(goal.measure, goal.runs)
    const isOfCommit = !isOfTime(goal.measure)
    const known = (commit: string): GoalValue | undefined => read().values.findLast(value => value.commit === commit && value.not?.why !== 'other_measure' && (isOfCommit || value.round === n))
    const heads = await this.placesToMeasure(place, goal, head)
    // A check that ended at an older commit says nothing new
    const works = isOfCommit
      ? read().tries.filter(one => one.commit && !one.verdict).flatMap(one => [one.base, one.commit]).filter((commit): commit is string => !!commit && !heads.includes(commit) && !known(commit))
      : []
    const olders = [...new Set(works)].slice(0, COMMITS_A_ROUND - 1)
    const files = new Map<string, string[]>()
    const { measuredAs } = goal
    const add = (commit: string, { all, committedAt, guards, value, meanings }: Measured): void => {
      change((draft, round) => {
        const changedFiles = files.get(commit) ?? []
        const others = Object.keys(meanings ?? {}).filter(id => measuredAs?.meanings?.[id] !== undefined && measuredAs.meanings[id] !== meanings![id])
        const broken = guards?.find(guard => !guard.isKept)
        const one = draft.tries.find(tried => tried.commit === commit)
        const id = newThreadsId('val')
        draft.values.push({
          id, at: this.iso(), commit, value, measured, round: n,
          ...(committedAt ? { committedAt } : {}), ...(all ? { all } : {}), ...(guards ? { guards } : {}), ...(meanings ? { meanings } : {}),
          ...(one ? { threadId: one.threadId, ...(one.pr ? { pr: one.pr } : {}) } : {}),
          ...(changedFiles.length ? { not: { why: 'changed_measure' as const, files: changedFiles.slice(0, 20) } } : others.length ? { not: { why: 'changed_meaning' as const, numbers: namesOf(goal, others) } } : broken ? { not: { why: 'guard' as const, guard: broken.name } } : {}),
        })
        if (heads.includes(commit)) {
          round.value = id
          draft.goal.measuredAs ??= { commit, at: this.iso(), ...(meanings ? { meanings } : {}) }
          draft.goal.guards = draft.goal.guards.map(guard => ({ ...guard, from: guard.from ?? guards?.find(({ name }) => name === guard.name)?.value }))
        }
      })
      this.host.changed(workspaceId, project.config.id)
    }
    for (const commit of [...olders, ...heads]) if (measuredAs) files.set(commit, await changedMeasure(place.repoRoot, measuredAs.commit, commit, goal, place.subfolder))
    const wanted = { measure: goal.measure, runs: goal.runs, guards: goal.guards }
    const where = { ...place, goalId: goal.id }
    const measurer = this.host.measurer(workspaceId, project, goal.setBy?.id, goal, goal.timeZone)
    // The head first: without it the rest says nothing
    let problem: NotMeasured | undefined
    let isMeasured = false
    for (const commit of heads) {
      const before = known(commit)
      if (before) {
        change((_draft, round) => { round.value = before.id })
        isMeasured = true
        break
      }
      await measurer.at(where, wanted, [commit], signal, (at, result) => {
        if (result instanceof NotMeasured) return void (problem ??= result)
        add(at, result)
        isMeasured = true
      })
      if (isMeasured) break
    }
    if (!isMeasured) return problem ?? new NotMeasured('Nothing could be measured.')
    if (olders.length > 0) {
      await measurer.at(where, wanted, olders, signal, (commit, result) => {
        if (!(result instanceof NotMeasured)) add(commit, result)
        else this.host.log?.warn(`[threads] ${project.config.slug}: ${commit.slice(0, 8)} could not be measured for its goal: ${result.message}`)
      })
    }
    return undefined
  }

  /** What each merged piece of work brought, and what was taken back. */
  private async judge({ repoRoot, base }: Place, read: () => GoalFile, change: (how: (draft: GoalFile) => void) => GoalFile): Promise<void> {
    const file = read()
    const isOfCommit = !isOfTime(file.goal.measure)
    const values = file.values.filter(value => value.not?.why !== 'other_measure')
    const exact = (commit: string | undefined) => (isOfCommit && commit ? values.findLast(value => value.commit === commit) : undefined)
    /** The nearest one in time, where that commit itself has none: a source, or a check that did not run there. */
    const timeOf = (value: GoalValue): number => Date.parse(isOfCommit ? value.committedAt ?? value.at : value.at)
    const near = (at: number, side: 'before' | 'after') => [...values].sort((a, b) => timeOf(a) - timeOf(b))[side === 'before' ? 'findLast' : 'find'](value => (side === 'before' ? timeOf(value) < at : timeOf(value) >= at))
    const verdicts = file.tries.flatMap(one => {
      if (one.verdict || !one.commit) return []
      const mergedAt = Date.parse(one.mergedAt ?? one.at)
      const before = exact(one.base) ?? near(mergedAt, 'before')
      const after = exact(one.commit) ?? near(mergedAt, 'after')
      return before && after ? [{ threadId: one.threadId, ...verdictOf(file.goal, before, after) }] : []
    })
    const taken = await takenBackBy(repoRoot, base, file.tries.flatMap(({ commit, takenBack }) => (commit && !takenBack ? [commit] : [])))
    if (verdicts.length === 0 && taken.length === 0) return
    change(draft => {
      for (const { threadId, ...verdict } of verdicts) Object.assign(draft.tries.find(one => one.threadId === threadId)!, verdict, { knownAt: this.iso() })
      for (const one of draft.tries) if (one.commit && taken.includes(one.commit)) one.takenBack = true
    })
  }

  /** What the round found, and whether the work is over or waits. True: nobody has to be asked. */
  private stands(workspaceId: string, project: LoadedProject, n: number, file: GoalFile, change: (how: (draft: GoalFile, round: GoalRound) => void) => GoalFile): boolean {
    const { goal, rounds } = file
    const value = file.values.find(({ id }) => id === rounds.find(round => round.n === n)!.value)!
    const before = countedValues(file.values).filter(one => one.id !== value.id && one.round < n)
    const best = bestValue(goal, before)
    const isBetter = best ? !value.not && changeBetween(goal, best, value) === 'better' : undefined
    const since = rounds.findLast(round => round.n < n)?.at ?? goal.setAt
    const isAnythingKnown = file.tries.some(({ knownAt }) => knownAt && knownAt > since)
    const isWaiting = !isBetter && !isAnythingKnown && (file.tries.some(isOpenTry) || this.openCards(project, goal.id) > 0)
    const next = change((draft, round) => {
      if (isBetter !== undefined && !(isWaiting && !isBetter)) round.isBetter = isBetter
    })
    const why = outcomeNow(next, this.now())
    if (why) return this.over(workspaceId, project, n, why, change)
    const quiet = isWaiting ? 'waits' : this.allowance(project, next) <= 0 ? 'money' : undefined
    if (!quiet) return false
    const wasQuiet = rounds.findLast(round => round.n < n)?.quiet === quiet
    const done = change((_draft, round) => {
      round.quiet = quiet
      round.state = 'done'
      round.doneAt = this.iso()
    })
    // Said once, not each day
    if (!wasQuiet) this.say(workspaceId, project, done, quiet === 'waits' ? 'waiting' : 'money', { round: n })
    return true
  }

  /** The goal's work is over. True: nobody is asked for a last report, since nothing was tried or no money is left. */
  private over(workspaceId: string, project: LoadedProject, n: number, why: GoalEnd, change: (how: (draft: GoalFile, round: GoalRound) => void) => GoalFile): boolean {
    const hasReport = (file: GoalFile) => file.tries.length > 0 && this.allowance(project, file) > 0
    const file = change((draft, round) => {
      draft.goal.state = 'over'
      draft.goal.over = { why, at: this.iso() }
      draft.goal.version++
      if (hasReport(draft)) return
      round.state = 'done'
      round.doneAt = this.iso()
    })
    this.say(workspaceId, project, file, why === 'ended' ? 'ended' : why, { round: n })
    return !!file.rounds.find(round => round.n === n)?.doneAt
  }

  private notMeasured(workspaceId: string, project: LoadedProject, goalId: string, n: number, problem: string): void {
    const { workspaceRootPath: root, config } = project
    const why = `It could not be measured ${NOT_MEASURED_MAX} times in a row. Repair the measurement, then resume the goal.`
    let isAgain = false
    let isLast = false
    const file = updateGoal(root, config.slug, goalId, draft => {
      const round = draft.rounds.find(one => one.n === n)
      if (!round) return
      const last = draft.rounds.filter(one => one.n < n && one.n > draft.goal.stillSince).slice(-(NOT_MEASURED_MAX - 1))
      isAgain = last.at(-1)?.problem === problem.slice(0, 1_000)
      isLast = last.length === NOT_MEASURED_MAX - 1 && last.every(one => one.state === 'failed')
      Object.assign(round, { state: 'failed', doneAt: this.iso(), problem: problem.slice(0, 1_000) })
      if (isLast) Object.assign(draft.goal, { state: 'paused', pausedBecause: why, version: draft.goal.version + 1 })
    })
    if (!file) return
    if (!isAgain) this.say(workspaceId, project, file, 'not_measured', { round: n, why: problem.slice(0, 500) })
    if (isLast) this.say(workspaceId, project, file, 'paused', { round: n, why })
  }

  // ─── The coordinator ──────────────────────────────────────────────────────

  /** Suggestions for this goal that nobody has started or dismissed. */
  private openCards(project: LoadedProject, goalId: string): number {
    const chat = readProjectChat(project.workspaceRootPath, project.config.slug)
    const decisions = cardDecisions(chat)
    return chat.filter(entry => {
      if (entry.kind !== 'suggested_threads' || entry.goal?.id !== goalId) return false
      const status = suggestionsStatus(entry, decisions.get(entry.id) ?? [])
      return !status.dismissed && status.left.length > 0
    }).length
  }

  private hand(workspaceId: string, project: LoadedProject, goalId: string, n: number): void {
    const { workspaceRootPath: root, config } = project
    const file = updateGoal(root, config.slug, goalId, draft => {
      const round = draft.rounds.find(one => one.n === n)!
      round.state = 'asking'
      round.asked = (round.asked ?? 0) + 1
    })
    if (!file) return
    this.asked.add(`${goalId}/${n}`)
    const round = file.rounds.find(one => one.n === n)!
    this.host.ask(workspaceId, project, {
      goal: { id: goalId, round: n },
      text: goalRoundText({ file, round, spentUsd: this.spent(project, file), withoutPrice: this.isWithoutPrice(project, file), now: this.now(), startPolicy: projectThreadSettings(config).startPolicy }),
      ...(file.goal.setBy ? { by: file.goal.setBy.id } : {}),
    })
  }

  /** The program was stopped while the coordinator chose. When work began already, it is not asked for more: it would begin the same twice. */
  private askAgain(workspaceId: string, project: LoadedProject, file: GoalFile, round: GoalRound): void {
    this.sync(project)
    const now = readGoal(project.workspaceRootPath, project.config.slug)
    const hasWork = !!now?.tries.some(one => one.round === round.n) || readProjectChat(project.workspaceRootPath, project.config.slug).some(entry => entry.kind === 'suggested_threads' && entry.goal?.id === file.goal.id && entry.goal.round === round.n)
    if (!hasWork) return this.hand(workspaceId, project, file.goal.id, round.n)
    this.close(project, file.goal.id, round.n, { usd: 0, problem: 'The app was stopped while the coordinator wrote its report.' })
    this.host.changed(workspaceId, project.config.id)
    this.look(workspaceId, project.config.id)
  }

  private close(project: LoadedProject, goalId: string, n: number, what: { usd: number; report?: string; leftOut?: string[]; problem?: string }): GoalFile | null {
    return updateGoal(project.workspaceRootPath, project.config.slug, goalId, draft => {
      const round = draft.rounds.find(one => one.n === n)
      if (draft.week) draft.week.rounds += what.usd
      if (!round) return
      round.usd += what.usd
      if (what.report === undefined && what.problem === undefined) return
      Object.assign(round, { state: 'done', doneAt: this.iso() })
      if (what.report) round.report = what.report.slice(0, 4_000)
      if (what.leftOut?.length) round.leftOut = what.leftOut
      if (what.problem) round.problem = what.problem.slice(0, 1_000)
    })
  }

  /** What may be spent on the next turn of the coordinator for this goal, and until its end it counts as spent. */
  turnBegins(project: LoadedProject, goalId: string): number {
    const file = readGoalOf(project.workspaceRootPath, project.config.slug, goalId)
    if (!file) return 0
    const usd = this.allowance(project, this.weekOf(project, file))
    this.turns.set(goalId, { budgetUsd: usd, spentUsd: 0 })
    return usd
  }

  turnSpends(goalId: string, usd: number): void {
    const turn = this.turns.get(goalId)
    if (turn) turn.spentUsd = usd
  }

  /** A turn of the coordinator that was woken by the reports of the goal's threads: what it cost counts. */
  turnEnds(project: LoadedProject, goalId: string, usd: number): void {
    this.turns.delete(goalId)
    if (usd > 0) this.close(project, goalId, -1, { usd })
  }

  /** The coordinator's report of a round, as it goes into the chat: without what claims more than was measured. */
  answered(project: LoadedProject, { id, round: n }: GoalRef, reply: string, usd: number): { text: string; aboutGoal: { id: string; round: number; measured?: string; target?: string; leftOut?: string[] } } {
    this.turns.delete(id)
    this.asked.delete(`${id}/${n}`)
    const file = readGoalOf(project.workspaceRootPath, project.config.slug, id)
    if (!file) return { text: reply, aboutGoal: { id, round: n } }
    const { goal } = file
    const { text, leftOut } = honestReport(reply, file)
    this.close(project, id, n, { usd, report: text || ' ', leftOut })
    const value = file.values.find(one => one.id === file.rounds.find(round => round.n === n)?.value)
    const measured = value && withUnit(value.value, goal.unit)
    return {
      text: text || `Round ${n}: ${measured ? `measured ${measured}` : 'nothing was measured'}. The coordinator wrote no report.`,
      aboutGoal: { id, round: n, ...(measured ? { measured } : {}), target: `${goal.way === 'under' ? '<' : '>'} ${withUnit(goal.target, goal.unit)}`, ...(leftOut.length ? { leftOut } : {}) },
    }
  }

  /** The coordinator's turn for a round failed. It is asked again a little later, up to three times. True: it will be. */
  failed(workspaceId: string, project: LoadedProject, { id, round: n }: GoalRef, why: string, usd: number, isFinal = false): boolean {
    this.turns.delete(id)
    this.asked.delete(`${id}/${n}`)
    const file = this.close(project, id, n, { usd })
    const round = file?.rounds.find(one => one.n === n)
    if (!file || !round) return false
    const again = isFinal ? undefined : (this.host.askAgainMs ?? ASK_AGAIN_MS)[(round.asked ?? 1) - 1]
    if (again === undefined || this.allowance(project, file) <= 0) {
      this.close(project, id, n, { usd: 0, problem: why })
      this.look(workspaceId, project.config.id)
      return false
    }
    // Until then `look` finds it as one that nobody has
    this.asked.add(`${id}/${n}`)
    const key = `${workspaceId}/${project.config.id}/again`
    this.clock.clearTimeout(this.timers.get(key))
    this.timers.set(key, this.clock.setTimeout(() => {
      this.timers.delete(key)
      this.asked.delete(`${id}/${n}`)
      this.look(workspaceId, project.config.id)
    }, again))
    return true
  }

  /** Why the coordinator may not begin work for this goal now, or how much a new thread is given. */
  forNewThread(project: LoadedProject, { id, round }: GoalRef): ThreadGoal {
    if (!this.host.isOn()) throw new Error('Goals are switched off here: nothing is started for this one.')
    this.sync(project)
    const file = readGoal(project.workspaceRootPath, project.config.slug)
    if (!file || file.goal.id !== id || file.goal.state === 'over') throw new Error('This goal is over: nothing more is started for it.')
    if (file.goal.state === 'paused') throw new Error('The goal is paused: nothing is started for it until a person resumes it.')
    if (roomForWork(file) === 0) throw new Error('Two pieces of work for this goal are under way. Wait until one of them is merged and measured, or came to nothing.')
    const usd = this.allowance(project, file)
    if (usd <= 0) throw new Error("This week's money of the goal is used. It goes on by itself with the next week, or when a person gives it more.")
    return { id, round, usd, ...this.weekEnd(file) }
  }

  // ─── Money ────────────────────────────────────────────────────────────────

  private weekEnd = ({ goal }: Pick<GoalFile, 'goal'>): Pick<ThreadGoal, 'resetsAt' | 'timeZone'> => ({ resetsAt: new Date(weekAt(goal.timeZone, this.now()).endsAt).toISOString(), timeZone: goal.timeZone })

  private threadsOf(project: LoadedProject, goalId: string): ThreadRecord[] {
    return readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.filter(thread => thread.goal?.id === goalId)
  }

  /** The file with the week that it is now: what each thread cost before it began does not count. */
  private weekOf(project: LoadedProject, file: GoalFile): GoalFile {
    const { start } = weekAt(file.goal.timeZone, this.now())
    if (file.week?.start === start) return file
    const before = Object.fromEntries(this.threadsOf(project, file.goal.id).map(thread => [thread.id, this.host.spentUsd(thread)]))
    return updateGoal(project.workspaceRootPath, project.config.slug, file.goal.id, draft => { draft.week = { start, before, rounds: 0 } }) ?? file
  }

  private spent(project: LoadedProject, file: GoalFile): number {
    const threads = new Map(this.threadsOf(project, file.goal.id).map(thread => [thread.id, thread]))
    return spentInWeek(file, id => (threads.has(id) ? this.host.spentUsd(threads.get(id)!) : file.week?.before[id] ?? 0)) + (this.turns.get(file.goal.id)?.spentUsd ?? 0)
  }

  /** Something of this week was done with a model whose price is not known: its cost is missing in `spent`, and no money holds it. */
  private isWithoutPrice(project: LoadedProject, file: GoalFile): boolean {
    const since = weekAt(file.goal.timeZone, this.now()).endsAt - WEEK_MS
    const rounds = new Map(file.rounds.filter(({ at }) => Date.parse(at) >= since).map(round => [round.n, round]))
    if ([...rounds.values()].some(({ asked, report, usd }) => !!asked && !!report && usd === 0)) return true
    const ofThisWeek = new Set(file.tries.filter(one => isOpenTry(one) || rounds.has(one.round)).map(({ threadId }) => threadId))
    return this.threadsOf(project, file.goal.id).some(thread => ofThisWeek.has(thread.id) && this.host.isWithoutPrice?.(thread))
  }

  /** How much more a worker of the goal may spend now; null: the coordinator, or whoever begins. */
  private allowance(project: LoadedProject, file: GoalFile, threadId: string | null = null): number {
    const now = this.weekOf(project, file)
    const workers = new Map<string, GoalWorker>(this.threadsOf(project, file.goal.id).map(thread => {
      const state = threadState(thread)
      return [thread.id, { spentUsd: this.host.spentUsd(thread), budgetUsd: thread.goal!.usd, isAtWork: (state === 'working' && !waitsForBudget(thread)) || state === 'queued' }]
    }))
    const turn = this.turns.get(file.goal.id)
    if (turn) workers.set('coordinator', { ...turn, isAtWork: true })
    return Math.floor(moreFor(threadId, now, workers) * 10_000) / 10_000
  }

  /** A thread of the goal reached the end of what it was given: `usd` more, 0 when this week has nothing left; null: its goal is not known any more. */
  moneyFor(project: LoadedProject, thread: ThreadRecord): { usd: number; resetsAt: string; timeZone: string } | null {
    const file = thread.goal && readGoalOf(project.workspaceRootPath, project.config.slug, thread.goal.id)
    return file ? { usd: this.allowance(project, file, thread.id), ...this.weekEnd(file) } : null
  }

  /** What one step of a thread cost: so much is held back for each other thread that works. */
  stepSeen(project: LoadedProject, thread: ThreadRecord, usd: number): void {
    const file = thread.goal && readGoalOf(project.workspaceRootPath, project.config.slug, thread.goal.id)
    if (!file) return
    const cost = Math.min(usd, moneyPart(file.goal.weeklyUsd))
    if (cost > file.stepUsd * 1.05) updateGoal(project.workspaceRootPath, project.config.slug, file.goal.id, draft => { draft.stepUsd = cost })
    this.weekOf(project, file)
  }

  /** Threads that wait for the goal's money, and those on machines of their own, which are given more before they reach the end. */
  private give(workspaceId: string, project: LoadedProject, file: GoalFile): void {
    const waiting: string[] = []
    let isAnyShort = false
    for (const thread of this.threadsOf(project, file.goal.id)) {
      const isWaiting = isShort(thread)
      const isFar = onOwnMachine(thread)
      const left = thread.goal!.usd - this.host.spentUsd(thread)
      if (!isWaiting && !(isFar && threadState(thread) === 'working' && left < moneyPart(file.goal.weeklyUsd) / 2)) continue
      const usd = this.allowance(project, file, thread.id)
      if (usd <= 0) {
        isAnyShort ||= isFar
        continue
      }
      if (!isFar) waiting.push(thread.id)
      else this.host.giveMoney(workspaceId, project, thread.id, { ...thread.goal!, usd: Math.max(thread.goal!.usd, this.host.spentUsd(thread)) + usd, ...this.weekEnd(file) })
    }
    if (waiting.length > 0) this.host.moneyCame(workspaceId, project, waiting)
    // Those here have a timer of their own
    const key = `${workspaceId}/${project.config.id}/week`
    this.clock.clearTimeout(this.timers.get(key))
    this.timers.delete(key)
    if (isAnyShort) this.timers.set(key, this.clock.setTimeout(() => this.changed(workspaceId, project.config.id), Math.max(1_000, Date.parse(this.weekEnd(file).resetsAt) - this.now() + 1_000)))
  }

  // ─── What the threads came to ─────────────────────────────────────────────

  /** The threads of the workstream changed. A burst of changes is one look. */
  changed(workspaceId: string, projectId: string): void {
    const key = `${workspaceId}/${projectId}`
    if (this.isStopped || this.settling.has(key) || !this.host.isOn()) return
    this.settling.set(key, this.clock.setTimeout(() => {
      this.settling.delete(key)
      try {
        const project = this.host.resolve(workspaceId, projectId)
        const file = readGoal(project.workspaceRootPath, project.config.slug)
        if (!file || this.isHeld(project)) return
        const isNew = this.sync(project)
        this.give(workspaceId, project, readGoal(project.workspaceRootPath, project.config.slug) ?? file)
        if (isNew) this.host.changed(workspaceId, projectId)
      } catch (error) {
        this.host.log?.warn(`[threads] the goal of ${projectId} was not looked at: ${message(error)}`)
      }
    }, this.host.settleMs ?? SETTLE_MS))
  }

  /** Brings what was tried in line with the threads. True: something is new. */
  private sync(project: LoadedProject): boolean {
    const { workspaceRootPath: root, config } = project
    const file = readGoal(root, config.slug)
    if (!file) return false
    const threads = this.threadsOf(project, file.goal.id)
    const tries = structuredClone(file.tries)
    for (const thread of threads) {
      if (!tries.some(one => one.threadId === thread.id)) tries.push({ threadId: thread.id, title: thread.title, round: thread.goal!.round, at: thread.createdAt, state: 'works' })
    }
    for (const one of tries) {
      if (one.verdict) continue
      const thread = threads.find(({ id }) => id === one.threadId)
      const state = one.commit ? 'merged' : workState(thread)
      if (thread) one.title = thread.title
      if (thread?.pr) one.pr = { number: thread.pr.number, url: thread.pr.url }
      if (state === one.state) continue
      one.state = state
      one.knownAt = state === 'none' ? this.iso() : undefined
    }
    if (JSON.stringify(tries) === JSON.stringify(file.tries)) return false
    updateGoal(root, config.slug, file.goal.id, draft => { draft.tries = tries })
    return true
  }

  // ─── The chat ─────────────────────────────────────────────────────────────

  private say(workspaceId: string, project: LoadedProject, file: GoalFile, what: News, also: { by?: string; why?: string; round?: number } = {}): void {
    const { goal } = file
    const last = lastValue(file)
    const value = last && withUnit(last.value, goal.unit)
    const target = `${goal.way} ${withUnit(goal.target, goal.unit)}`
    const who = also.by || 'Somebody'
    const detail = {
      set: `${who} set a goal: ${goal.title} (${target}).`,
      changed: `${who} changed the goal: ${goal.title} (${target}).`,
      paused: also.why ? `The goal is paused. ${also.why}` : `${who} paused the goal.`,
      resumed: `${who} let the work on the goal go on.`,
      ended: `${who} ended the goal.`,
      reached: `The goal is reached: ${value}, ${target}.`,
      no_change: `The work on the goal ended: three rounds in a row brought no better value. It is at ${value}; the goal is ${target}.`,
      until: `The work on the goal ended: its last day is over. It is at ${value ?? 'no value'}; the goal is ${target}.`,
      money: "This week's money of the goal is used. The work goes on by itself with the next week.",
      waiting: 'Nothing of the work for the goal was merged since the last round. No new work is begun until then.',
      not_measured: `The goal could not be measured. ${also.why ?? ''}`.trim(),
      counted: `${who} takes the measurement as it is now. The values count from now on.`,
    }[what]
    appendProjectChatEntry(project.workspaceRootPath, project.config.slug, {
      id: newThreadsId('msg'), at: this.iso(), kind: 'event', event: 'goal', detail,
      goal: { id: goal.id, what, title: goal.title, target, ...(value ? { value } : {}), ...also, ...(asksTheMap(goal) ? { ofMap: true as const } : {}) },
    })
    this.host.changed(workspaceId, project.config.id)
    // One that is measured another way now is told too: a number may have measured it before
    if (asksTheMap(goal) || what === 'changed') this.tells(project, goal)
  }

  // ─── The pages of its numbers (#2470) ─────────────────────────────────────

  private tells(project: LoadedProject, goal: Goal, isGone = false): void {
    const stands = goalStands(project, goal)
    this.host.stands?.(isGone ? { ...stands, now: null } : stands)
  }

  /** These workstreams were saved: one can have another name now, or be archived or not. */
  saved(workspaceId: string, projectIds: readonly string[]): void {
    if (this.host.stands && this.host.isOn()) for (const id of projectIds) this.ofNumbers(workspaceId, id, (project, goal) => {
      const now = JSON.stringify(goalStands(project, goal))
      if (this.lastTold.get(id) !== now) this.tells(project, goal)
      this.lastTold.set(id, now)
    })
  }

  /** The workstream is deleted in a moment, and its goal with it. */
  gone(workspaceId: string, projectId: string): void {
    this.ofNumbers(workspaceId, projectId, (project, goal) => { this.tells(project, goal, true); this.lastTold.delete(projectId) })
  }

  private ofNumbers(workspaceId: string, projectId: string, does: (project: LoadedProject, goal: Goal) => void): void {
    try {
      const project = this.host.resolve(workspaceId, projectId)
      const file = readGoal(project.workspaceRootPath, project.config.slug)
      if (file && file.goal.state !== 'over' && asksTheMap(file.goal)) does(project, file.goal)
    } catch (error) {
      this.host.log?.warn(`[threads] the page of a number was not told of the goal of ${projectId}: ${message(error)}`)
    }
  }
}
