/**
 * Ending the agent processes of chats that nobody works in, when the runner's memory gets short.
 *
 * A chat keeps its agent's process, and its tool servers, after an answer, so that the next message starts at once.
 * That is 150 to 200 MB for each chat, and nothing ended them: in a workspace of 2 GiB the ninth or tenth chat of a
 * day took the last memory, and the kernel then ended the agent that was working. Now the chats that have been idle
 * the longest give their memory back first. Their next message starts the process again and goes on with the
 * conversation, as after a restart of the workspace. The build of a code graph asks for their memory as well.
 *
 * Threads and chats that are begun one after the other within seconds end sooner than that: nine agents that had just answered, and none
 * of them idle for long, took a workspace of 2 GiB, and the kernel ended the command of the next one. So before an agent starts, and
 * while the memory runs out, a chat counts as idle three seconds after its answer, and agents that start in the same moment each ask for room.
 *
 * Only a runner knows how much memory it has left (its cgroup's limit). On a person's computer, where the app stays open for days, time decides
 * instead (`restIdleAgents`): nothing ended these programs there, and the thirty chats of a day held more than 4 GB until the app was closed.
 *
 * Where every chat works, nothing can be ended. A message then waits up to two minutes until one of them is through, and its chat says so
 * (`makeRoomForAgent`): ten messages in the same second took a workspace of 2 GiB, and the kernel ended the work of two people.
 * The answers and jobs of a project's agent wait for room too (`bookTurn`):
 * a team that asks at the same time, or ten automations of one event, took the memory of a runner of 2 GiB, and the
 * kernel ended answers that were half written. A job leaves the room of one answer free: nobody sits in front of a job, and the four
 * that look over the pages of an answer took the last of it, so that the person's next question waited until they were through.
 *
 * Work that goes on by itself in many chats at the same moment, because their person signed in at the source for which all of them waited,
 * begins in a line (`whenThereIsRoom`): sixty that began together left a runner of 2 GiB no processes and no memory, and for some seconds
 * it opened no terminal and no page.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of SessionManager methods.
 */
import { setTimeout as pause } from 'node:timers/promises'
import { cgroupFreeMb } from '../../services/code-graph/limits.ts'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** The least that ending one chat's process gives back (measured with DeepSeek and one small tool server: 170 MB). */
export const IDLE_AGENT_MB = 150
/** So much is free before a chat works: its process, its tool servers and a command that it runs. */
export const ROOM_FOR_TURN_MB = 400
/** So much stays free while the agents, the terminals and the dev servers work (`watchIdleAgents`). */
export const ROOM_WHILE_WORKING_MB = 200
/** After an answer the same process still suggests the next message, a title or a skill. */
export const AGENT_SETTLE_MS = 20_000
/** The same where somebody else's work would end for want of memory: a suggestion is worth less than that. */
export const AGENT_SETTLE_WHEN_SHORT_MS = 3_000
const WATCH_MS = 5_000
/** What a turn takes once its process and its tool servers run: the kernel does not count it in their first seconds. */
export const TURN_MB = 200
/** After this long the memory of a turn that began counts as used. */
export const BOOKED_MS = 10_000
/** So long a message waits for the work of other chats, then it starts beside them, and the next one that waited so long when this one's memory counts. */
export const WAIT_FOR_ROOM_MS = 120_000

export interface ReleaseIdleAgentsOptions {
  /** So much memory is wanted, in MB. */
  roomMb: number
  /** The chat that wants it: it keeps its own process. */
  keep?: string
  /** So long after its last word a chat counts as one that nobody works in. */
  settleMs?: number
  /** What is free now, in MB; null where no limit is known, and then nothing is ended. */
  freeMb?: () => number | null
  now?: number
}

/** Chats whose agent is about to be gone: nobody ends it a second time, and the memory that it gives back is counted once. */
const ending = new WeakMap<ManagedSession, Promise<unknown>>()
/** Somebody writes in a chat in the second in which its agent ends: their turn gets a new one, and not the one that is as good as gone. */
export const idleAgentEnded = async (managed: ManagedSession): Promise<void> => void await ending.get(managed)

/** When something last happened in a chat. */
function lastUsedAt(managed: ManagedSession): number {
  return Math.max(managed.lastMessageAt, managed.messages.at(-1)?.timestamp ?? 0)
}

