/**
 * The end of a budget in money in a chat (CTL-1, docs/cloud/budgets.md, "In a workspace"). The cloud runner knows the budgets and says here when one is at its
 * end; on the desktop nobody does, and nothing of this happens.
 *
 * - A turn that would begin then is not begun: the message stays, and under it stands whose budget it is and when the work goes on.
 * - A turn that is under way ends before its next request to a model: what the agent did and wrote stays.
 * - The chat then waits. When a new day, week or month begins, or somebody raises the budget, it goes on by itself: the messages that were not begun are
 *   answered, or the agent carries on where it stopped. A thread is taken up by its project; a session of Specs or Studio, a project's coordinator or a
 *   sub-task whose parent waits for its answer by whoever sent it the message.
 * - A run of an automation that would begin a chat then is left out, and its history says why: the next one comes by itself.
 */
import type { BudgetEndNotice, BudgetWait, Message } from '@nexgile/core/types'
import { BUDGET_END_ENGLISH, budgetEndLine, budgetEndWords } from '@nexgile/shared/budgets'
import { i18n } from '@nexgile/shared/i18n/instance'
import { generateMessageId, type SendMessageOptions } from '@nexgile/shared/protocol'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { translated } from './project-usage'
import { sessionLog } from './runtime'
import { noteMessagePersons, noteTurnPersons, noteWaitingPersons } from './turn-persons'

/** Asked before a turn: the budget that is at its end for whoever the session works for, or null. */
export type TurnBudgets = (sessionId: string, isAskedAgain?: boolean) => Promise<BudgetEndNotice | null>
/** A run of an automation before it has a chat. Without a model it takes the one of its connection, and without a connection the one that new chats take. */
export interface RunToBegin {
  automationId: string
  connection?: string | undefined
  model?: string | undefined
}
export type RunBudgets = (run: RunToBegin) => Promise<BudgetEndNotice | null>
let budgets: TurnBudgets | null = null
let budgetsOfRuns: RunBudgets | null = null
export function setTurnBudgets(next: TurnBudgets | null, ofRuns: RunBudgets | null = null): void {
  budgets = next
  budgetsOfRuns = ofRuns
}

/** What the agent reads when it goes on (hidden: the person did not write it). */
export const BUDGET_GO_ON_MESSAGE = 'Your last turn was stopped because a budget for AI models was used up, not by the user. There is money again: carry on where you stopped. First check what was already done.'

const FROM_THE_APP = { hidden: true, sender: 'app' } as const satisfies SendMessageOptions

type Queued = ManagedSession['messageQueue'][number]
/** How a waiting message was sent. After a restart only what the chat's file says is left of it. */
const sentWith = new WeakMap<Message, SendMessageOptions>()

const unread = (managed: ManagedSession): Message[] =>
  (managed.budgetWait?.messages ?? []).flatMap(id => managed.messages.find(message => message.id === id && message.role === 'user') ?? [])

/** Before a turn with these messages: the budget at its end. One that cannot be asked now stops nothing. */
export async function budgetEndBefore(managed: ManagedSession, sent: readonly Message[], isAskedAgain = false): Promise<BudgetEndNotice | null> {
  if (!budgets) return null
  const waiting = unread(managed)
  for (const message of waiting) noteWaitingPersons(managed, message)
  const words = [...waiting.filter(message => !sent.includes(message)), ...sent]
  if (words.length > 0) noteTurnPersons(managed, words)
  return budgetEndOf(managed.id, isAskedAgain)
}

