/**
 * DOR-1 (#2306): the runner's side of a thread that somebody starts from outside the app. The platform decided already who may do it, where
 * and for how much (`apps/platform-api/src/cowork/threads`); here the thread is made, and gets the later messages.
 *
 * - `start`: a thread in the workstream of the checkout's folder, in a worktree of its own. The same id again answers the first
 *   thread, also after a restart, so that a call whose answer was lost starts nothing twice.
 * - `send`: a later message goes to the thread as the words of its person, marked as from outside (`takePersonWords`). The same message
 *   again changes nothing.
 * - `read` (DOR-2): its chat in pages and the files that it changed, for whoever follows it outside. It changes nothing, and works also
 *   while the switch is off.
 * - `start` with `changes` and `read` with `patch` (CLI-2): what its person had not pushed goes into the thread's folder, and what the thread
 *   changed comes out as a patch.
 * - `read` with `now` and `answer` (DOR-4): its whole report, what it asks a person to approve, and their answer from a chat program.
 * - Refusals are codes (`OUTSIDE_THREAD_REFUSALS`), never thrown. Every answer says how the thread stands, as an event would.
 *
 * Its changes go to the platform with `outside-events.ts`. docs/cloud/threads-from-outside.md says how the whole works.
 */
import { collectShellCommands } from '@nexgile/shared/agent/core/shell-commands'
import { readThreadsIndex } from '@nexgile/shared/threads'
import { threadCommandNeverCovered } from '@nexgile/shared/threads/approvals'
import {
  landsOnBase,
  outsideThreadChange,
  outsideThreadTask,
  outsideThreadTitle,
  OUTSIDE_SHOWN_MAX,
  readSendToOutside,
  readStartOutside,
  withOutsideFiles,
  type OutsideFile,
  type OutsideThreadChange,
  type OutsideThreadRefusal,
  type SendToOutsideThreadRequest,
  type SendToOutsideThreadResult,
  type StartOutsideThreadRequest,
  type StartOutsideThreadResult,
} from '@nexgile/shared/threads/outside'
import { answerOutsideAskRequest, outsideAsks, type AnswerOutsideAskResult } from '@nexgile/shared/threads/outside-asks'
import {
  OUTSIDE_READ_FILES_MAX,
  OUTSIDE_READ_PATCH_MAX_BYTES,
  outsideMessagePage,
  outsideReport,
  outsideThreadMessages,
  readReadOutside,
  type ChatMessage,
  type ReadOutsideThreadRequest,
  type ReadOutsideThreadResult,
} from '@nexgile/shared/threads/outside-read'
import { getProjectThreadsPath } from '@nexgile/shared/threads/storage'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { MAX_BUDGET_USD, parseBudget } from '@nexgile/shared/threads/waits'
import { loadProjectById, loadWorkspaceProjects, type LoadedProject } from '@nexgile/shared/projects'
import { savePastedFile } from './attached-files'
import type { ProjectCoordinator } from './coordinator'
import { ThreadStartRefusal } from './coordinator'
import type { ThreadReviewGit } from './review'
import { isRuledOut } from '../message-rules/words'
import { ThreadTakesNoWords, type ThreadRunner } from './runner'

/** Why no thread starts in a workstream now, as a refusal of the calls that start one for the platform. */
export interface StartRefusal {
  code: 'folder_missing' | 'folder_not_trusted' | 'paused' | 'daily_cap' | 'cost_limit'
  message: string
}

export interface OutsideThreadsDeps {
  root(workspaceId: string): string
  /** Threads is on in the settings. */
  threadsOn(): boolean
  /** The platform switched work from outside off (`cloud.start_outside`). */
  switchedOff(): boolean
  /** The workstream of the checkout, made when there is none. */
  projectOfCheckout(workspaceId: string, root: string, folder: string, repository: string): LoadedProject | StartRefusal
  startRefusal(workspaceId: string, project: LoadedProject, from: readonly string[]): Promise<StartRefusal | null>
  coordinator(): Pick<ProjectCoordinator, 'startOutsideThread'>
  runner(): Pick<ThreadRunner, 'schedule' | 'sendFromPerson' | 'answerAsk'> & { review: Pick<ThreadReviewGit, 'changedSinceBase' | 'patchSinceBase'> }
  /** The messages of a thread's chat. */
  chat(sessionId: string): Promise<ChatMessage[]>
  /** The folder of the repository that a thread works in. */
  folderOf(project: LoadedProject, thread: ThreadRecord): string
  log?: { info(message: string): void; warn(message: string): void }
}