/** No turn, no waiting message, no work in the background, and so long no word. */
function nobodyWorksIn(managed: ManagedSession, now: number, settleMs: number): boolean {
  if (ending.has(managed) || managed.isProcessing || managed.messageQueue.length > 0 || managed.pendingHandoffSummary) return false
  for (const task of managed.backgroundTaskRegistry.values()) if (task.status === 'running') return false
  return now - lastUsedAt(managed) >= settleMs
}

/** Whether a chat's process can end without anybody missing it. */
export function agentIsIdle(managed: ManagedSession, now = Date.now(), settleMs = AGENT_SETTLE_MS): boolean {
  // Between two turns a Claude chat's program still counts as processing, so the backend is asked for its process
  if (!managed.agent || (managed.agent.hasIdleProcess ? !managed.agent.hasIdleProcess() : managed.agent.isProcessing())) return false
  return nobodyWorksIn(managed, now, settleMs)
}

/** What ends for a chat: until it is gone, nothing ends it again and its next turn waits. */
async function endOnce<T>(managed: ManagedSession, ends: Promise<T>): Promise<T> {
  ending.set(managed, ends.catch(() => {}))
  try {
    return await ends
  } finally {
    ending.delete(managed)
  }
}

/** Ends idle chats' processes, the longest idle first, until `roomMb` should be free. Returns the chats it did that to. */
export async function releaseIdleAgents(this: SessionManager, options: ReleaseIdleAgentsOptions): Promise<string[]> {
  const free = (options.freeMb ?? cgroupFreeMb)()
  if (free === null || free >= options.roomMb) return []
  const now = options.now ?? Date.now()
  // The kernel counts the memory as free some moments after a process ended, so the number to end is worked out here
  const wanted = Math.ceil((options.roomMb - free) / IDLE_AGENT_MB) - [...this.sessions.values()].filter(managed => ending.has(managed)).length
  const idle = [...this.sessions.values()]
    .filter(managed => managed.id !== options.keep && agentIsIdle(managed, now, options.settleMs))
    .sort((a, b) => lastUsedAt(a) - lastUsedAt(b))
    .slice(0, Math.max(0, wanted))
  const released = await Promise.all(idle.map(async managed => (await endOnce(managed, this.releaseSessionAgent(managed.id, 'memory is short'))) ? managed.id : null))
  const ids = released.filter((id): id is string => id !== null)
  if (ids.length > 0) sessionLog.info(`Ended the idle agents of ${ids.length} chats: ${Math.round(free)} MB were free, ${options.roomMb} MB are wanted`)
  return ids
}

/** On a person's computer, a chat's program ends when so long nothing happened in the chat. */
export const REST_AFTER_MS = 30 * 60_000
/** So many idle chats keep their program until then: the ones somebody goes back and forth between. */
export const AGENTS_KEPT_READY = 4
/** Every other one ends this long after the chat's last word. */
export const REST_AFTER_WHEN_MANY_MS = 5 * 60_000
/** A chat's tool servers hold more than a program does, such as a browser that is signed in somewhere. They end when nobody came back for half a day's work. */
export const SERVERS_REST_AFTER_MS = 4 * 60 * 60_000
const REST_WATCH_MS = 60_000

/**
 * Ends what runs for chats that nobody came back to: the agent's program first, and after hours the programs of its tool servers. Unlike
 * `releaseIdleAgents` the agent itself stays, and with it what the person allowed for this chat and its hooks: the next message starts the
 * programs again and goes on with the conversation. Nothing happens where a limit is known: there `releaseIdleAgents` decides. Returns the chats whose program it ended.
 */
