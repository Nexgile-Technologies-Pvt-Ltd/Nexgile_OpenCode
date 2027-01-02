/**
 * The runner of a workspace whose threads may work on machines of their own (MCH-2, issue #2327). A thread that works here is run as ever
 * (`ThreadRunner`). For one that has a machine of its own, each step that the rest of the engine asks for is handed on to that machine
 * (home.ts), and what follows from its report for the other threads, the coordinator and the workstream is done here, as for any thread.
 */
import type { CredentialManager } from '@nexgile/shared/credentials'
import type { LoadedProject } from '@nexgile/shared/projects'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import type { FollowUpDelivery } from '@nexgile/shared/threads/coordinator-actions'
import { appClosedThreads, resumable, resumeRefusal } from '@nexgile/shared/threads/lifecycle'
import { threadState, waitsForBudget } from '@nexgile/shared/threads/state'
import { budgetReached } from '@nexgile/shared/threads/waits'
import type { ThreadGoal } from '@nexgile/shared/threads/types'
import { outsideMessageText } from '@nexgile/shared/threads/outside'
import { wantsWorktree } from '@nexgile/shared/threads/worktrees'
import {
  onOwnMachine, projectThreadSettings, readThreadsIndex, threadWorksOn, waitsForMachine,
  type ThreadMachineRecord, type ThreadRecord,
} from '@nexgile/shared/threads'
import { workstreamChat } from '@nexgile/shared/message-rules'
import { lookAtWords } from '../../message-rules/words'
import { heldBackRefusal, threadFrom } from '../rules'
import { fallbackReport, takeOutside, ThreadRunner, ThreadTakesNoWords, type MessageBetweenThreads, type PersonMessageExtra, type ThreadEventType, type ThreadRunnerHost } from '../runner'
import type { FarChats } from './chats'
import type { FarSend, FarSender } from '../../sessions/session-manager/far-sessions'
import { FarThreads, SEND_MESSAGE, type FarTiming } from './home'
import { signInsFor } from './kit'
import type { SeenMachine, WorkspaceLine } from './line'
import type { FarEvent, NoteBody, Person } from './protocol'
import { renewSignIn } from './sign-ins'
import { dropWork, farChangesRef, otherChangesRef } from './work'
import { git } from '../worktrees'

/** What a workspace needs to have threads on machines of their own. The cloud runner gives it (apps/cloud-runner/src/thread-machine.ts). */
export interface FarOptions {
  line: WorkspaceLine
  workspaces(): Array<{ id: string; rootPath: string }>
  chats: FarChats & { deleteSession(sessionId: string): Promise<void>; farSender: FarSender | null }
  credentials: Pick<CredentialManager, 'list' | 'get'>
  /** The folder of the workspace's data, where its browser keeps what it made, and a folder for files on their way. */
  dataFolder: string
  browserFolder: string
  scratch: string
  /** An event of the machine of a thread, for the pages. */
  push(workspaceId: string, event: FarEvent, threadId: string): void
  /** The machine of a thread does not run any more. */
  gone?(threadId: string): void
  /** The platform's name of a person of the workspace, for whom a machine is asked for. */
  isPerson?(id: string): boolean
  timing?: Partial<FarTiming>
}

type FarThread = ThreadRecord & { machine: ThreadMachineRecord }

/** What the card and the coordinator say when the platform gave a thread no machine. */
const NO_MACHINE: Readonly<Record<string, string>> = {
  no_room: 'there was no room for it',
  copy_failed: 'the workspace could not be copied',
  no_disk: 'the disk of the workspace is too full to be copied',
  runner_outdated: 'the workspace has to be started again first, for its update',
  start_timeout: 'it did not answer in time',
  crash_loop: 'it stopped again and again',
  provider_error: 'the place where machines run refused it',
}

/** How many messages wait for a thread for which a set of rules has no place. */
const HELD_KEPT = 50
/** How long a thread has its place before its machine says that it works. */
const HEARS_MS = 120_000