interface Found {
  project: LoadedProject
  thread: ThreadRecord
}

/** One run for a key at a time: whoever asks for it meanwhile gets its answer. */
function once<T>(running: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
  const first = running.get(key)
  if (first) return first
  const mine = run().finally(() => running.delete(key))
  running.set(key, mine)
  return mine
}

/** Answers from outside that are remembered, for whoever did not hear that one was taken. */
const PRESSES_KEPT = 200

/** Whether a part of a command does what no standing approval covers: a merge, a push by force, the end of a branch. Words that sound like it in a call of Git or its hosts count too. */
export const isNeverCovered = (command: string): boolean =>
  collectShellCommands(command).some(({ argv }) => threadCommandNeverCovered(argv)) || (/\b(?:git|gh|glab|hub|curl|wget)\b/i.test(command) && /merge|force|mirror|delete|prune|\bpull\b/i.test(command))

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)

export class OutsideThreads {
  /** Starts under way, by id: the same id at the same moment waits for the first. */
  private readonly starting = new Map<string, Promise<StartOutsideThreadResult>>()
  /** The same for messages, by thread and message. */
  private readonly sending = new Map<string, Promise<SendToOutsideThreadResult>>()

  constructor(private readonly deps: OutsideThreadsDeps) {}

  async start(workspaceId: string, raw: unknown): Promise<StartOutsideThreadResult> {
    const read = readStartOutside(raw)
    if ('problem' in read) return this.refuse('invalid_input', `A thread from outside cannot start with this. ${read.problem}`)
    return once(this.starting, `${workspaceId}/${read.request.id}`, () => this.startOnce(workspaceId, read.request))
  }

  async send(workspaceId: string, raw: unknown): Promise<SendToOutsideThreadResult> {
    const read = readSendToOutside(raw)
    if ('problem' in read) return this.refuse('invalid_input', `The thread cannot take this message. ${read.problem}`)
    return once(this.sending, `${workspaceId}/${read.request.id}/${read.request.messageId}`, () => this.sendOnce(workspaceId, read.request))
  }

  async read(workspaceId: string, raw: unknown): Promise<ReadOutsideThreadResult> {
    const read = readReadOutside(raw)
    if ('problem' in read) return this.refuse('invalid_input', `The thread cannot be read with this. ${read.problem}`)
    const { request } = read
    const found = this.find(this.deps.root(workspaceId), request.id)
    if (!found) return this.refuse('thread_gone', 'The thread is no longer in the workspace.')
    if (request.what === 'now') return { ok: true, what: 'now', report: outsideReport(found.thread), asks: outsideAsks(found.thread.asks ?? [], isNeverCovered, { edits: request.edits }) }
    if (request.what === 'patch') return this.patch(found)
    return request.what === 'messages' ? this.messages(found, request) : this.changes(found)
  }

  /** The last answers from outside, by thread and ask: whoever did not hear that one was taken asks with the same key. */
  private readonly pressed = new Map<string, string>()

  /** DOR-4: a person pressed an answer in a chat program. Nothing that only the app shows whole is approved here, whoever asks for it. */
  answer(workspaceId: string, raw: unknown): AnswerOutsideAskResult {
    const read = answerOutsideAskRequest.safeParse(raw)
    if (!read.success) throw new Error('An answer needs the thread, what it asks, and approve, allow_thread or deny.')
    const { id, askId, answer, key, project, edits } = read.data
    const press = `${workspaceId} ${id} ${askId}`
    if (key !== undefined && this.pressed.get(press) === key) return { result: 'taken' }
    const root = this.deps.root(workspaceId)
    const found = project === undefined ? this.find(root, id) : this.findInChannel(root, project, id)
    const ask = found && outsideAsks(found.thread.asks ?? [], isNeverCovered, { edits }).find((one) => one.id === askId)
    if (!ask) return { result: 'over' }
    // whoever says no needs to see less than whoever says yes
    if (ask.inApp && answer !== 'deny') return { result: 'in_app' }
    try {
      this.deps.runner().answerAsk(workspaceId, found.project.config.id, found.thread.id, askId, answer)
    } catch {
      return { result: 'over' }
    }
    if (key !== undefined) {
      if (this.pressed.size >= PRESSES_KEPT) this.pressed.delete(this.pressed.keys().next().value!)
      this.pressed.set(press, key)
    }
    this.deps.log?.info(`[threads] ${found.project.config.slug}: thread ${found.thread.id} has an answer from outside: ${answer}`)
    return { result: 'taken' }
  }