export async function restIdleAgents(this: SessionManager, { freeMb = cgroupFreeMb, now = Date.now() }: Pick<ReleaseIdleAgentsOptions, 'freeMb' | 'now'> = {}): Promise<string[]> {
  if (freeMb() !== null) return []
  const idle = [...this.sessions.values()]
    .filter(managed => managed.agent?.endIdleProcess && agentIsIdle(managed, now, REST_AFTER_WHEN_MANY_MS))
    .sort((a, b) => lastUsedAt(b) - lastUsedAt(a))
    .filter((managed, place) => place >= AGENTS_KEPT_READY || now - lastUsedAt(managed) >= REST_AFTER_MS)
  await Promise.all(idle.map(managed => endOnce(managed, managed.agent!.endIdleProcess!())))
  const longGone = [...this.sessions.values()].filter(managed => managed.mcpPool && !managed.agent?.isProcessing() && nobodyWorksIn(managed, now, SERVERS_REST_AFTER_MS))
  const servers = (await Promise.all(longGone.map(managed => endOnce(managed, managed.mcpPool!.restPrograms())))).flatMap(slugs => slugs ?? [])
  if (idle.length > 0 || servers.length > 0) sessionLog.info(`Nobody came back to them for long: ended the programs of ${idle.length} chats and ${servers.length} tool servers`)
  return idle.map(managed => managed.id)
}

/** When each agent started whose memory the kernel may not count yet. */
const starts = new WeakMap<SessionManager, number[]>()

export interface MakeRoomOptions {
  freeMb?: () => number | null
  now?: () => number
  sleep?: (ms: number) => Promise<unknown>
}

/**
 * Chats that nobody works in give their memory back before `managed` gets its agent. Those that start in the same moment find none of it
 * taken yet, so each asks for its own. A message waits while others work and their memory leaves no room for it; not one that was
 * stopped meanwhile, and not where nobody else works: waiting would free nothing.
 */
export async function makeRoomForAgent(this: SessionManager, managed: ManagedSession, { freeMb = cgroupFreeMb, now = Date.now, sleep = pause }: MakeRoomOptions = {}): Promise<void> {
  const begun = () => (starts.get(this) ?? []).filter(at => now() - at < BOOKED_MS)
  const say = (message: string) => this.sendEvent({ type: 'status', sessionId: managed.id, message, statusType: 'waiting_for_memory' }, managed.workspace.id)
  const others = () => [...this.sessions.values()].filter(other => other !== managed && other.agent)
  const until = now() + WAIT_FOR_ROOM_MS
  for (let waits = false; ; waits = true) {
    const before = begun()
    const roomMb = ROOM_FOR_TURN_MB + before.length * TURN_MB
    const free = freeMb()
    const isShort = free !== null && free + others().filter(other => agentIsIdle(other, now(), AGENT_SETTLE_WHEN_SHORT_MS)).length * IDLE_AGENT_MB < roomMb
    const waitsNow = isShort && !managed.agent && managed.isProcessing && (before.length > 0 || now() < until && others().some(other => other.isProcessing || now() - lastUsedAt(other) < AGENT_SETTLE_WHEN_SHORT_MS))
    // taken before anything is awaited: the next one that asks counts it
    if (!waitsNow && !managed.agent) starts.set(this, [...before, now()])
    await this.releaseIdleAgents({ roomMb, keep: managed.id, settleMs: AGENT_SETTLE_WHEN_SHORT_MS, freeMb, now: now() })
    if (!waitsNow) {
      if (waits) say('')
      return
    }
    if (!waits) {
      sessionLog.info(`A message waits for memory: ${Math.round(free)} MB are free, ${roomMb} MB are wanted`)
      say('memory')
    }
    await sleep(500)
  }
}

/** The memory that ending every idle chat's process gives back at least, in MB; 0 where no limit is known. */
export function idleAgentsMb(this: SessionManager, freeMb: () => number | null = cgroupFreeMb, now = Date.now(), settleMs = AGENT_SETTLE_MS): number {
  if (freeMb() === null) return 0
  return [...this.sessions.values()].filter(managed => agentIsIdle(managed, now, settleMs)).length * IDLE_AGENT_MB
}

export interface BookTurnOptions {
  /** A job of a project's agent, which nobody watches. */
  isJob?: boolean
  /** So long after its last word another chat would give its memory back for this one. */
  settleMs?: number
}

/** When each turn began whose memory the kernel may not count yet. */
const bookings = new WeakMap<SessionManager, number[]>()

/**
 * Whether one more turn finds its memory beside those that work now, and takes it when it does. The first one always
 * may: waiting would free nothing. `isJob`: it also has to leave room for the answer to a person. True where no limit is known.
 */
