/**
 * PRQ-6: the platform hears which commits a chat made and pushed, and whose name stands on each, so that an organisation sees it under
 * Settings, Git (the event `session.committed`, docs/security/person-git-tokens.md). Only while the organisation has names of people, or
 * signs commits: then it says of each whether it has a signature (PRQ-7), and the platform asks the server what it is worth.
 *
 * What was committed is read from the checkout when a turn ended, and again `GRACE_MS` later: the places where HEAD of the chat's own
 * checkout was since the turn began (its reflog, so a branch that was left again counts, and another chat's worktree does not). A
 * commit is ours when its author is a person for whom the turn worked, or the bot of this checkout. Others have their own name.
 *
 * A commit is told once it is on a remote branch, as that is where people see it. Until then it waits here, for a week, in a file of the
 * config folder that a restart of the runner leaves in place. Nothing here can stop or slow a turn: it runs after it, one after the other.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SESSION_COMMITTED_MAX } from '@nexgile/platform-client/internal'
import { z } from 'zod'
import { atomicWriteJson } from '../atomic-json.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent, redact } from '../log.ts'
import { USAGE_EVENT_NAMESPACE, uuidV5 } from '../telemetry/usage.ts'
import { gitIn } from '../trust/summary.ts'

export const COMMITS_FILE = 'person-commits.json'
/** What nobody pushed for this long is not waited for any more. */
export const WAITS_MS = 7 * 86_400_000
export const WAITING_KEPT = 500
/** Of one turn; the oldest of more are left out. */
const READ_AT_ONCE = 200
/** More than this many commits that are nowhere else: whether one of them was pushed cannot be told. */
const UNPUSHED_READ = 5_000
/** After a push began, its commits are looked for at these times. */
const PUSH_LOOKS_MS = [15_000, 60_000, 300_000]

const Text = z.string().max(4_096)
const Turn = z.object({
  /** In seconds, as Git has the time of a commit. */
  since: z.number(),
  /** What was read already of the second in which it was read. */
  seen: z.array(Text),
  /** When it ended; null while it runs. */
  endedAt: z.number().nullable(),
  folders: z.array(Text),
  chat: z.object({ id: Text, title: Text.optional() }),
  /** The people it worked for, by the address that their commits have. */
  people: z.record(Text, Text),
  /** Why our bot does it, by the name of the Git server. */
  why: z.record(Text, Text),
})
type Turn = z.infer<typeof Turn>
const Commit = z.object({ sha: Text, at: z.number(), as: z.enum(['person', 'bot', 'bot_with_person']), personId: Text.optional(), why: Text.optional(), signed: z.boolean().optional(), git: Text, repositoryId: Text, chat: Turn.shape.chat })
type Commit = z.infer<typeof Commit>
const Kept = z.object({ turns: z.record(z.string(), Turn), waiting: z.array(Commit) })

export interface TurnPlace {
  folders: readonly string[]
  /** The chat that people see: of a helper of an agent, the one that it helps. */
  chat: { id: string; title?: string }
}

/** Whose name holds at a Git server now. `email`: the person's there, also beside our bot. */
export interface HeldName {
  server: string
  personId: string | null
  email: string | null
  why: string | null
}

export interface CommitBookOptions {
  configDir: string
  /** The repository of the workspace that a remote's address names, with the name of its server. */
  repositoryAt: (address: string) => { id: string; server: string } | null
  emit: (events: RunnerEventEntry[]) => void
  now: () => number
  graceMs: number
  /** Whether the platform takes `signed` with a commit: one from before PRQ-7 refuses the word. */
  saysSigned: () => boolean
  timeScale?: number
}

export interface CommitBook {
  turnBegins(sessionId: string, place: TurnPlace): void
  names(sessionId: string, held: readonly HeldName[]): void
  turnEnded(sessionId: string, place: TurnPlace): void
  /** Somebody pushes now. */
  pushed(): void
  /** Reads what was committed since the last time, and tells what is at the Git server. */
  look(): Promise<void>
  forget(sessionId: string): void
  /** The organisation has our bot again: nothing of it is told or kept. */
  clear(): void
  stop(): void
}

