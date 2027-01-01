/**
 * AUT-8 (#2355): workstreams that live in a channel of a chat program (docs/cloud/workstreams-in-chat.md). The platform says which ones do, and in which
 * channels; it hands over what people write there, and hears of what the workstream comes to.
 *
 * - `call` (`threads:outsideWorkstream`): the platform has checked that the person may do so in the app. Their words go through the rules for messages like
 *   those of the project chat, with their name; a pause is that of the app. The same `key` again changes nothing.
 * - `changed` runs from `ThreadsService.changed`, which every change of a workstream passes. It looks a moment later, once for all that happened meanwhile.
 *   What it told of the chat is kept in the threads index (`channelSeen`), so that a restart tells nothing twice and forgets nothing; the threads and how
 *   the workstream stands are told again after a restart, and the platform sees that it knows them.
 *
 * A workstream that lives nowhere costs one look at its index for each change.
 */
import {
  appendProjectChatEntry, readProjectChat, readThreadsIndex, updateThreadsIndex,
} from '@nexgile/shared/threads'
import { workstreamChat } from '@nexgile/shared/message-rules/in-force'
import { cardDecisions } from '@nexgile/shared/threads/cards'
import type { OutsideFile } from '@nexgile/shared/threads/outside'
import { outsideAsks } from '@nexgile/shared/threads/outside-asks'
import {
  goalNow, readWorkstreamCall, saidOutside, WORKSTREAM_GOAL_NEWS, workstreamCard, workstreamThreadKey, workstreamThreadNow,
  type WorkstreamAnswer, type WorkstreamCall, type WorkstreamNews, type WorkstreamNow, type WorkstreamRefusal, type WorkstreamThreadNow,
} from '@nexgile/shared/threads/outside-workstream'
import { getProjectThreadsPath, newThreadsId } from '@nexgile/shared/threads/storage'
import type { ProjectChatEntry, ThreadsIndex } from '@nexgile/shared/threads/types'
import { loadProjectById, loadWorkspaceProjects, type LoadedProject } from '@nexgile/shared/projects'
import { withOutsideFiles } from '@nexgile/shared/threads/outside'
import { isRuledOut, lookAtWords } from '../message-rules/words'
import { savePastedFile } from './attached-files'
import type { ProjectCoordinator } from './coordinator'
import { readGoal } from './goal-store'
import { isNeverCovered } from './outside'
import { ThreadEvents, type ThreadTelling } from './outside-events'
import { ThreadTakesNoWords, type ThreadRunner } from './runner'
import type { WorkItemEventTimers } from './work-item-events'

export interface WorkstreamTold {
  workspaceId: string
  projectId: string
  news: WorkstreamNews
}

/** What happens within this time is looked at once. */
export const CHANNEL_LOOK_MS = 300
/** How often the cost alone is told. */
export const CHANNEL_COST_MS = 5 * 60_000
/** Presses that are remembered, for whoever did not hear that one was taken. */
const KEYS_KEPT = 500
const THREADS: ThreadTelling<WorkstreamThreadNow> = { changeOf: workstreamThreadNow, keyOf: workstreamThreadKey, tellsCost: false }

export interface ChannelWorkstreamsDeps {
  root(workspaceId: string): string
  threadsOn(): boolean
  switchedOff(): boolean
  coordinator(): Pick<ProjectCoordinator, 'postMessage' | 'press'>
  runner(): Pick<ThreadRunner, 'sendFromPerson' | 'spentUsdOf' | 'isWithoutPrice'>
  pause(workspaceId: string, projectId: string): Promise<void>
  resume(workspaceId: string, projectId: string): Promise<void>
  /** What all of the workstream cost so far, in USD; null while nobody knows. */
  spentUsd(workspaceId: string, project: LoadedProject): Promise<number | null>
  /** Absent: nobody takes news here (the desktop). */
  tell(told: WorkstreamTold): void
  changed(workspaceId: string, projectId: string): void
  timers: WorkItemEventTimers
  log?: { info(message: string): void; warn(message: string): void }
}

interface Watched {
  timer?: unknown
  /** What was told last of how it stands. */
  now?: { key: string; at: number; spentUsd: number }
  looks: Promise<void>
}

