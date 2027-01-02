/**
 * A turn that never ended, because Nexgile or the cloud workspace it runs in stopped while the agent worked.
 *
 * The session's file says while a turn is under way (`turnInFlight`: when it began, and which process runs it). A start
 * that still finds it, with that process gone, knows the turn was cut off: the chat then says so under what the agent
 * got to, and the model learns it with the person's next message. Without this the chat just ended after the last
 * command, as if the agent had nothing more to say.
 *
 * Threads and their coordinators have their own words for it (`threads/`: a thread is resumed, the project chat says that
 * the coordinator was cut off and offers Retry), and nobody reads a hidden session, so neither gets the note.
 *
 * A message is in the chat some seconds before the agent has it: its program starts first. The stop may come in between, and then
 * the chat goes on with an agent that never read what it was asked. So the file also names the messages that are on their way
 * (`unheard`), until the agent has them, and the next turn gives it those too. The same goes for a Stop of the person that comes before
 * the agent has read anything: the chat shows the message, so "go on" means it.
 *
 * A turn may also stand there because the agent asked the person something (`waitedFor`, written at the stop). That question is gone with
 * the process, so the chat repeats it: an answer goes on from there, and the agent knows what it belongs to.
 */
import { isSandboxForced } from '@nexgile/shared/sandbox/settings'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { Session } from '@nexgile/shared/protocol'
import type { AgentEvent } from '@nexgile/shared/agent'
import { aboutAttached } from '@nexgile/shared/utils/attached-file'
import type { TurnWaitedFor } from '@nexgile/shared/sessions'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { ManagedSession } from './managed-session'
import { processIsGone, thisProcess, type ProcessMark, type ProcessProbe } from './process-mark'
import { outsideNoteOf } from './turn-helpers'
import { translated } from './project-usage'
import { sessionLog } from './runtime'

export const UNFINISHED_TURN_NOTICE = 'This answer is not finished: Nexgile stopped while the agent was working. Send a message to continue from here.'
export const UNFINISHED_TURN_NOTICE_CLOUD = 'This answer is not finished: the workspace stopped while the agent was working. Send a message to continue from here.'

export const unansweredNotice = (question: string): string => `Nexgile stopped while the agent waited for your answer. It had asked: “${question}” Write your answer, and it goes on from here.`
export const unapprovedNotice = (what: string): string => `Nexgile stopped while the agent waited for your permission for this: “${what}”. Nothing of it was done. Write “go on”, and it asks you again.`

/** What the model is told with the next message (in <system-reminder> tags, not part of the stored message). */
export const UNFINISHED_TURN_REMINDER = 'Your previous turn was cut off because the application stopped, not by the user: its answer is incomplete, and a command that was running then did not finish. If the new message asks you to go on, first check what was already done.'

export interface TurnInFlight extends ProcessMark {
  /** When the turn began (ms). The mark names the process that runs it. */
  startedAt: number
  /** What it waited for when its process stopped. */
  waitedFor?: TurnWaitedFor
}

/** A turn that was cut off. */
export type TurnCutOff = Pick<TurnInFlight, 'waitedFor'>

const WAITED_FOR_MAX = 300

/** What a chat asks the person just now, in one line; nothing when it only works. */
export function waitedForOf({ pendingPermissions, pendingUserQuestions, pendingElicitations }: Pick<Session, 'pendingPermissions' | 'pendingUserQuestions' | 'pendingElicitations'>): TurnWaitedFor | undefined {
  const line = (text: string) => {
    const clean = redactSecretsInText(text).replace(/\s+/g, ' ').trim()
    return clean.length > WAITED_FOR_MAX ? `${clean.slice(0, WAITED_FOR_MAX - 1).trimEnd()}…` : clean
  }
  const [permission] = pendingPermissions ?? []
  if (permission) return { id: permission.requestId, kind: 'approval', text: line(permission.command || permission.description || permission.toolName) }
  const [question] = pendingUserQuestions ?? []
  if (question) return { id: question.requestId, kind: 'question', text: line(question.kind === 'followup' ? question.question : question.questions.map(one => one.question).join(' ')) }
  const [form] = pendingElicitations ?? []
  return form && { id: form.requestId, kind: 'question', text: line(form.message) }
}

