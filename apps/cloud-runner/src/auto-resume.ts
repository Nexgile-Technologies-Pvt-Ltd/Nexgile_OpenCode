/**
 * Durable threads (RUN-08 step 6): after a start, the threads a runner stop cut off (`app_closed`: an idle stop, a
 * forced stop during a deploy, a node failure) are resumed without anyone connecting, as the person's **Resume**
 * does on the desktop.
 *
 * - Only `app_closed` stops less than 24 hours old; a thread the person, its coordinator or its budget stopped is
 *   never resumed here. Chats outside threads keep the engine's interrupted state and the person continues them.
 * - A thread that waited for somebody when the runner stopped goes on once a person is there (`personCame`), and up to
 *   14 days later: it would ask the same again, and a wake at night for a scheduled task has nobody to answer.
 * - At most 3 automatic resumes per thread within 24 hours. Then it waits for the person's Resume, and the platform
 *   gets `thread.resume_limit` once.
 * - Each resume is counted in `<config>/cloud-auto-resume.json` (written atomically) before it is started, so a
 *   runner that is killed during a resume still counts it. A resume that did not start (the project is paused or
 *   archived, its folder untrusted) is taken off the count again.
 * - While OPS-16 switches `cloud.tasks.start` off, or while the runner drains, nothing is resumed; `run` is called
 *   again when the switch is back.
 * - Nothing is resumed before the engine has read its chats from disk, which it does in the background after a start:
 *   a thread is woken in its chat, and one it had not read yet failed with "Session … not found" and waited for its
 *   retry (DSK-13).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteJson } from './atomic-json.ts'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'
import { incrementCounter } from './runner-metrics.ts'

export const AUTO_RESUME_LIMIT = 3
export const AUTO_RESUME_WINDOW_MS = 24 * 60 * 60_000
export const WAITED_WINDOW_MS = 14 * AUTO_RESUME_WINDOW_MS
/** Somebody who answered from elsewhere (a phone, a channel, the page of all work) counts as there. */
export const PERSON_STAYS_MS = 10 * 60_000

export interface ResumableThread {
  id: string
  title: string
  stopped?: { reason: string; at: string; waited?: boolean }
}

export interface AutoResumeProject {
  workspaceId: string
  projectId: string
  slug: string
  workspaceRootPath: string
}

export interface AutoResumeEngine {
  projects(): AutoResumeProject[]
  /** The project's threads stopped `app_closed` that Resume carries on. */
  appClosed(project: AutoResumeProject): ResumableThread[]
  /** Resume on these threads; the ids that were resumed. */
  resume(workspaceId: string, projectId: string, threadIds: string[]): Promise<string[]>
}

interface ThreadEntry {
  /** The automatic resumes of the last 24 hours, oldest first. */
  resumes: string[]
  /** When `thread.resume_limit` was sent for the resumes now in the list. */
  limitReportedAt?: string
}

interface AutoResumeFile {
  version: 1
  threads: Record<string, ThreadEntry>
}

export interface AutoResumeOptions {
  configDir: string
  engine: AutoResumeEngine
  emit: (events: RunnerEventEntry[]) => void
  /** Whether resumes must wait now (OPS-16's `cloud.tasks.start`, a drain). */
  held: () => boolean
  /** Whether a person has the workspace open (absent: yes). */
  hasPerson?: () => boolean
  /** Settles once the engine has read its chats from disk (absent: at once). */
  sessionsLoaded?: () => Promise<void>
  now?: () => number
}

export interface AutoResumeResult {
  resumed: string[]
  /** Threads at the limit, left for the person's Resume. */
  limited: string[]
  /** Threads whose resume did not start (taken off the count again). */
  notStarted: string[]
  held: boolean
}

export function autoResumePath(configDir: string): string {
  return join(configDir, 'cloud-auto-resume.json')
}

export class AutoResume {
  private readonly now: () => number
  private running: Promise<AutoResumeResult> | null = null
  private someWaitForPerson = false
  private personCameAt = -Infinity

  constructor(private readonly opts: AutoResumeOptions) {
    this.now = opts.now ?? Date.now
  }