/** Whether what a thread's machine is told begins a turn. */
const setsToWork = (body: NoteBody): boolean =>
  body.do === 'person' || body.do === 'wake' || body.do === 'resume' || body.do === 'round' || (body.do === 'message' && !body.options.holdIfIdle) || (body.do === 'thread_message' && body.run) || (body.do === 'budget' && body.approve) || body.do === 'goal_money'

export class HomeThreadRunner extends ThreadRunner {
  readonly far: FarThreads

  constructor(host: ThreadRunnerHost, resolve: (workspaceId: string, projectIdOrSlug: string) => LoadedProject, private readonly options: FarOptions, projects: () => Array<{ workspaceId: string; project: LoadedProject }>) {
    super(host, resolve)
    this.far = new FarThreads({
      line: options.line,
      chats: options.chats,
      dataFolder: options.dataFolder,
      browserFolder: options.browserFolder,
      scratch: options.scratch,
      resolve,
      changed: (workspaceId, projectId) => { host.changed(workspaceId, projectId) },
      push: options.push,
      ...(options.gone ? { gone: options.gone } : {}),
      signIns: async (workspaceId, project, renew) => {
        if (renew) await renewSignIn(project.workspaceRootPath, renew)
        const items = await signInsFor(options.credentials, project.config.id)
        return renew ? items.filter(({ id }) => JSON.stringify(id) === JSON.stringify(renew) || (id.type === renew.type && id.sourceId === renew.sourceId && id.connectionSlug === renew.connectionSlug)) : items
      },
      filesPlaced: (workspaceId, _project, { hasLibrary }) => { if (hasLibrary) host.libraryChanged?.(workspaceId) },
      forgetChat: sessionId => options.chats.deleteSession(sessionId),
      reported: (workspaceId, project, thread, report) => {
        this.afterReport(workspaceId, project, thread.id, report)
        void this.schedule(workspaceId, project.config.id)
      },
      event: (workspaceId, project, thread, type, text, quiet) => { host.onThreadEvent?.(workspaceId, project, thread, type as ThreadEventType, text, quiet) },
      pullRequest: (workspaceId, project, threadId) => { host.prFound?.(workspaceId, project, threadId) },
      looked: (workspaceId, project, threadId) => this.afterEnds(workspaceId, project, threadId).catch((error: unknown) => {
        host.log?.warn(`[threads] ${project.config.slug}: what follows from a pull request of thread ${threadId} that ended was not done: ${error instanceof Error ? error.message : String(error)}`)
      }),
      messageProject: (workspaceId, project, threadId, input) => this.messageProjectFrom({ workspaceId, projectId: project.config.id, threadId }, input as Parameters<ThreadRunner['messageProject']>[1]),
      comesHome: (workspaceId, project, threadId) => this.worksHere(workspaceId, project, threadId),
      cannotStart: (workspaceId, project, thread, seen) => { this.noMachine(workspaceId, project, thread, seen) },
      spentElsewhere: async (workspaceId, project, thread) => {
        const usage = await host.sessions.getProjectUsage?.(workspaceId, project.config.id).catch(() => null)
        return usage ? Math.max(0, usage.spentUsd - this.spentUsdOf(thread)) : undefined
      },
      personOf: (thread) => {
        const id = this.personOfThread(thread)
        return id && (options.isPerson?.(id) ?? true) ? id : null
      },
      isPaused: project => this.pausedFlag(project),
      log: host.log,
      ...(options.timing ? { timing: options.timing } : {}),
    })
    this.far.projects = projects
    options.chats.farSender = (threadId, send) => this.sendInChat(threadId, send)
  }