export async function budgetEndOf(sessionId: string, isAskedAgain = false): Promise<BudgetEndNotice | null> {
  try {
    return (await budgets?.(sessionId, isAskedAgain)) ?? null
  } catch (error) {
    sessionLog.warn(`Session ${sessionId}: its budget could not be asked: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

const say = (key: string, values: Record<string, string> = {}): string =>
  translated(key, (BUDGET_END_ENGLISH[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? ''), values)

/** For a reader whose app is older than this notice, and for whoever reads the chat as text: without the amount, which is one person's to know. */
/** Why a run of an automation begins no chat now, for its history, or null. A budget that cannot be asked now stops nothing: the chat asks again. */
export async function runHasNoMoney(run: RunToBegin): Promise<string | null> {
  try {
    const end = await budgetsOfRuns?.(run)
    return end ? `Not started: ${budgetEndLine(end, { say, language: i18n.language || 'en', isOwn: false })}` : null
  } catch (error) {
    sessionLog.warn(`Automation ${run.automationId}: its budget could not be asked: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

export function budgetEndText(end: BudgetEndNotice): string {
  const { title, text } = budgetEndWords(end, { say, language: i18n.language || 'en', isOwn: false })
  return `${title} ${text}`
}

/** Whether this session itself goes on, with what waited in it. */
const waits = (managed: ManagedSession, isCut: boolean): boolean =>
  managed.work?.goesOnBy !== 'sender' && (isCut || managed.work?.goesOnBy === 'thread' || !managed.triggeredBy)

function note(manager: SessionManager, managed: ManagedSession, end: BudgetEndNotice): string {
  const text = budgetEndText(end)
  // A chat that tries again and is refused again says it once
  const last = managed.messages.findLast(message => !message.hidden)
  if (last?.budgetEnd && last.budgetEnd.scope === end.scope && last.budgetEnd.work === end.work && last.budgetEnd.resetsAt === end.resetsAt) return text
  const notice: Message = { id: generateMessageId(), role: 'info', content: text, timestamp: manager.monotonic(), infoLevel: 'warning', budgetEnd: end }
  managed.messages.push(notice)
  manager.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'warning', timestamp: notice.timestamp, budgetEnd: end }, managed.workspace.id)
  return text
}

/** The open chats show whether it waits, without what waits. */
function setWait(manager: SessionManager, managed: ManagedSession, wait: BudgetWait | undefined): void {
  const shown = (of: BudgetWait | undefined) => (of ? { until: of.until, ...(of.isCut ? { isCut: true } : {}), ...(of.isLeft ? { isLeft: true } : {}), ...(of.isOfThread ? { isOfThread: true } : {}) } : null)
  const [was, is] = [shown(managed.budgetWait), shown(wait)]
  managed.budgetWait = wait
  if (JSON.stringify(was) !== JSON.stringify(is)) manager.sendEvent({ type: 'session_metadata_changed', sessionId: managed.id, changes: { budgetWait: is } }, managed.workspace.id)
}
const ofThread = (managed: ManagedSession) => (managed.work?.goesOnBy === 'thread' ? { isOfThread: true } : {})

/** A turn that does not begin. What else is in the queue would not either: it waits with it. */
export async function refuseAtBudget(this: SessionManager, managed: ManagedSession, sent: readonly Message[], options: SendMessageOptions | undefined, end: BudgetEndNotice): Promise<void> {
  const [first] = sent
  if (first && options) sentWith.set(first, options)
  const later = managed.messageQueue.splice(0).flatMap(entry => {
    const message = managed.messages.find(({ id }) => id === entry.messageId)
    if (!message) return []
    if (entry.options) sentWith.set(message, entry.options)
    message.isQueued = false
    this.sendEvent({ type: 'user_message', sessionId: managed.id, message, status: 'accepted', optimisticMessageId: entry.optimisticMessageId }, managed.workspace.id)
    return [message]
  })
  const all = [...unread(managed), ...sent, ...later].filter((message, at, list) => message.content !== BUDGET_GO_ON_MESSAGE && list.indexOf(message) === at)
  const notes = Object.fromEntries(all.flatMap(message => {
    const turnNote = sentWith.get(message)?.turnNote ?? managed.budgetWait?.notes?.[message.id]
    return turnNote ? [[message.id, turnNote]] : []
  }))
  if (waits(managed, !!managed.budgetWait?.isCut)) {
    setWait(this, managed, {
      until: end.resetsAt,
      ...(managed.budgetWait?.isCut ? { isCut: true } : {}),
      ...ofThread(managed),
      ...(all.length > 0 ? { messages: all.map(({ id }) => id) } : {}),
      ...(Object.keys(notes).length > 0 ? { notes } : {}),
    })
  }
  managed.turnBudgetEnd = undefined
  managed.turnLimitNotice = undefined
  const text = note(this, managed, end)
  this.persistSession(managed)
  await this.flushSession(managed.id)
  this.sendEvent({ type: 'complete', sessionId: managed.id }, managed.workspace.id)
  this.emitSessionComplete({ sessionId: managed.id, workspaceId: managed.workspace.id, reason: 'error', finalText: text, refused: true, budgetEnd: end, ...(managed.budgetWait ? { goesOn: true } : {}), tokenUsage: managed.tokenUsage })
}

/** The running turn asks for a model and there is no money: say why, then stop as the person's Stop does (what the agent wrote stays). */
export async function stopTurnAtBudget(this: SessionManager, sessionId: string, end: BudgetEndNotice): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (!managed?.isProcessing || managed.stopRequested || managed.turnBudgetEnd) return
  managed.turnBudgetEnd = { ...end, isCut: true }
  managed.turnLimitNotice = note(this, managed, managed.turnBudgetEnd)
  if (waits(managed, true)) setWait(this, managed, { until: end.resetsAt, isCut: true, ...ofThread(managed) })
  this.persistSession(managed)
  sessionLog.warn(`Session ${managed.id}: the ${end.scope} budget of the ${end.period} is used up, and its turn is stopped`)
  await this.cancelProcessing(managed.id)
}

/** A turn begins: the session waits no more. */
export function endBudgetWait(manager: SessionManager, managed: ManagedSession): void {
  managed.turnBudgetEnd = undefined
  setWait(manager, managed, undefined)
}

/** The person does not want it to go on by itself. What waited goes with the next message. */
export function leaveBudgetWait(this: SessionManager, sessionId: string): void {
  const managed = this.sessions.get(sessionId)
  // A thread is stopped, paused or resolved in its project
  if (!managed?.budgetWait || managed.budgetWait.isLeft || managed.budgetWait.isOfThread) return
  setWait(this, managed, { ...managed.budgetWait, isLeft: true })
  this.persistSession(managed)
}