export class ChannelWorkstreams {
  private readonly watched = new Map<string, Watched>()
  private readonly threads: ThreadEvents<WorkstreamThreadNow>
  /** Keys of the calls that changed something, the oldest first. */
  private readonly keys = new Set<string>()
  private isDisposed = false

  constructor(private readonly deps: ChannelWorkstreamsDeps) {
    this.threads = new ThreadEvents<WorkstreamThreadNow>(
      {
        project: (workspaceId, projectId) => {
          const project = this.find(workspaceId, projectId)
          return project ? { root: project.workspaceRootPath, slug: project.config.slug } : null
        },
        emit: ({ workspaceId, change }) => {
          // the platform's id of the project goes with every event: here it is found again by the thread
          const projectId = this.projectOf.get(change.threadId)
          if (projectId) this.deps.tell({ workspaceId, projectId, news: { kind: 'thread', thread: change } })
        },
        timers: deps.timers,
        ...(deps.log ? { log: deps.log } : {}),
      },
      {
        ...THREADS,
        changeOf: (project, thread, at) => {
          const change = workstreamThreadNow(project, thread, at)
          if (!change) return null
          this.projectOf.set(change.threadId, project.id)
          // the record of a thread without a budget does not say what it spent
          const { withoutPrice: _known, ...now } = change
          const runner = deps.runner()
          return { ...now, spentUsd: inUsd(runner.spentUsdOf(thread)), ...(runner.isWithoutPrice(thread) ? { withoutPrice: true as const } : {}) }
        },
      },
    )
  }
  private readonly projectOf = new Map<string, string>()

  dispose(): void {
    this.isDisposed = true
    for (const { timer } of this.watched.values()) if (timer !== undefined) this.deps.timers.clearTimeout(timer)
    this.watched.clear()
    this.threads.dispose()
  }

  // ─── What people do there ─────────────────────────────────────────────────

  async call(workspaceId: string, raw: unknown): Promise<WorkstreamAnswer> {
    const read = readWorkstreamCall(raw)
    if ('problem' in read) return this.refuse('invalid_input', `The workstream cannot take this. ${read.problem}`)
    const { call } = read
    if (this.deps.switchedOff() || !this.deps.threadsOn()) return this.refuse('feature_disabled', 'Work from outside the app is switched off here.')
    if (call.do === 'list') return { ok: true, do: 'list', workstreams: this.listed(workspaceId) }
    const project = this.find(workspaceId, call.projectId)
    if (!project) return this.refuse('workstream_gone', 'The workstream is no longer in the workspace.')
    if (call.do === 'lives') return { ok: true, do: 'lives', now: await this.lives(workspaceId, project, call) }
    const index = readThreadsIndex(project.workspaceRootPath, project.config.slug)
    if (call.do === 'asks') {
      const thread = index.threads.find((one) => one.id === call.threadId)
      return thread ? { ok: true, do: 'asks', asks: outsideAsks(thread.asks ?? [], isNeverCovered) } : this.refuse('thread_gone', 'The thread is no longer in the workstream.')
    }
    if (project.config.archivedAt) return this.refuse('archived', `"${project.config.name}" is archived.`)
    const key = `${workspaceId}/${call.projectId}/${call.key}`
    if (this.keys.has(key)) return { ok: true, do: call.do, again: true }
    // whoever goes on lets it go on; everything else waits for that, as in the app
    if (index.paused && call.do !== 'pause') return this.refuse('paused', `"${project.config.name}" is paused.`)
    try {
      const answer = await this.act(workspaceId, project, index, call)
      if (answer.ok) this.keep(key)
      this.deps.log?.info(`[threads] ${project.config.slug}: ${call.do} from ${call.door}: ${answer.ok ? 'taken' : answer.code}`)
      return answer
    } catch (error) {
      if (error instanceof ThreadTakesNoWords) return this.refuse(error.code === 'thread_gone' ? 'thread_gone' : error.code === 'paused' ? 'paused' : 'takes_no_words', error.message)
      if (isRuledOut(error)) return this.refuse('message_rules', error.message)
      throw error
    }
  }