  /** A message for one of the thread's chats, as its page or another part of the app sent it. Its name is what the chat shows until the machine has it. */
  private sendInChat(threadId: string, { sessionId, message, attachments, storedAttachments, options }: FarSend): string {
    const as: Person | null = options?.author ? { userId: options.author.id, name: options.author.name, role: 'editor' } : null
    // The files lie in the workspace, and the machine fetches them
    const files = attachments?.map(({ base64, text, ...file }) => (file.storedPath ? file : { ...file, ...(base64 ? { base64 } : {}), ...(text ? { text } : {}) }))
    const stored = storedAttachments?.map(({ resizedBase64: _, ...file }) => file)
    const id = this.far.noteTo(threadId, { do: 'call', channel: SEND_MESSAGE, args: [sessionId, message, files ?? null, stored ?? null, options ?? null], as })
    return options?.optimisticMessageId ?? id
  }

  private farThread(workspaceId: string, projectIdOrSlug: string, threadId: string): { project: LoadedProject; thread: FarThread } | undefined {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === threadId)
    return thread && onOwnMachine(thread) ? { project, thread: thread as FarThread } : undefined
  }

  /** The thread has a machine of its own, and is there: what it is told goes there. One that waits for its machine is still in the workspace. */
  private there(workspaceId: string, projectIdOrSlug: string, threadId: string): { project: LoadedProject; thread: FarThread } | undefined {
    const at = this.farThread(workspaceId, projectIdOrSlug, threadId)
    return at && !waitsForMachine(at.thread) ? at : undefined
  }

  /** False: a set of rules has no place for the thread now, and what would set it to work waits until there is one (CTL-6). */
  private note(workspaceId: string, project: LoadedProject, threadId: string, body: NoteBody): boolean {
    const thread = this.threadOf(project, threadId)
    if (setsToWork(body) && !thread.running) {
      if (this.holdBack(workspaceId, project, thread)) {
        this.patch(project, threadId, th => { if (th.heldBack) th.heldBack.waits = [...th.heldBack.waits ?? [], body].slice(-HELD_KEPT) })
        this.host.changed(workspaceId, project.config.id)
        return false
      }
      this.givePlace(project, threadId, Date.now() + HEARS_MS)
    }
    this.far.note(workspaceId, project, threadId, body)
    return true
  }

  protected override async goOnFromRules(workspaceId: string, project: LoadedProject, thread: ThreadRecord): Promise<void> {
    if (!onOwnMachine(thread) || waitsForMachine(thread)) return super.goOnFromRules(workspaceId, project, thread)
    const { stopped, heldBack } = thread as ThreadRecord
    this.patch(project, thread.id, th => { th.heldBack = undefined })
    this.host.changed(workspaceId, project.config.id)
    // Its record says that it stopped until its machine heard this
    if (stopped?.reason === 'rules' && !this.far.waiting(workspaceId, project, thread.id).some(note => note.do === 'resume')) this.note(workspaceId, project, thread.id, { do: 'resume' })
    for (const body of (heldBack?.waits ?? []) as NoteBody[]) {
      this.givePlace(project, thread.id, Date.now() + HEARS_MS)
      this.far.note(workspaceId, project, thread.id, body)
    }
  }

  protected override async stopForRules(workspaceId: string, project: LoadedProject, thread: ThreadRecord, why: string): Promise<void> {
    if (!onOwnMachine(thread)) return super.stopForRules(workspaceId, project, thread, why)
    // It has not begun: it waits for a place in the workspace again
    if (waitsForMachine(thread)) await this.far.leave(workspaceId, project, thread.id)
    else this.far.note(workspaceId, project, thread.id, { do: 'stop', reason: 'rules', why })
  }

  // ─── Its start ────────────────────────────────────────────────────────────

  /** The person or the workstream wants a machine of its own for it, and its work can come back: it has a branch of its own. */
  protected override async startsElsewhere(workspaceId: string, project: LoadedProject, thread: ThreadRecord, folder: string): Promise<boolean> {
    const wants = threadWorksOn(thread, projectThreadSettings(project.config).worksOn)
    if (!wants.own || thread.sessionId || thread.movedFromChat || folder === 'none' || !wantsWorktree(thread)) return false
    const repository = await this.worktrees.repoRootOf(folder)
    if (!repository || !(await this.worktrees.hasCommits(repository))) return false
    if (!(await this.far.isOffered())) return false
    // Stopped or paused while the platform was asked: it gets no machine
    if (!this.stillToStart(workspaceId, project.config.id, thread.id)) return true
    await this.far.begin(workspaceId, project, thread.id, wants.size)
    return true
  }

  /** The platform has no machine for this thread. One that began elsewhere goes on here with all that was handed over. */
  async worksHere(workspaceId: string, project: LoadedProject, threadId: string): Promise<void> {
    const thread = this.threadOf(project, threadId)
    if (!onOwnMachine(thread)) return
    const began = !!thread.sessionId
    const waiting = [...this.far.waiting(workspaceId, project, threadId), ...(thread.heldBack?.waits ?? []) as NoteBody[]]
    await this.bringBack(workspaceId, project, thread as FarThread)
    // The person's choice for it: the workstream's would ask for a machine again
    if (!began) this.patch(project, threadId, th => { th.worksOn = { own: false } })
    this.host.log?.info(`[threads] ${project.config.slug}: thread ${threadId} works on the machine of the workspace`)
    this.host.changed(workspaceId, project.config.id)
    if (!began) {
      void this.schedule(workspaceId, project.config.id)
      return
    }
    for (const note of waiting) {
      try {
        await this.doHere(workspaceId, project, threadId, note)
      } catch (error) {
        this.host.log?.warn(`[threads] thread ${threadId}, back in the workspace, was not given what waited for it (${note.do}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** What waited for the thread's machine, done here. */
  private async doHere(workspaceId: string, project: LoadedProject, threadId: string, note: NoteBody): Promise<void> {
    const { id: projectId } = project.config
    switch (note.do) {
      case 'person': await super.sendFromPerson(workspaceId, projectId, threadId, note.text, note.extra); break
      case 'message': super.messageThread(workspaceId, projectId, threadId, note.text, note.options); break
      case 'wake':
        if (note.from?.sender === 'github') super.notifyFromGitHub(workspaceId, projectId, threadId, note.text)
        else super.wakeWithNote(workspaceId, projectId, threadId, note.text, note.from as Pick<SendMessageOptions, 'sender' | 'actsFor'> | undefined)
        break
      case 'thread_message':
      case 'note': super.noteToThread(project, this.threadOf(project, threadId), note.from, note.text); break
      case 'budget': await super.answerBudget(workspaceId, projectId, threadId, note.approve); break
      case 'resume': await super.resumeStopped(workspaceId, projectId, [threadId], note); break
      case 'models': await super.takeModels(workspaceId, project, this.threadOf(project, threadId), note.models as Parameters<ThreadRunner['takeModels']>[3]); break
      // A page's call: its message is in the words, and nobody waits for the rest
      case 'call': if (note.channel === SEND_MESSAGE && typeof note.args[1] === 'string') await super.sendFromPerson(workspaceId, projectId, threadId, note.args[1], note.as ? { author: { id: note.as.userId, name: note.as.name ?? '' } } : undefined); break
      case 'stop':
      case 'round':
      case 'open':
      case 'goal_money':
      case 'end_merge_grant': break
    }
  }

  /**
   * The thread is in this workspace, with its chats, its branch and what it had not committed: its checkout comes back before its next turn,
   * as after Resolve. Its machine goes.
   */
  async bringBack(workspaceId: string, project: LoadedProject, thread: FarThread): Promise<void> {
    const { handedOver } = thread.machine
    const chats = this.options.chats.sessionIdsOf(workspaceId).filter(id => this.options.chats.farThreadOf(id) === thread.id)
    await this.far.leave(workspaceId, project, thread.id)
    for (const id of chats) await this.options.chats.keepFarSession(id)
    const at = new Date().toISOString()
    const folder = thread.folder || project.config.workingDirectory || ''
    const others = await Promise.all((thread.repos ?? []).map(async repo => (await git(repo.folder, ['rev-parse', '--verify', '--quiet', `${otherChangesRef(thread.id, repo.folder)}^{commit}`])).ok))
    this.patch(project, thread.id, (th) => {
      if (th.running) th.stopped = { reason: 'app_closed', at, ...(threadState(th) === 'needs_you' ? { waited: true } : {}) }
      th.running = undefined
      th.checking = undefined
      if (!th.worktree) return
      if (handedOver) {
        th.worktreeRemovedAt = at
        th.snapshotRef = handedOver.changes && folder ? farChangesRef(th.id) : undefined
        th.repos = th.repos?.map((repo, index) => ({ ...repo, removedAt: at, snapshotRef: others[index] ? otherChangesRef(th.id, repo.folder) : undefined }))
      } else {
        // Nothing of it was handed over: its branch is made again
        th.worktree = undefined
        th.workDir = undefined
        th.branch = undefined
        th.repos = undefined
      }
    })
  }

  private noMachine(workspaceId: string, project: LoadedProject, thread: ThreadRecord, seen: SeenMachine): void {
    const why = NO_MACHINE[seen.problem ?? ''] ?? 'the platform did not say why'
    this.host.log?.warn(`[threads] ${project.config.slug}: the machine of thread ${thread.id} could not start: ${seen.problem ?? 'unknown'}`)
    if (thread.sessionId) return // its pane says it, and Try again or the next message starts it
    void this.far.leave(workspaceId, project, thread.id).then(() => {
      this.finish(workspaceId, project, thread.id, { ...fallbackReport(thread, { reason: 'error' }, false), summary: `Its machine could not start: ${why}.` })
      return this.schedule(workspaceId, project.config.id)
    }).catch((error: unknown) => { this.host.log?.warn(`[threads] ${error instanceof Error ? error.message : String(error)}`) })
  }

  // ─── What is asked of a thread ────────────────────────────────────────────

  override async stop(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void> {
    const at = this.farThread(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.stop(workspaceId, projectIdOrSlug, threadId)
    if (waitsForMachine(at.thread)) {
      await this.far.leave(workspaceId, at.project, threadId)
      return super.stop(workspaceId, projectIdOrSlug, threadId)
    }
    this.note(workspaceId, at.project, threadId, { do: 'stop', reason: 'person' })
  }

  override async stopForCoordinator(workspaceId: string, projectIdOrSlug: string, threadId: string, why: string): Promise<void> {
    const at = this.farThread(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.stopForCoordinator(workspaceId, projectIdOrSlug, threadId, why)
    const { project, thread } = at
    this.assertCoordinatorMayStop(thread, why)
    if (waitsForMachine(thread)) {
      await this.far.leave(workspaceId, project, threadId)
      return super.stopForCoordinator(workspaceId, projectIdOrSlug, threadId, why)
    }
    this.note(workspaceId, project, threadId, { do: 'stop', reason: 'coordinator', why })
  }

  override async resolveThread(workspaceId: string, projectIdOrSlug: string, threadId: string, by: 'person' | 'coordinator' | 'auto' = 'person'): Promise<ThreadRecord> {
    const at = this.farThread(workspaceId, projectIdOrSlug, threadId)
    if (at && waitsForMachine(at.thread) && !at.thread.resolvedAt) await this.far.leave(workspaceId, at.project, threadId)
    else if (at && !at.thread.resolvedAt) {
      const { project, thread } = at
      const current = this.patch(project, threadId, (th) => {
        th.resolvedAt = new Date().toISOString()
        th.resolvedBy = by
      }) ?? thread
      this.host.changed(workspaceId, project.config.id)
      this.resolved(workspaceId, project, current)
      // Its work is handed over, and then its machine goes
      this.far.mayRest(workspaceId, project, threadId)
      void this.schedule(workspaceId, project.config.id)
      return current
    }
    return super.resolveThread(workspaceId, projectIdOrSlug, threadId, by)
  }

  override async reopenThread(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadRecord> {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.reopenThread(workspaceId, projectIdOrSlug, threadId)
    const { project, thread } = at
    const current = this.patch(project, threadId, (th) => {
      th.resolvedAt = undefined
      th.resolvedBy = undefined
    }) ?? thread
    this.host.changed(workspaceId, project.config.id)
    this.refreshWaiters(workspaceId, project)
    return current
  }

  override messageThread(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, options: Parameters<ThreadRunner['messageThread']>[4] = {}): FollowUpDelivery {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.messageThread(workspaceId, projectIdOrSlug, threadId, text, options)
    const { project, thread } = at
    if (thread.resolvedAt) throw new Error(`"${thread.title}" is resolved: reopen it first.`)
    const { actsFor, ...rest } = options
    if (!this.note(workspaceId, project, threadId, { do: 'message', text, options: { ...rest, ...(actsFor ? { actsFor: [...actsFor] } : {}) } })) return 'held'
    if (thread.running) return 'steered'
    const waits = this.isPaused(project) || options.holdIfIdle || (options.runStopped === false && thread.stopped?.reason === 'person') || (!!thread.budget && budgetReached(thread.budget))
    return waits ? 'held' : 'ran'
  }

  override async sendFromPerson(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, extra?: PersonMessageExtra): Promise<'steered' | 'resumed' | 'added' | 'budget'> {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.sendFromPerson(workspaceId, projectIdOrSlug, threadId, text, extra)
    const { project, thread } = at
    if (thread.movedToFolderAt) throw new ThreadTakesNoWords('moved', 'This thread moved back to your folder as a chat. Write to it there.')
    const { chat, ...rest } = extra ?? {}
    const { outside } = rest
    if (!(outside ? outsideMessageText(text) : text.trim())) throw new Error('A message needs words.')
    this.assertTakesWords(project)
    // CTL-13: they wait in a file until the other machine takes them, where its chat looks at them once more
    const { texts: kept } = chat ? { texts: [text] } : await lookAtWords([text], { chat: thread.sessionId ?? workstreamChat(project.config.id), work: [...threadFrom(thread), ...(rest.author ? [`person:${rest.author.id}`] : [])] })
    const isAtBudget = !thread.running && !!thread.budget && budgetReached(thread.budget)
    const noPlace = thread.running ? undefined : this.heldByRules(project, thread)
    if (noPlace && !outside) throw new Error(heldBackRefusal(noPlace))
    if (!noPlace) this.givePlace(project, threadId, Date.now() + HEARS_MS)
    // On the page of its chat the words stay in view, and the page says why they were not sent
    if (chat && isAtBudget) throw new Error('This thread reached its budget. Approve more for it in its workstream, then send this again.')
    this.patch(project, threadId, (th) => {
      th.resolvedAt = undefined
      th.resolvedBy = undefined
      if (outside) takeOutside(th, outside.id)
      for (const one of th.endedPrs ?? []) delete one.resolves
    })
    if (chat) await chat.deliver(text, { ...chat.options, ...rest })
    else this.note(workspaceId, project, threadId, { do: 'person', text: kept[0]!, ...(Object.keys(rest).length ? { extra: rest } : {}) })
    this.host.changed(workspaceId, project.config.id)
    return noPlace ? 'added' : thread.running ? 'steered' : isAtBudget ? 'budget' : 'resumed'
  }

  override notifyFromGitHub(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): boolean {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.notifyFromGitHub(workspaceId, projectIdOrSlug, threadId, text)
    if (at.thread.resolvedAt || !at.thread.sessionId) return false
    this.note(workspaceId, at.project, threadId, { do: 'wake', text, from: { sender: 'github' } })
    return true
  }

  override wakeWithNote(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, from?: Pick<SendMessageOptions, 'sender' | 'actsFor'>): 'sent' | 'added' | 'held' | 'woken' {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.wakeWithNote(workspaceId, projectIdOrSlug, threadId, text, from)
    const { project, thread } = at
    if (thread.resolvedAt) throw new Error('The thread is resolved')
    const isTold = this.note(workspaceId, project, threadId, { do: 'wake', text, ...(from ? { from: { ...(from.sender ? { sender: from.sender as 'app' } : {}), ...(from.actsFor ? { actsFor: [...from.actsFor] } : {}) } } : {}) })
    return !isTold ? 'held' : thread.running ? 'sent' : this.isPaused(project) ? 'held' : 'woken'
  }

  override async answerBudget(workspaceId: string, projectIdOrSlug: string, threadId: string, approve: boolean): Promise<ThreadRecord> {
    const at = this.there(workspaceId, projectIdOrSlug, threadId)
    if (!at) return super.answerBudget(workspaceId, projectIdOrSlug, threadId, approve)
    if (!at.thread.budget?.ask) throw new Error('This thread is not waiting on its budget.')
    this.note(workspaceId, at.project, threadId, { do: 'budget', approve })
    return at.thread
  }

  override giveGoalMoney(workspaceId: string, project: LoadedProject, threadId: string, goal: ThreadGoal): void {
    const isWaiting = waitsForBudget(this.threadOf(project, threadId))
    super.giveGoalMoney(workspaceId, project, threadId, goal)
    // A machine that rests while its thread waits is woken by a note
    if (isWaiting) this.note(workspaceId, project, threadId, { do: 'goal_money' })
  }

  override endMergeGrant(sessionId: string | undefined): boolean {
    const stood = super.endMergeGrant(sessionId)
    const threadId = sessionId && this.options.chats.farThreadOf(sessionId)
    if (threadId) this.far.noteTo(threadId, { do: 'end_merge_grant' })
    return stood
  }

  override async takeModels(workspaceId: string, project: LoadedProject, thread: ThreadRecord, models: Parameters<ThreadRunner['takeModels']>[3]): Promise<void> {
    if (!this.there(workspaceId, project.config.id, thread.id)) return super.takeModels(workspaceId, project, thread, models)
    this.note(workspaceId, project, thread.id, { do: 'models', models })
  }

  protected override noteToThread(project: LoadedProject, thread: ThreadRecord, from: string, text: string): boolean {
    if (!onOwnMachine(thread) || waitsForMachine(thread)) return super.noteToThread(project, thread, from, text)
    this.far.noteTo(thread.id, { do: 'note', from, text })
    return !!(thread as ThreadRecord).running
  }

  protected override toThreadElsewhere(workspaceId: string, project: LoadedProject, recipient: ThreadRecord, message: MessageBetweenThreads): 'steered' | 'ran' | 'held' | undefined {
    if (!onOwnMachine(recipient) || waitsForMachine(recipient)) return undefined
    const { running } = recipient as ThreadRecord
    const { from, text, words, at, run, options } = message
    const isTold = this.note(workspaceId, project, recipient.id, { do: 'thread_message', from, text, words, at, run, ...(options.actsFor ? { actsFor: [...options.actsFor] } : {}) })
    return running ? 'steered' : isTold && run && !this.isPaused(project) ? 'ran' : 'held'
  }

  override async resumeStopped(workspaceId: string, projectIdOrSlug: string, threadIds?: readonly string[], options: { automatic?: boolean } = {}): Promise<string[]> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    const threads = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads
    const chosen = threadIds ? threads.filter(th => threadIds.includes(th.id)) : appClosedThreads(threads)
    const far = chosen.filter(th => onOwnMachine(th))
    if (!far.length) return super.resumeStopped(workspaceId, projectIdOrSlug, threadIds, options)
    const refusal = resumeRefusal({ paused: this.pausedFlag(project), archived: !!project.config.archivedAt })
    if (refusal) throw new Error(refusal)
    const resumed: string[] = []
    for (const thread of far) {
      if (!resumable(thread)) throw new Error(`"${thread.title}" did not stop when Nexgile Code stopped or the workstream was paused, so there is nothing to resume. Write to it instead.`)
      // By itself the machine of a thread does that, at its start
      if (options.automatic) continue
      if (this.note(workspaceId, project, thread.id, { do: 'resume' })) resumed.push(thread.id)
    }
    const here = (threadIds ?? chosen.map(th => th.id)).filter(id => !far.some(th => th.id === id))
    return here.length ? [...resumed, ...await super.resumeStopped(workspaceId, projectIdOrSlug, here, options)] : resumed
  }

  override async resume(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    await super.resume(workspaceId, projectIdOrSlug)
    this.far.projectResumed(this.resolve(workspaceId, projectIdOrSlug).config.id)
  }

  /** A chat of a thread on its own machine: its checkout is there. */
  override async worktreeForChat(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<void> {
    if (!this.farThread(workspaceId, projectIdOrSlug, threadId)) await super.worktreeForChat(workspaceId, projectIdOrSlug, threadId)
  }

  override async appStatuses(workspaceId: string, projectIdOrSlug: string): Promise<ThreadAppStatus[]> {
    const theirs = this.far.apps(this.resolve(workspaceId, projectIdOrSlug).config.id)
    const ours = await super.appStatuses(workspaceId, projectIdOrSlug)
    return theirs.length ? [...ours.filter(app => !theirs.some(one => one.threadId === app.threadId)), ...theirs] : ours
  }

  /** Its app is where it works, and a page's **Run app** goes there (`FarRouter`). Here it would run in a folder that is not the thread's. */
  override async runApp(...args: Parameters<ThreadRunner['runApp']>): Promise<ThreadAppStatus> {
    if (this.farThread(args[0], args[1], args[2])) throw new Error('The app of this thread runs on the machine of the thread, which is not there now.')
    return super.runApp(...args)
  }

  /** SHW-2: its machine shares its app, on the port that it has there. */
  protected override async shareWithRequest(workspaceId: string, project: LoadedProject, thread: ThreadRecord | undefined): Promise<ThreadRecord | undefined> {
    return thread && onOwnMachine(thread) ? thread : super.shareWithRequest(workspaceId, project, thread)
  }

  /** What its machine handed over with its last report. */
  protected override async shownCommit(thread: ThreadRecord, cwd: string): Promise<string> {
    return onOwnMachine(thread) ? thread.machine.handedOver?.commit ?? thread.preview?.commit ?? '' : super.shownCommit(thread, cwd)
  }

  // ─── What follows from it ─────────────────────────────────────────────────

  protected override async changedNothing(project: LoadedProject, thread: ThreadRecord): Promise<boolean> {
    return onOwnMachine(thread) ? !!thread.machine.nothingChanged : super.changedNothing(project, thread)
  }

  override async removeForDelete(workspaceId: string, projectIdOrSlug: string, options: { unpushed?: boolean } = {}): Promise<string[]> {
    const project = this.resolve(workspaceId, projectIdOrSlug)
    for (const thread of readThreadsIndex(project.workspaceRootPath, project.config.slug).threads) {
      if (!onOwnMachine(thread)) continue
      // Its branch stays in the repository, as those of the other threads
      await this.far.settle(workspaceId, project, thread.id)
      const folder = (thread as ThreadRecord).folder || project.config.workingDirectory
      await this.bringBack(workspaceId, project, thread as FarThread)
      if (folder) await dropWork(folder, thread.id).catch(() => undefined)
    }
    return super.removeForDelete(workspaceId, projectIdOrSlug, options)
  }
}