  private read(): AutoResumeFile {
    const path = autoResumePath(this.opts.configDir)
    if (!existsSync(path)) return { version: 1, threads: {} }
    try {
      const data = JSON.parse(readFileSync(path, 'utf-8')) as Partial<AutoResumeFile>
      const threads: Record<string, ThreadEntry> = {}
      for (const [id, entry] of Object.entries(data.threads ?? {})) {
        if (!entry || !Array.isArray(entry.resumes)) continue
        threads[id] = {
          resumes: entry.resumes.filter((t): t is string => typeof t === 'string' && Number.isFinite(Date.parse(t))),
          ...(typeof entry.limitReportedAt === 'string' ? { limitReportedAt: entry.limitReportedAt } : {}),
        }
      }
      return { version: 1, threads }
    } catch (error) {
      // An unreadable file counts nothing: a thread may be resumed again, at most 3 more times a day
      logEvent('thread.auto_resumed', { result: 'counts_unreadable', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      return { version: 1, threads: {} }
    }
  }

  private write(file: AutoResumeFile): void {
    atomicWriteJson(autoResumePath(this.opts.configDir), file)
  }

  /** The automatic resumes of a thread within the last 24 hours (tests, the closing comment). */
  countOf(threadId: string): number {
    const since = this.now() - AUTO_RESUME_WINDOW_MS
    return (this.read().threads[threadId]?.resumes ?? []).filter(t => Date.parse(t) > since).length
  }

  /** Somebody opened the workspace, or answered from elsewhere: what waited for somebody goes on. */
  personCame(): void {
    this.personCameAt = this.now()
    if (this.someWaitForPerson) void this.run()
  }

  /** Resumes what a stop cut off; one run at a time (a second call waits for the first and runs again). */
  run(): Promise<AutoResumeResult> {
    const previous = this.running ?? Promise.resolve(null)
    const next = previous.then(() => this.runOnce())
    this.running = next.finally(() => { if (this.running === next) this.running = null }) as Promise<AutoResumeResult>
    return next
  }

  private async runOnce(): Promise<AutoResumeResult> {
    const result: AutoResumeResult = { resumed: [], limited: [], notStarted: [], held: false }
    await this.opts.sessionsLoaded?.()
    if (this.opts.held()) {
      result.held = true
      logEvent('thread.auto_resumed', { result: 'held' })
      return result
    }
    const at = this.now()
    const since = at - AUTO_RESUME_WINDOW_MS
    const file = this.read()
    this.someWaitForPerson = false
    const isSomebodyThere = this.opts.hasPerson?.() !== false || at - this.personCameAt < PERSON_STAYS_MS
    // Counts older than a day are forgotten
    for (const [id, entry] of Object.entries(file.threads)) {
      entry.resumes = entry.resumes.filter(t => Date.parse(t) > since)
      if (entry.limitReportedAt && entry.resumes.length < AUTO_RESUME_LIMIT) delete entry.limitReportedAt
      if (entry.resumes.length === 0) delete file.threads[id]
    }
    for (const project of this.opts.engine.projects()) {
      let threads: ResumableThread[]
      try {
        threads = this.opts.engine.appClosed(project)
      } catch (error) {
        logEvent('thread.auto_resumed', { result: 'unreadable', projectId: project.projectId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        continue
      }
      const chosen: ResumableThread[] = []
      for (const thread of threads) {
        const stoppedAt = thread.stopped ? Date.parse(thread.stopped.at) : NaN
        const waited = thread.stopped?.waited === true
        if (thread.stopped?.reason !== 'app_closed' || !Number.isFinite(stoppedAt) || stoppedAt <= (waited ? at - WAITED_WINDOW_MS : since)) continue
        if (waited && !isSomebodyThere) {
          this.someWaitForPerson = true
          continue
        }
        const entry = file.threads[thread.id] ?? { resumes: [] }
        if (entry.resumes.length >= AUTO_RESUME_LIMIT) {
          result.limited.push(thread.id)
          if (!entry.limitReportedAt) {
            entry.limitReportedAt = new Date(at).toISOString()
            file.threads[thread.id] = entry
            incrementCounter('runner_auto_resume_total', 1, { result: 'limit' })
            logEvent('thread.auto_resumed', { result: 'limit', threadId: thread.id, count: entry.resumes.length }, 'warn')
            this.opts.emit([{
              id: randomUUID(),
              type: 'thread.resume_limit',
              at: new Date(at).toISOString(),
              threadId: thread.id,
              title: thread.title.slice(0, 200),
              data: { resumes: entry.resumes.length, limit: AUTO_RESUME_LIMIT },
            }])
          }
          continue
        }
        entry.resumes.push(new Date(at).toISOString())
        file.threads[thread.id] = entry
        chosen.push(thread)
      }
      if (chosen.length === 0) continue
      // Counted before the resume starts: a runner killed during it still counts it
      this.write(file)
      let resumed: string[] = []
      try {
        resumed = await this.opts.engine.resume(project.workspaceId, project.projectId, chosen.map(t => t.id))
      } catch (error) {
        logEvent('thread.auto_resumed', { result: 'refused', projectId: project.projectId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      }
      for (const thread of chosen) {
        const entry = file.threads[thread.id]!
        if (resumed.includes(thread.id)) {
          result.resumed.push(thread.id)
          incrementCounter('runner_auto_resume_total', 1, { result: 'resumed' })
          logEvent('thread.auto_resumed', { result: 'resumed', threadId: thread.id, projectId: project.projectId, count: entry.resumes.length })
        } else {
          entry.resumes.pop()
          if (entry.resumes.length === 0) delete file.threads[thread.id]
          result.notStarted.push(thread.id)
          incrementCounter('runner_auto_resume_total', 1, { result: 'not_started' })
          logEvent('thread.auto_resumed', { result: 'not_started', threadId: thread.id, projectId: project.projectId }, 'warn')
        }
      }
    }
    this.write(file)
    return result
  }
}