  private async act(workspaceId: string, project: LoadedProject, index: ThreadsIndex, call: Extract<WorkstreamCall, { key: string }>): Promise<WorkstreamAnswer> {
    const { id } = project.config
    const root = project.workspaceRootPath
    const from = [`person:${call.person.id}`, `door:${call.door}`]
    switch (call.do) {
      case 'say': {
        if (!index.channelHomes?.some((home) => home.id === call.home)) return this.refuse('workstream_gone', 'The workstream does not live in this channel.')
        if (readProjectChat(root, project.config.slug).some((entry) => entry.kind === 'user_message' && entry.channel?.key === call.key)) return { ok: true, do: 'say', again: true }
        const words = await lookAtWords([call.text, call.before ?? ''], { chat: workstreamChat(id), work: from })
        const [text = '', before = ''] = words.texts
        const files = this.saved(project, call.files)
        this.deps.coordinator().postMessage(workspaceId, id, text, files, undefined, call.person, {
          ...words, channel: { key: call.key, home: call.home, conversation: call.conversation, room: call.room, ...(before ? { before } : {}) },
        })
        return { ok: true, do: 'say' }
      }
      case 'tell': {
        const thread = index.threads.find((one) => one.id === call.threadId)
        if (!thread) return this.refuse('thread_gone', 'The thread is no longer in the workstream.')
        if (thread.channelTaken?.includes(call.key)) return { ok: true, do: 'tell', again: true }
        await this.deps.runner().sendFromPerson(workspaceId, id, thread.id, withOutsideFiles(call.text, this.saved(project, call.files)), { author: call.person, outside: { door: call.door, id: call.key, from: call.room } })
        return { ok: true, do: 'tell' }
      }
      case 'card': {
        const card = readProjectChat(root, project.config.slug).find((entry) => entry.id === call.cardId)
        const action = card?.kind === 'suggested_threads' && call.press === 'start' ? { action: 'start_all' as const }
          : card?.kind === 'plan_card' && call.press === 'start' ? { action: 'start_plan' as const }
          : card?.kind === 'decision_card' && call.press === 'choose' && call.option !== undefined && call.option < card.options.length ? { action: 'choose' as const, option: call.option }
          : (card?.kind === 'suggested_threads' || card?.kind === 'plan_card' || card?.kind === 'decision_card') && call.press === 'dismiss' ? { action: 'dismiss' as const }
          : null
        if (!card || !action) return this.refuse('over', 'Nothing waits there any more.')
        const shown = workstreamCard(card, cardDecisions(readProjectChat(root, project.config.slug)).get(card.id) ?? [])
        if (!shown || shown.done) return this.refuse('over', 'Somebody answered this already.')
        await this.deps.coordinator().press(workspaceId, id, card.id, action, from)
        return { ok: true, do: 'card' }
      }
      case 'pause': {
        if (!!index.paused === call.on) return { ok: true, do: 'pause', again: true }
        await (call.on ? this.deps.pause(workspaceId, id) : this.deps.resume(workspaceId, id))
        return { ok: true, do: 'pause' }
      }
    }
  }