export function createCommitBook(options: CommitBookOptions): CommitBook {
  const { now, emit } = options
  const file = join(options.configDir, COMMITS_FILE)
  let kept: z.infer<typeof Kept> = { turns: {}, waiting: [] }
  try {
    if (existsSync(file)) kept = Kept.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    logEvent('git.commits', { result: 'unreadable', effect: 'commits from before this start are not listed' }, 'warn')
  }
  // a turn of an earlier run of the runner is over
  for (const turn of Object.values(kept.turns)) turn.endedAt ??= now()

  let written = JSON.stringify(kept)
  const save = (): void => {
    const next = JSON.stringify(kept)
    if (next === written) return
    try {
      atomicWriteJson(file, kept)
      written = next
    } catch (error) {
      logEvent('git.commits', { result: 'not_written', error: error instanceof Error ? error.name : 'error' }, 'warn')
    }
  }
  const seconds = (): number => Math.floor(now() / 1000)

  const timers = new Set<ReturnType<typeof setTimeout>>()
  const lookIn = (ms: number): ReturnType<typeof setTimeout> => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      void look()
    }, ms * (options.timeScale ?? 1))
    timer.unref?.()
    timers.add(timer)
    return timer
  }
  let pushLooks: ReturnType<typeof setTimeout>[] = []
  let isStopped = false

  /** Adds what is new since the last time to what waits. */
  async function read(sessionId: string, turn: Turn, isOver: () => boolean): Promise<void> {
    const until = seconds()
    const seen: string[] = []
    for (const folder of turn.folders) {
      const place = await gitIn(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
      if (place.code !== 0) continue
      const [origin, bot, log] = await Promise.all([
        gitIn(folder, ['config', '--get', 'remote.origin.url']),
        gitIn(folder, ['config', '--get', 'user.email']),
        gitIn(folder, ['rev-list', '-g', `--max-age=${turn.since}`, `--max-count=${READ_AT_ONCE}`, '--no-commit-header', '--format=%H%x00%ct%x00%ae%x00%(trailers:key=Co-authored-by,valueonly,separator=%x2C)%x1e', 'HEAD', '--']),
      ])
      const repository = options.repositoryAt(origin.stdout.trim())
      if (!repository || log.code !== 0) continue
      const found: Array<Omit<Commit, 'signed'>> = []
      for (const entry of log.stdout.split('\x1e')) {
        const [sha = '', time = '', author = '', beside = ''] = entry.trim().split('\0')
        const at = Number(time)
        if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) || !(at >= turn.since)) continue
        if (at >= until) seen.push(sha)
        if (turn.seen.includes(sha) || kept.waiting.some((one) => one.sha === sha)) continue
        const name = nameOn(turn, repository.server, author.toLowerCase(), beside.toLowerCase(), bot.stdout.trim().toLowerCase())
        if (name) found.push({ sha, at: at * 1000, ...name, git: place.stdout.trim(), repositoryId: repository.id, chat: turn.chat })
      }
      const signed = await signedOf(folder, found.map((one) => one.sha))
      if (isOver()) return
      kept.waiting.push(...found.map((one) => ({ ...one, ...(signed.has(one.sha) && { signed: true }) })))
    }
    if (isOver()) return
    kept.waiting.splice(0, kept.waiting.length - WAITING_KEPT)
    // when its chat has begun its next turn meanwhile, that one goes on from here, and tells nothing a second time
    Object.assign(kept.turns[sessionId] ?? turn, { since: Math.max(turn.since, until), seen })
  }

  /** Which of these commits have a signature. Whether it is a good one is the Git server's to say. */
  async function signedOf(folder: string, shas: readonly string[]): Promise<Set<string>> {
    const signed = new Set<string>()
    if (shas.length === 0) return signed
    const raw = await gitIn(folder, ['rev-list', '--no-walk=unsorted', '--header', ...shas, '--'])
    // each begins with its id; the lines before the first empty one are Git's own
    for (const commit of raw.stdout.split('\0')) if (/\ngpgsig(?:-sha256)? /.test(commit.slice(0, commit.indexOf('\n\n')))) signed.add(commit.slice(0, commit.indexOf('\n')))
    return signed
  }

  function nameOn(turn: Turn, server: string, author: string, beside: string, bot: string): Pick<Commit, 'as' | 'personId' | 'why'> | null {
    const personId = turn.people[author]
    if (personId) return { as: 'person', personId }
    if (!bot || author !== bot) return null
    const with_ = Object.entries(turn.people).find(([email]) => beside.includes(`<${email}>`))
    if (with_) return { as: 'bot_with_person', personId: with_[1] }
    const why = turn.why[server]
    return { as: 'bot', ...(why && { why }) }
  }

  async function tell(isOver: () => boolean): Promise<void> {
    kept.waiting = kept.waiting.filter((one) => now() - one.at < WAITS_MS)
    const there = new Set<Commit>()
    for (const [git, commits] of Map.groupBy(kept.waiting, (one) => one.git)) {
      const nowhere = await gitIn(git, ['rev-list', `--max-count=${UNPUSHED_READ}`, ...commits.map((one) => one.sha), '--not', '--remotes', '--'])
      const unpushed = nowhere.stdout.split('\n').filter(Boolean)
      if (nowhere.code !== 0 || unpushed.length >= UNPUSHED_READ) continue
      for (const one of commits) if (!unpushed.includes(one.sha)) there.add(one)
    }
    if (there.size === 0 || isOver()) return
    const events: RunnerEventEntry[] = []
    for (const same of Map.groupBy(there, (one) => JSON.stringify([one.repositoryId, one.as, one.personId, one.why, one.chat.id])).values()) {
      for (let i = 0; i < same.length; i += SESSION_COMMITTED_MAX) {
        const some = same.slice(i, i + SESSION_COMMITTED_MAX)
        const { repositoryId, as, personId, why, chat } = some[0]!
        const title = redact(some.at(-1)!.chat.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
        events.push({
          id: uuidV5(`committed:${repositoryId}:${some.map((one) => one.sha).join(':')}`, USAGE_EVENT_NAMESPACE),
          type: 'session.committed',
          at: new Date(now()).toISOString(),
          sessionId: chat.id,
          ...(personId && { userId: personId }),
          ...(title && { title }),
          data: { repositoryId, as, ...(why && { why }), commits: some.map(({ sha, at, signed }) => ({ sha, at: new Date(at).toISOString(), ...(signed && options.saysSigned() && { signed: true as const }) })) },
        })
      }
    }
    emit(events)
    kept.waiting = kept.waiting.filter((one) => !there.has(one))
    logEvent('git.commits', { result: 'told', count: there.size, waiting: kept.waiting.length })
  }

  async function lookNow(): Promise<void> {
    const book = kept
    /** A look that is still at work when `clear` or `stop` comes tells and keeps nothing more: after a stop the next runner reads it again. */
    const isOver = (): boolean => isStopped || kept !== book
    if (isOver()) return
    for (const [id, turn] of Object.entries(kept.turns)) {
      if (turn.endedAt === null) continue
      await read(id, turn, isOver)
      if (isOver()) return
      // not when its chat works again
      if (kept.turns[id] === turn && now() - turn.endedAt >= options.graceMs) delete kept.turns[id]
    }
    await tell(isOver)
    if (!isOver()) save()
  }

  let work: Promise<void> = Promise.resolve()
  function look(): Promise<void> {
    work = work.then(lookNow).catch((error: unknown) => logEvent('git.commits', { result: 'error', error: error instanceof Error ? redact(error.message).slice(0, 200) : 'error' }, 'warn'))
    return work
  }

  return {
    turnBegins(sessionId, { folders, chat }) {
      // what the turn before started may still commit, and its people are known by their addresses
      const before = kept.turns[sessionId]
      kept.turns[sessionId] = { ...(before ?? { since: seconds(), seen: [], people: {}, why: {} }), endedAt: null, folders: [...folders], chat }
      save()
    },
    names(sessionId, held) {
      const turn = kept.turns[sessionId]
      if (!turn) return
      for (const { server, personId, email, why } of held) {
        if (personId && email) turn.people[email.toLowerCase()] = personId
        if (why) turn.why[server] = why
        else delete turn.why[server]
      }
      save()
    },
    turnEnded(sessionId, { folders, chat }) {
      const turn = kept.turns[sessionId]
      if (!turn) return
      Object.assign(turn, { endedAt: now(), folders: [...folders], chat })
      save()
      void look()
      lookIn(options.graceMs)
    },
    pushed() {
      for (const timer of pushLooks) {
        clearTimeout(timer)
        timers.delete(timer)
      }
      pushLooks = PUSH_LOOKS_MS.map(lookIn)
    },
    look,
    forget(sessionId) {
      delete kept.turns[sessionId]
      save()
    },
    clear() {
      kept = { turns: {}, waiting: [] }
      save()
    },
    stop() {
      isStopped = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}