  private async messages({ thread }: Found, { after, limit, steps }: Extract<ReadOutsideThreadRequest, { what: 'messages' }>): Promise<ReadOutsideThreadResult> {
    const page = outsideMessagePage(outsideThreadMessages(thread, thread.sessionId ? await this.deps.chat(thread.sessionId) : [], { steps, folder: thread.worktree }), after, limit)
    return page ? { ok: true, what: 'messages', ...page } : { ok: false, code: 'unknown_message', message: 'The thread has no such message.' }
  }

  private async changes({ project, thread }: Found): Promise<ReadOutsideThreadResult> {
    const changed = await this.deps.runner().review.changedSinceBase(thread, this.deps.folderOf(project, thread))
    if (changed === null) return { ok: true, what: 'changes', files: [], more: false }
    if (changed === 'gone') return { ok: true, what: 'changes', files: [], more: false, gone: true }
    const { files, base } = changed
    return {
      ok: true,
      what: 'changes',
      files: files.slice(0, OUTSIDE_READ_FILES_MAX).map(({ path, status, added, removed, binary }) => ({ path, status, added, removed, ...(binary ? { binary } : {}) })),
      more: files.length > OUTSIDE_READ_FILES_MAX,
      base,
    }
  }

  private async patch({ project, thread }: Found): Promise<ReadOutsideThreadResult> {
    const made = await this.deps.runner().review.patchSinceBase(thread, this.deps.folderOf(project, thread), OUTSIDE_READ_PATCH_MAX_BYTES)
    if (made === null) return { ok: true, what: 'patch' }
    if (made === 'gone') return { ok: true, what: 'patch', gone: true }
    if (made === 'too_large') return { ok: true, what: 'patch', base: thread.base, tooLarge: true }
    const { base, baseCommit, sent, patch } = made
    return { ok: true, what: 'patch', base, baseCommit, ...(sent ? { sent: sent.toString('base64') } : {}), patch: patch.toString('base64') }
  }

  private async sendOnce(workspaceId: string, request: SendToOutsideThreadRequest): Promise<SendToOutsideThreadResult> {
    const root = this.deps.root(workspaceId)
    const found = this.find(root, request.id)
    if (!found) return this.refuse('thread_gone', 'The thread is no longer in the workspace.')
    if (found.thread.outside!.taken?.includes(request.messageId)) return { ok: true, how: 'again', now: this.now(found) }
    if (this.deps.switchedOff()) return this.refuse('feature_disabled', 'Work from outside the app is switched off.')
    const { project, thread } = found
    const { door, from, service, person } = request
    try {
      const files = this.saved(root, project, request.files)
      const how = await this.deps.runner().sendFromPerson(workspaceId, project.config.id, thread.id, withOutsideFiles(request.text, files), {
        author: person,
        outside: { door, id: request.messageId, ...(from ? { from } : {}), ...(service ? { service: true } : {}) },
      })
      this.deps.log?.info(`[threads] ${project.config.slug}: thread ${thread.id} has message ${request.messageId} from outside (${door}): ${how}`)
      return { ok: true, how, now: this.now(this.find(root, request.id) ?? found) }
    } catch (error) {
      if (error instanceof ThreadTakesNoWords) return this.refuse(error.code, error.message)
      if (isRuledOut(error)) return this.refuse('message_rules', error.message)
      throw error
    }
  }