  private listed(workspaceId: string): Extract<WorkstreamAnswer, { do: 'list' }>['workstreams'] {
    return loadWorkspaceProjects(this.deps.root(workspaceId))
      .filter(({ config }) => !config.archivedAt)
      .map(({ workspaceRootPath: root, config }) => {
        const goal = this.goalOf(root, config.slug)
        return { projectId: config.id, slug: config.slug, name: config.name, ...(goal && goal.goal.state !== 'over' ? { goal: goal.goal.title } : {}) }
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** Where it lives from now on, and what was reported there: the coordinator reads the reports in its chat, because people answer them. */
  private async lives(workspaceId: string, project: LoadedProject, { homes }: Extract<WorkstreamCall, { do: 'lives' }>): Promise<WorkstreamNow> {
    const { workspaceRootPath: root, config } = project
    const chat = readProjectChat(root, config.slug)
    const known = new Set(chat.flatMap((entry) => (entry.kind === 'event' && entry.channel ? [entry.channel.report] : [])))
    const isNew = !readThreadsIndex(root, config.slug).channelHomes?.length
    updateThreadsIndex(root, config.slug, (next) => {
      next.channelHomes = homes.length > 0 ? homes.map(({ id, room }) => ({ id, room })) : undefined
      // what was said before it lived there is no news
      if (homes.length === 0) next.channelSeen = undefined
      else if (isNew) next.channelSeen = chat.at(-1)?.id
    })
    for (const { id, room, report } of homes) {
      if (!report || known.has(report.id)) continue
      appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at: new Date(this.deps.timers.now()).toISOString(), kind: 'event', event: 'channel_report', detail: report.text, channel: { home: id, report: report.id, room, at: report.at } })
    }
    this.deps.changed(workspaceId, config.id)
    const now = await this.nowOf(workspaceId, project)
    // whoever asked has it, so it is no news
    if (homes.length > 0) this.watch(workspaceId, config.id).now = { key: keyOf(now), at: this.deps.timers.now(), spentUsd: now.spentUsd }
    return now
  }

  private saved(project: LoadedProject, files: readonly OutsideFile[] = []): string[] {
    return files.map((file) => savePastedFile(getProjectThreadsPath(project.workspaceRootPath, project.config.slug), file.name, file.data))
  }

  private keep(key: string): void {
    if (this.keys.size >= KEYS_KEPT) this.keys.delete(this.keys.keys().next().value!)
    this.keys.add(key)
  }

  // ─── What it tells ────────────────────────────────────────────────────────

  changed(workspaceId: string, projectId: string): void {
    if (this.isDisposed) return
    const watched = this.watched.get(`${workspaceId}/${projectId}`)
    if (watched?.timer !== undefined) return
    const project = this.find(workspaceId, projectId)
    if (!project || !this.homesOf(project).length) return
    const entry = this.watch(workspaceId, projectId)
    entry.timer = this.deps.timers.setTimeout(() => {
      entry.timer = undefined
      entry.looks = entry.looks.then(() => this.look(workspaceId, projectId, entry)).catch((error: unknown) => {
        this.deps.log?.warn(`[threads] the news of ${projectId} was not told: ${error instanceof Error ? error.message : String(error)}`)
      })
    }, CHANNEL_LOOK_MS)
  }

  /** What the coordinator read and had nothing to say to. */
  hasNothingToSay(workspaceId: string, projectId: string, entry: Extract<ProjectChatEntry, { kind: 'user_message' }>): void {
    if (entry.channel) this.deps.tell({ workspaceId, projectId, news: { kind: 'silent', id: entry.id, conversation: entry.channel.conversation, why: 'nothing' } })
  }

  /** Resolves when what happened so far was told (tests). */
  async idle(workspaceId: string, projectId: string): Promise<void> {
    await this.watched.get(`${workspaceId}/${projectId}`)?.looks
  }

  private watch(workspaceId: string, projectId: string): Watched {
    const key = `${workspaceId}/${projectId}`
    const known = this.watched.get(key) ?? { looks: Promise.resolve() }
    this.watched.set(key, known)
    return known
  }

  private async look(workspaceId: string, projectId: string, watched: Watched): Promise<void> {
    const project = this.find(workspaceId, projectId)
    if (!project || this.isDisposed || !this.homesOf(project).length) return
    this.tellChat(workspaceId, project)
    this.threads.changed(workspaceId, projectId)
    const now = await this.nowOf(workspaceId, project)
    const key = keyOf(now)
    const at = this.deps.timers.now()
    const { now: before } = watched
    if (before?.key === key && (now.spentUsd === before.spentUsd || at - before.at < CHANNEL_COST_MS)) return
    watched.now = { key, at, spentUsd: now.spentUsd }
    this.deps.tell({ workspaceId, projectId, news: { kind: 'now', now } })
  }

  private tellChat(workspaceId: string, { workspaceRootPath: root, config }: LoadedProject): void {
    const chat = readProjectChat(root, config.slug)
    const last = chat.at(-1)?.id
    const seen = readThreadsIndex(root, config.slug).channelSeen
    if (last === undefined || last === seen) return
    // an entry that is not there any more: what comes from now on is news
    const from = seen === undefined ? 0 : chat.findIndex((entry) => entry.id === seen) + 1 || chat.length
    const decisions = cardDecisions(chat)
    for (const entry of chat.slice(from)) for (const news of newsOf(entry, chat, decisions)) this.deps.tell({ workspaceId, projectId: config.id, news })
    updateThreadsIndex(root, config.slug, (next) => { next.channelSeen = last })
  }

  private async nowOf(workspaceId: string, project: LoadedProject): Promise<WorkstreamNow> {
    const { workspaceRootPath: root, config } = project
    const index = readThreadsIndex(root, config.slug)
    const goal = this.goalOf(root, config.slug)
    const reports = new Map(readProjectChat(root, config.slug).flatMap((entry) => (entry.kind === 'event' && entry.channel ? [[entry.channel.home, entry.channel.report] as const] : [])))
    return {
      projectId: config.id,
      slug: config.slug,
      name: config.name,
      isPaused: !!index.paused,
      isArchived: !!config.archivedAt,
      goal: goal && goalNow(goal),
      spentUsd: inUsd((await this.deps.spentUsd(workspaceId, project).catch(() => null)) ?? 0),
      homes: (index.channelHomes ?? []).map(({ id }) => ({ id, ...(reports.has(id) ? { report: reports.get(id)! } : {}) })),
    }
  }

  // ─── Small things ─────────────────────────────────────────────────────────

  private homesOf({ workspaceRootPath: root, config }: LoadedProject): NonNullable<ThreadsIndex['channelHomes']> {
    try {
      return readThreadsIndex(root, config.slug).channelHomes ?? []
    } catch {
      return [] // its threads cannot be read, which its page says
    }
  }
  private goalOf(root: string, slug: string): ReturnType<typeof readGoal> {
    try {
      return readGoal(root, slug)
    } catch {
      return null
    }
  }
  private find(workspaceId: string, projectId: string): LoadedProject | null {
    return loadProjectById(this.deps.root(workspaceId), projectId)
  }
  private refuse(code: WorkstreamRefusal, message: string): { ok: false; code: WorkstreamRefusal; message: string } {
    this.deps.log?.info(`[threads] a call for a workstream in a channel was refused: ${code}`)
    return { ok: false, code, message }
  }
}

const inUsd = (amount: number): number => Math.round(amount * 10_000) / 10_000
/** Everything but the cost. */
const keyOf = ({ spentUsd: _spentUsd, ...now }: WorkstreamNow): string => JSON.stringify(now)

/** What a new entry of the project chat is for the channels in which the workstream lives. */
function newsOf(entry: ProjectChatEntry, chat: readonly ProjectChatEntry[], decisions: ReturnType<typeof cardDecisions>): WorkstreamNews[] {
  /** The conversation of the message that something answers; `app`: it was written in the app, and what answers it stays there. */
  const conversationOf = (replyTo: string | undefined): string | 'app' | undefined => {
    const asked = replyTo === undefined ? undefined : chat.find((one) => one.id === replyTo)
    return asked === undefined ? undefined : asked.kind === 'user_message' && asked.channel ? asked.channel.conversation : 'app'
  }
  const card = (of: ProjectChatEntry): WorkstreamNews[] => {
    const shown = workstreamCard(of, decisions.get(of.id) ?? [])
    const conversation = 'replyTo' in of ? conversationOf(of.replyTo) : undefined
    return !shown || conversation === 'app' ? [] : [{ kind: 'card', card: shown, ...(conversation ? { conversation } : {}) }]
  }
  switch (entry.kind) {
    case 'coordinator_message': {
      const conversation = conversationOf(entry.replyTo)
      return conversation && conversation !== 'app' ? [{ kind: 'said', id: entry.id, conversation, ...saidOutside(entry.text) }] : []
    }
    case 'decision': {
      const of = chat.find((one) => one.id === entry.cardId)
      return of ? card(of) : []
    }
    case 'event': {
      if (entry.event === 'goal') {
        const { goal } = entry
        const what = WORKSTREAM_GOAL_NEWS.find((one) => one === goal?.what)
        // a value of the company map, and why there is none, is only for people who may ask for it (#2470).
        // what a person did in the app is no news for a channel: only that the app paused it by itself
        return goal && what && (what !== 'paused' || goal.why) ? [{ kind: 'goal', id: entry.id, what, title: goal.title ?? '', ...(goal.target ? { target: goal.target } : {}), ...(!goal.ofMap && { ...(goal.value ? { value: goal.value } : {}), ...(goal.why ? { why: goal.why } : {}) }) }] : []
      }
      const why = entry.event === 'coordinator_failed' ? 'failed' : entry.event === 'coordinator_stopped' ? 'stopped' : entry.event === 'budget_end' ? 'budget' : null
      const conversation = why && conversationOf(entry.replyTo)
      return why && conversation && conversation !== 'app' ? [{ kind: 'silent', id: entry.id, conversation, why, ...(entry.budgetEnd ? { until: entry.budgetEnd.resetsAt } : {}) }] : []
    }
    default:
      return card(entry)
  }
}