/** When it goes on by itself, and nobody else does it for it. */
const dueAt = (managed: ManagedSession): number | null =>
  managed.budgetWait && !managed.budgetWait.isLeft && !managed.isProcessing && !managed.isArchived && managed.work?.goesOnBy === undefined ? Date.parse(managed.budgetWait.until) || 0 : null

/** When the first chat that waits goes on, for a workspace that sleeps until then. */
export function nextBudgetWait(sessions: Iterable<ManagedSession>): number | null {
  let next: number | null = null
  for (const managed of sessions) {
    const at = dueAt(managed)
    if (at !== null && (next === null || at < next)) next = at
  }
  return next
}

/** Goes on with the chats whose wait is over; `isAll`: a budget was changed, so that each one asks again. */
export async function goOnAfterBudget(this: SessionManager, isAll = false): Promise<number> {
  let started = 0
  for (const managed of [...this.sessions.values()]) {
    const at = dueAt(managed)
    if (at === null || (!isAll && at > Date.now())) continue
    if ((await goOnWith.call(this, managed.id)).state === 'started') started += 1
  }
  return started
}

/** `started`: a turn begins with what waited. `nothing`: nothing waited, and no budget stands in the way. */
export type WentOn = { state: 'started' | 'nothing' } | { state: 'ended'; end: BudgetEndNotice }

/** Goes on with one session, unless a budget is still at its end: then it waits for the new time. `isAsked`: a person says that there is more now. */
export async function goOnWith(this: SessionManager, sessionId: string, isAsked = false): Promise<WentOn> {
  const managed = this.sessions.get(sessionId)
  if (!managed || managed.isProcessing) return { state: 'nothing' }
  await this.ensureMessagesLoaded(managed)
  const end = await budgetEndBefore(managed, [], isAsked)
  if (managed.isProcessing) return { state: 'nothing' }
  if (end) {
    if (managed.budgetWait && managed.budgetWait.until !== end.resetsAt) {
      setWait(this, managed, { ...managed.budgetWait, until: end.resetsAt })
      this.persistSession(managed)
    }
    return { state: 'ended', end }
  }
  if (!sendUnread(this, managed)) return { state: 'nothing' }
  sessionLog.info(`Session ${sessionId}: there is money again, and it goes on`)
  return { state: 'started' }
}

/**
 * A message arrives while others wait, and there is money (the person took a model that costs nothing, say): the agent reads all of them, in their order.
 * True: the queue sends it with them.
 */
export function sendWithUnread(manager: SessionManager, managed: ManagedSession, message: Message, payload: Queued): boolean {
  if (!managed.budgetWait || unread(managed).every(one => one === message)) return false
  sendUnread(manager, managed, payload)
  return true
}

/** One turn for all that no turn has read; an agent that was stopped hears first that it goes on. */
function sendUnread(manager: SessionManager, managed: ManagedSession, and?: Queued): boolean {
  const wait = managed.budgetWait
  const messages = unread(managed).filter(({ id }) => id !== and?.messageId)
  setWait(manager, managed, undefined)
  const queue: Queued[] = messages.map(message => {
    noteWaitingPersons(managed, message)
    const turnNote = wait?.notes?.[message.id]
    const options: SendMessageOptions = sentWith.get(message) ?? {
      ...(message.hidden ? { hidden: true } : {}),
      ...(message.sender ? { sender: message.sender } : {}),
      ...(message.badges ? { badges: message.badges } : {}),
      ...(turnNote ? { turnNote } : {}),
    }
    return { message: message.content, messageId: message.id, attachments: undefined, storedAttachments: message.attachments, options }
  })
  if (and) queue.push(and)
  if (wait?.isCut) {
    const goOn: Message = { id: generateMessageId(), role: 'user', content: BUDGET_GO_ON_MESSAGE, timestamp: manager.monotonic(), ...FROM_THE_APP }
    managed.messages.push(goOn)
    noteMessagePersons(managed, goOn, FROM_THE_APP)
    queue.unshift({ message: goOn.content, messageId: goOn.id, options: FROM_THE_APP })
  }
  if (queue.length === 0) {
    if (wait) manager.persistSession(managed) // what waited was taken back
    return false
  }
  // One that is more than words has a turn of its own
  const isPlain = ({ message, attachments, storedAttachments, options }: Queued) => !attachments?.length && !storedAttachments?.length && !options?.turnNote && !options?.skillSlugs?.length && !message.trimStart().startsWith('/')
  queue.forEach((entry, at) => {
    const before = queue[at - 1]
    if (before && isPlain(entry) && !before.message.trimStart().startsWith('/')) entry.mergeWith = before
  })
  managed.messageQueue.unshift(...queue)
  manager.persistSession(managed)
  manager.processNextQueuedMessage(managed.id)
  return true
}