export function bookTurn(this: SessionManager, { isJob = false, settleMs }: BookTurnOptions = {}, freeMb: () => number | null = cgroupFreeMb, now = Date.now()): boolean {
  const free = freeMb()
  if (free === null) return true
  const booked = (bookings.get(this) ?? []).filter(at => now - at < BOOKED_MS)
  const othersWork = booked.length > 0 || [...this.sessions.values()].some(managed => managed.isProcessing)
  if (othersWork && free + idleAgentsMb.call(this, freeMb, now, settleMs) - booked.length * TURN_MB < ROOM_FOR_TURN_MB + (isJob ? TURN_MB : 0)) return false
  bookings.set(this, [...booked, now])
  return true
}

/**
 * Where only so many may work at once, such as the threads of a project. `of`: those with the same name share their places. `look` says for each of them, by its
 * `id`, whether it may go on: one that has its place already may, also when no other place is free.
 */
export interface Places {
  of: string
  id: string
  look(): (id: string) => boolean
}

interface InLine { managed: ManagedSession; begins: () => void; places?: Places }
const lines = new WeakMap<SessionManager, InLine[]>()

/**
 * What goes on by itself in a chat, in many of them at the same moment: each begins when its turn finds its memory beside those that work, and
 * leaves the room of a person's message free. The chat where something happened last is the first one: whoever waits sits there. At once where
 * there is room, or no limit is known. Where there is none for two minutes, the next one begins all the same.
 *
 * `places`: it also waits for one of these. Forty threads of a project that went on after a sign-in, three of them at least at any time, left no place for what
 * somebody wrote meanwhile: a message in Teams waited five minutes until all of them were through.
 */
export function whenThereIsRoom(this: SessionManager, managed: ManagedSession, begins: () => void, { freeMb = cgroupFreeMb, now = Date.now, sleep = pause, places }: MakeRoomOptions & { places?: Places } = {}): void {
  const isRoom = () => bookTurn.call(this, { isJob: true, settleMs: AGENT_SETTLE_WHEN_SHORT_MS }, freeMb, now())
  const before = lines.get(this)
  if (before) {
    if (!before.some(one => one.managed === managed)) before.push({ managed, begins, ...(places && { places }) })
    return
  }
  if ((!places || places.look()(places.id)) && isRoom()) return begins()
  const line: InLine[] = [{ managed, begins, ...(places && { places }) }]
  lines.set(this, line)
  sessionLog.info(`Session ${managed.id} goes on when there is room for it`)
  void (async () => {
    for (let last = now(); line.length > 0 && !this.quitting;) {
      const looks = new Map<string, ReturnType<Places['look']>>()
      const hasPlace = ({ places }: InLine): boolean => {
        if (places && !looks.has(places.of)) looks.set(places.of, places.look())
        return !places || looks.get(places.of)!(places.id)
      }
      const ready = line.filter(hasPlace)
      if ((ready.length === 0 || !isRoom()) && now() - last < WAIT_FOR_ROOM_MS) {
        await sleep(500)
        continue
      }
      last = now()
      const next = (ready.length > 0 ? ready : line).reduce((first, one) => (lastUsedAt(one.managed) > lastUsedAt(first.managed) ? one : first))
      line.splice(line.indexOf(next), 1)
      try {
        next.begins()
      } catch (error) {
        sessionLog.error(`Session ${next.managed.id}: could not go on:`, error)
      }
    }
    lines.delete(this)
  })()
}

/** Looks again and again, never twice at once. Returns its end. */
function again(everyMs: number, look: () => Promise<unknown>): () => void {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void look()
      .catch(error => sessionLog.warn(`Ending idle agents failed: ${error instanceof Error ? error.message : error}`))
      .finally(() => { running = false })
  }, everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** The runner's own look every few seconds: a build or a test run takes memory while no chat starts. Returns its end. */
export function watchIdleAgents(sessions: Pick<SessionManager, 'releaseIdleAgents'>, everyMs = WATCH_MS): () => void {
  return again(everyMs, () => sessions.releaseIdleAgents({ roomMb: ROOM_WHILE_WORKING_MB, settleMs: AGENT_SETTLE_WHEN_SHORT_MS }))
}

/** The same for an app that stays open on a person's computer: once a minute it ends what nobody came back to. Returns its end. */
export function watchRestingAgents(sessions: Pick<SessionManager, 'restIdleAgents'>, everyMs = REST_WATCH_MS): () => void {
  return again(everyMs, () => sessions.restIdleAgents())
}
