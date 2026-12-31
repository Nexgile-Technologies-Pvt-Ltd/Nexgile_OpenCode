/**
 * The runner of the one thread that this machine is for (MCH-2). It runs the thread as any runner does; `doNote` is what the workspace hands
 * on: each is one of the runner's own steps, done here where the thread is.
 */
import { keepPersonSaid, readThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import { MESSAGE_LIMITS } from '@nexgile/shared/threads/waits'
import type { LoadedProject } from '@nexgile/shared/projects'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { ThreadRunner } from '../runner'
import type { Note } from './protocol'

export class GuestThreadRunner extends ThreadRunner {
  /** Does what a note says, but for a page's call and a run's round, which are the service's. */
  async doNote(workspaceId: string, projectId: string, threadId: string, note: Note): Promise<void> {
    const project = this.resolve(workspaceId, projectId)
    const thread = this.threadOf(project, threadId)
    switch (note.do) {
      case 'person':
        await this.sendFromPerson(workspaceId, projectId, threadId, note.text, note.extra)
        break
      case 'message':
        this.messageThread(workspaceId, projectId, threadId, note.text, note.options)
        break
      case 'note':
        this.noteToThread(project, thread, note.from, note.text)
        break
      case 'wake':
        if (note.from?.sender === 'github') this.notifyFromGitHub(workspaceId, projectId, threadId, note.text)
        else this.wakeWithNote(workspaceId, projectId, threadId, note.text, note.from as Pick<SendMessageOptions, 'sender' | 'actsFor'> | undefined)
        break
      case 'thread_message':
        this.fromAnotherThread(workspaceId, project, thread, note)
        break
      case 'stop':
        if (note.reason === 'coordinator') await this.stopForCoordinator(workspaceId, projectId, threadId, note.why ?? '')
        else if (note.reason === 'rules') await this.stopForRules(workspaceId, project, thread, note.why ?? '')
        else await this.stop(workspaceId, projectId, threadId)
        break
      case 'resume':
        await this.resumeStopped(workspaceId, projectId, [threadId], { automatic: note.automatic })
        break
      case 'budget':
        await this.answerBudget(workspaceId, projectId, threadId, note.approve)
        break
      case 'goal_money':
        this.goalMoneyCame(workspaceId, project, [threadId])
        break
      case 'end_merge_grant':
        this.endMergeGrant(thread.sessionId)
        break
      case 'models':
        await this.takeModels(workspaceId, project, thread, note.models as Parameters<ThreadRunner['takeModels']>[3])
        break
      case 'open':
      case 'call':
      case 'round':
        break
    }
    await this.handed(threadId)
  }

  /** A person's words that its chat did not take: they go with its next turn. */
  keepWords(workspaceId: string, projectId: string, threadId: string, text: string, replyTo?: string): void {
    const project = this.resolve(workspaceId, projectId)
    this.patch(project, threadId, th => { th.pendingNotes = [...(th.pendingNotes ?? []), `The person wrote${replyTo ? ` (in answer to: "${replyTo.slice(0, 300)}")` : ''}:\n${text}`].slice(-20) })
    this.host.changed(workspaceId, projectId)
  }

  /** Another thread's words, which its workspace checked: as `messageProjectFrom` gives them to a thread beside it. */
  private fromAnotherThread(workspaceId: string, project: LoadedProject, thread: ThreadRecord, note: Extract<Note, { do: 'thread_message' }>): void {
    const options: SendMessageOptions = { sender: 'thread', ...(note.actsFor ? { actsFor: note.actsFor } : {}) }
    if (thread.running && thread.sessionId && this.bySession.has(thread.sessionId)) {
      void this.host.sessions.sendMessage(thread.sessionId, note.words, undefined, undefined, options).catch((error: unknown) => {
        this.host.log?.warn(`[threads] could not message thread ${thread.id}: ${error instanceof Error ? error.message : String(error)}`)
      })
    } else if (note.run && thread.sessionId) this.runWith(workspaceId, project, thread, note.words, options)
    else {
      this.patch(project, thread.id, th => { th.inbox = [...(th.inbox ?? []), { from: note.from, text: note.text, at: note.at }].slice(-MESSAGE_LIMITS.inbox) })
      this.host.changed(workspaceId, project.config.id)
    }
  }

  /** The machine stopped after a person's words were on the thread's record and before its chat had them: they come once more. */
  takeBackSaid(workspaceId: string, projectId: string, threadId: string, words: string, since: string): void {
    const [again] = keepPersonSaid(undefined, words, since)
    this.patch(this.resolve(workspaceId, projectId), threadId, (th) => {
      const last = th.personSaid?.at(-1)
      if (last && again && last.text === again.text && last.at >= since) th.personSaid = th.personSaid!.slice(0, -1)
    })
  }

  /** Whether the thread's record has the note's words already: they wait there for its next turn. */
  isHeld(workspaceId: string, projectId: string, threadId: string, note: Note): boolean {
    const { workspaceRootPath: root, config } = this.resolve(workspaceId, projectId)
    const thread = readThreadsIndex(root, config.slug).threads.find(th => th.id === threadId)
    if (!thread || !('text' in note)) return false
    return !!thread.pendingNotes?.includes(note.text) || !!thread.inbox?.some(message => message.text === note.text) || (!thread.sessionId && thread.task.endsWith(note.text))
  }

  /** SHW-2: the workspace writes the address of the app into the pull request (`HomeThreadRunner.shownCommit`). Two who write into one text undo each other's words. */
  protected override linkPreview(): Promise<boolean> {
    return Promise.resolve(true)
  }
}