/** For the model, beside the next message: how its last turn ended. */
export function unfinishedTurnReminder({ waitedFor }: TurnCutOff): string {
  if (!waitedFor) return UNFINISHED_TURN_REMINDER
  const what = JSON.stringify(waitedFor.text)
  return `${UNFINISHED_TURN_REMINDER} ${waitedFor.kind === 'question'
    ? `You had asked the user this and waited for the answer: ${what}. Read the new message as the answer if it can be one, and otherwise ask again if you still need it.`
    : `You waited for the user's permission for this: ${what}. It was neither given nor refused, and the new message does not give it by itself: if you still need it, do the same call again, and the user is asked.`}`
}

/** Whether the stored turn was cut off: this process does not run it, and no other one can. */
export function turnWasCutOff(managed: Pick<ManagedSession, 'turnInFlight' | 'isProcessing'>, probe?: ProcessProbe): boolean {
  const turn = managed.turnInFlight
  if (!turn || managed.isProcessing) return false
  return processIsGone(turn, probe)
}

/**
 * Whether the chat's last message is in the file and its turn is not: the stop came between the two. Without messages (they are not
 * loaded) by what the file's head says.
 */
export function turnNeverBegan(
  { unheard, turnInFlight, isProcessing, messages, lastMessageRole }: Pick<ManagedSession, 'unheard' | 'turnInFlight' | 'isProcessing' | 'messages' | 'lastMessageRole'>,
  probe?: ProcessProbe,
): boolean {
  const { pid, born } = thisProcess()
  const isGivenNow = born !== undefined && unheard?.pid === pid && unheard.born === born
  if (!unheard || unheard.stopped || turnInFlight || isProcessing || isGivenNow || !processIsGone(unheard, probe)) return false
  const last = messages.findLast(m => !m.isQueued)
  return last ? last.role === 'user' && unheard.ids.includes(last.id) : lastMessageRole === 'user'
}

/**
 * Called once a session's messages are read from disk: adds the note to a chat whose turn was cut off, or did not begin any more. True
 * when the session changed and must be written again.
 */
export function noteUnfinishedTurn(managed: ManagedSession, now: () => number): boolean {
  if (!turnWasCutOff(managed) && !turnNeverBegan(managed)) return false
  const waitedFor = managed.turnInFlight?.waitedFor
  managed.turnInFlight = undefined
  managed.turnCutOff = { ...(waitedFor && { waitedFor }) }
  sessionLog.info(`Session ${managed.id}: its last turn was cut off when the process that ran it stopped`)
  if (managed.hidden || managed.modeLocked) return true
  const notice: Message = { id: generateMessageId(), role: 'info', content: noticeOf(waitedFor), timestamp: now(), infoLevel: 'warning' }
  // Before messages that were waiting for the turn to end: they are sent next
  const waiting = managed.messages.findIndex(m => m.role === 'user' && m.isQueued === true)
  if (waiting < 0) managed.messages.push(notice)
  else managed.messages.splice(waiting, 0, notice)
  return true
}

function noticeOf(waitedFor: TurnWaitedFor | undefined): string {
  const inCloud = isSandboxForced()
  if (waitedFor?.kind === 'question') return translated(inCloud ? 'chat.unfinishedTurn.questionCloud' : 'chat.unfinishedTurn.questionApp', unansweredNotice(waitedFor.text), { question: waitedFor.text })
  if (waitedFor) return translated(inCloud ? 'chat.unfinishedTurn.approvalCloud' : 'chat.unfinishedTurn.approvalApp', unapprovedNotice(waitedFor.text), { what: waitedFor.text })
  return inCloud ? translated('chat.unfinishedTurn.cloud', UNFINISHED_TURN_NOTICE_CLOUD) : translated('chat.unfinishedTurn.app', UNFINISHED_TURN_NOTICE)
}

/** The mark names the process that gives them. */
export interface UnheardMessages extends ProcessMark {
  /** In the order in which they were given. */
  ids: string[]
  /** How many of them, the last ones, were sent into the turn under way: the agent reads them at its next step. */
  joined?: number
  /** Those of them that the person stopped before the agent had read them. */
  stopped?: string[]
}

const stoppedOf = ({ unheard }: Pick<ManagedSession, 'unheard'>) => (unheard?.stopped ? { stopped: unheard.stopped } : {})

/** A turn is about to give the agent these messages. Whatever a stopped process, or a stopped turn of this one, did not get to give stays with them. */
export function noteGiven(managed: ManagedSession, ids: readonly string[]): void {
  const missed = managed.unheard && processIsGone(managed.unheard) ? managed.unheard.ids : []
  managed.unheard = { ids: [...new Set([...missed, ...ids])], ...thisProcess(), ...stoppedOf(managed) }
}