  private async startOnce(workspaceId: string, request: StartOutsideThreadRequest): Promise<StartOutsideThreadResult> {
    const root = this.deps.root(workspaceId)
    const same = this.find(root, request.id)
    if (same) {
      this.deps.log?.info(`[threads] ${same.project.config.slug}: ${request.id} from outside already has thread ${same.thread.id}`)
      return { ok: true, now: this.now(same), keepsLimits: true, hasChanges: true }
    }
    if (this.deps.switchedOff()) return this.refuse('feature_disabled', 'Work from outside the app is switched off.')
    if (!this.deps.threadsOn()) return this.refuse('threads_off', 'Threads is off in this workspace\'s settings.')
    const budgetUsd = parseBudget(request.budgetUsd)
    if (budgetUsd === undefined) return this.refuse('budget_invalid', `A budget is an amount in USD of at least $0.0001 and at most ${MAX_BUDGET_USD}.`)
    const project = this.deps.projectOfCheckout(workspaceId, root, request.folder, request.repository)
    if ('code' in project) return this.refuse(project.code, project.message)
    const refusal = await this.deps.startRefusal(workspaceId, project, [`door:${request.door}`, `person:${request.person.id}`])
    if (refusal) return this.refuse(refusal.code, refusal.message)

    const readOnly = request.permissionMode === 'safe'
    const { config } = project
    let threadId: string
    try {
      threadId = (await this.deps.coordinator().startOutsideThread(workspaceId, project, {
        title: outsideThreadTitle(request.title, request.task),
        task: outsideThreadTask(request, this.saved(root, project, request.files)),
        outside: {
          id: request.id,
          door: request.door,
          person: request.person,
          ...(request.from ? { from: request.from } : {}),
          ...(request.url && /^https?:\/\//i.test(request.url) ? { url: request.url } : {}),
          ...(request.service ? { service: true } : {}),
          text: cut(request.task.trim(), OUTSIDE_SHOWN_MAX),
          ...(request.permissionMode ? { permissionMode: request.permissionMode } : {}),
          ...(request.tellPlan ? { tellsPlan: true } : {}),
          ...(request.tellIncident ? { tellsIncident: true } : {}),
          ...(request.tellMeasured ? { tellsMeasured: true } : {}),
          ...(request.secrets ? { secrets: [...new Set(request.secrets)] } : {}),
          ...(readOnly && request.readCommands?.length ? { readCommands: [...request.readCommands] } : {}),
          ...(request.changes ? { changes: { base: request.changes.baseCommit, file: this.saved(root, project, [{ name: 'changes.patch', mediaType: 'text/x-diff', data: request.changes.patch }])[0]! } } : {}),
        },
        budgetUsd,
        // One that looks into an alarm needs the commands that read, and the newest code: a checkout of its own, in the mode `safe`
        ...(readOnly && !request.tellIncident ? { mode: 'chat' as const } : {}),
        ...(request.baseBranch ? { baseBranch: request.baseBranch } : {}),
        ...(landsOnBase(request) ? { landsOn: { branch: request.baseBranch!.replace(/^origin\//, '') } } : {}),
        ...(readOnly || request.openPullRequest === false ? { noPullRequest: true } : request.openPullRequest ? { opensPullRequest: true } : {}),
        ...(request.sources ? { sources: [...new Set(request.sources)] } : {}),
      })).threadId
    } catch (error) {
      // The daily cap was reached meanwhile, or the volume is full
      if (error instanceof ThreadStartRefusal) return this.refuse(error.code, error.message)
      if (isRuledOut(error)) return this.refuse('message_rules', error.message)
      throw error
    }
    this.deps.log?.info(`[threads] ${config.slug}: ${request.id} from outside (${request.door}) started thread ${threadId}`)
    // Its worktree takes a moment: who asked hears of the branch with the thread's first change
    void this.deps.runner().schedule(workspaceId, config.id)
    return { ok: true, now: this.now(this.find(root, request.id)!), keepsLimits: true, hasChanges: true }
  }

  private find(root: string, outsideId: string): Found | undefined {
    for (const project of loadWorkspaceProjects(root)) {
      let threads: ThreadRecord[]
      try {
        threads = readThreadsIndex(root, project.config.slug).threads
      } catch {
        continue // its threads cannot be read: that of another workstream may be
      }
      const thread = threads.find(th => th.outside?.id === outsideId)
      if (thread) return { project, thread }
    }
    return undefined
  }

  /** AUT-8: a thread of a workstream that lives in a channel. Of any other, nobody outside answers what it asks. */
  private findInChannel(root: string, projectId: string, threadId: string): Found | undefined {
    const project = loadProjectById(root, projectId)
    if (!project) return undefined
    const { channelHomes, threads } = readThreadsIndex(root, project.config.slug)
    const thread = channelHomes?.length ? threads.find(th => th.id === threadId) : undefined
    return thread && { project, thread }
  }

  private now({ project, thread }: Found): OutsideThreadChange {
    return outsideThreadChange({ id: project.config.id, slug: project.config.slug }, thread, new Date())!
  }

  /** Puts the files beside those that people paste in the workstream's chat, where a thread may read, and answers their paths. */
  private saved(root: string, project: LoadedProject, files: readonly OutsideFile[] = []): string[] {
    return files.map(file => savePastedFile(getProjectThreadsPath(root, project.config.slug), file.name, file.data))
  }

  private refuse(code: OutsideThreadRefusal, message: string): { ok: false; code: OutsideThreadRefusal; message: string } {
    this.deps.log?.info(`[threads] a call from outside was refused: ${code}`)
    return { ok: false, code, message }
  }
}