/** The turn is over: with its answer, with an error that the chat shows, or because the person stopped it. */
export function noteTurnEnded(managed: ManagedSession): void {
  const ids = managed.stopRequested ? managed.unheard?.ids : undefined
  managed.unheard = ids && { ids, ...thisProcess(), stopped: ids }
}

/** The same for a message that was sent into the turn under way. */
export function noteJoined(managed: ManagedSession, id: string): void {
  const { ids, joined = 0 } = managed.unheard ?? { ids: [] }
  managed.unheard = { ids: [...ids, id], ...thisProcess(), joined: joined + 1, ...stoppedOf(managed) }
}

/**
 * The agent has what it was given. `said`: its program says so, for one message after the other. Else the first thing that it writes
 * shows it, which tells nothing of the messages that joined the turn: they stay until the turn ends. True when something changed.
 */
export function noteHeard(managed: ManagedSession, said: boolean): boolean {
  const { ids, joined = 0 } = managed.unheard ?? { ids: [] }
  const left = ids.length > joined ? joined : said ? joined - 1 : joined
  if (left < 0 || left === ids.length) return false
  managed.unheard = left === 0 ? undefined : { ids: ids.slice(-left), ...thisProcess(), joined: left }
  return true
}

/** What an agent says before it has read anything: of its start, or that there was none. */
const SAYS_NOTHING: ReadonlySet<AgentEvent['type']> = new Set(['status', 'info', 'error', 'typed_error', 'complete'])

/** Whether an event of the turn shows that the agent has the messages. One that says so itself (`onPromptHeard`) does it earlier. */
export const showsHeard = (event: Pick<AgentEvent, 'type'>): boolean => !SAYS_NOTHING.has(event.type)

/**
 * For the model, beside the message of this turn: the messages before it that a stop kept from it, or null. An agent that has them after
 * all (the stop came just then) is told not to do them twice, and what the person stopped it does not begin by itself. One that waits in
 * the queue again gets a turn of its own.
 */
export function missedMessagesNote(managed: Pick<ManagedSession, 'unheard' | 'messages'>, now: readonly string[]): string | null {
  const texts = new Set(now.map(id => managed.messages.find(m => m.id === id)?.content))
  const missed = (managed.unheard?.ids ?? [])
    .filter(id => !now.includes(id))
    .flatMap(id => managed.messages.find(m => m.id === id && m.role === 'user' && !m.isQueued) ?? [])
    .filter(m => !texts.has(m.content))
  const isStopped = (m: Message) => managed.unheard?.stopped?.includes(m.id) === true
  const notes = [cutOffNote(missed.filter(m => !isStopped(m))), stoppedNote(missed.filter(isStopped))].filter(note => note !== null)
  return notes.length ? notes.join('\n\n') : null
}

function cutOffNote(missed: Message[]): string | null {
  if (missed.length === 0) return null
  const one = missed.length === 1
  return [
    `<system-reminder>The application stopped just when you were given ${one ? 'an earlier message' : `${missed.length} earlier messages`} of the user, so you may never have read ${one ? 'it. It stands' : 'them. They stand'} below in full and still ${one ? 'counts: it belongs' : 'count: they belong'} before the new message above. If ${one ? 'it is' : 'they are'} already in this conversation, do not do ${one ? 'it' : 'them'} twice.</system-reminder>`,
    ...missed.map(inFull),
  ].join('\n\n')
}

function stoppedNote(missed: Message[]): string | null {
  if (missed.length === 0) return null
  const one = missed.length === 1
  return [
    `<system-reminder>The user stopped you before you had read ${one ? 'an earlier message. It stands' : `${missed.length} earlier messages. They stand`} below in full, so that you know what the user means. Do what the new message above says. What ${one ? 'the earlier one asks' : 'the earlier ones ask'} you do only when the new one wants it, for example with "go on".</system-reminder>`,
    ...missed.map(inFull),
  ].join('\n\n')
}

function inFull(m: Message): string {
  const files = (m.attachments ?? []).flatMap(file => aboutAttached({ ...file, mimeType: undefined }) ?? [])
  const note = outsideNoteOf(m)
  return [
    '<earlier_message>',
    m.content.replaceAll(/<(\/?earlier_message)/gi, '&lt;$1'),
    ...files,
    '</earlier_message>',
    ...(note ? [`<system-reminder>${note}</system-reminder>`] : []),
  ].join('\n')
}
