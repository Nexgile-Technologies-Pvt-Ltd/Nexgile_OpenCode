/**
 * One chat as the program shows it. Its state comes out of the same functions as in the app (`processEvent`, `groupMessagesByTurn`), so
 * a chat reads the same in both. Knows nothing of a screen: `-p`, the plain reading and the full screen all use it.
 */
import { processEvent } from '@nexgile/app-ui/renderer/event-processor/processor.ts'
import type { AgentEvent, SessionState } from '@nexgile/app-ui/renderer/event-processor/types.ts'
import type { Message, PermissionRequest, StoredAttachment } from '@nexgile/core/types'
import type { FileAttachment } from '@nexgile/shared/utils/files'
import { groupMessagesByTurn, type ActivityItem, type AssistantTurn, type Turn } from '@nexgile/ui/chat/turn-utils'
import type { CredentialResponse, McpElicitationRequest, PermissionResponseOptions, SendMessageOptions, Session, SessionCommand, SessionEvent, UserQuestionAnswer, UserQuestionRequest } from '@nexgile/shared/protocol'
import { EngineGoneError, type EngineConnection } from '../engine/connection'
import { t, useAppWords } from '../words'

// Before the app's functions put anything of a chat into words: without them each step would be an empty line
useAppWords()

/** What waits for the person, the oldest first. */
export type Ask =
  | { kind: 'permission'; id: string; request: PermissionRequest }
  | { kind: 'question'; id: string; request: UserQuestionRequest }
  | { kind: 'form'; id: string; request: McpElicitationRequest }
  /** A plan that waits for a yes, or for words about it */
  | { kind: 'plan'; id: string; message: Message; isPlanExit: boolean }
  /** A hook wants to know whether it may run after the turn */
  | { kind: 'hook'; id: string; message: Message }
  /** A source needs a sign-in or a key before the work goes on */
  | { kind: 'sign-in'; id: string; message: Message }

export interface ChatEvents {
  /** Something changed that is shown. */
  change(): void
  /** A turn ended, however it ended. */
  end?(): void
  /** The chat gives words back to the message box (what waited when it was stopped, a restored prompt). */
  giveBack?(text: string): void
  /** Any event as it came, for a reader that writes them on. */
  event?(event: SessionEvent): void
}

const CARD_EVENTS = new Set<SessionEvent['type']>(['plan_submitted', 'user_message', 'hook_confirm', 'auth_request', 'auth_completed', 'messages_truncated', 'messages_restored'])

/** The newest message of the person. An engine that is killed may take it along before it is written down. */
interface Sent {
  id: string
  text: string
  options: SendMessageOptions
  files: SentFiles
}

/** Files that go along with a message, and where the engine put them. */
export interface SentFiles {
  attachments?: FileAttachment[]
  stored?: StoredAttachment[]
}

export class Chat {
  private state: SessionState
  private readonly asked = new Map<string, Ask>()
  private isLoading = false
  private sent: Sent | null = null
  private readonly onTheirWay = new Set<Promise<unknown>>()
  /** Names of the messages that came through here, and not from another window of this chat */
  private readonly own = new Set<string>()
  /** Plans that the person left for later */
  private readonly left = new Set<string>()
  private grouped: { messages: Message[]; isProcessing: boolean; turns: Turn[] } | null = null
  private readonly off: () => void
  /** Why the last answer did not come, when it is no message of the chat itself */
  problem: string | null = null
  /** What happened to the chat as a whole, here or in another window, and stands nowhere in it: for whoever still shows what was there */
  remark: { text: string } | null = null
  /** What the tasks in the background do at this moment, by their name and by their step */
  private readonly doing = new Map<string, string>()

  private constructor(private readonly engine: EngineConnection, session: Session, private readonly events: ChatEvents) {
    this.state = { session, streaming: null }
    this.take(session)
    this.off = engine.api.onSessionEvent((event) => { if (event.sessionId === this.id) this.on(event) })
  }

  static async open(engine: EngineConnection, id: string, events: ChatEvents): Promise<Chat | null> {
    const session = await engine.api.getSessionMessages(id)
    return session ? new Chat(engine, session, events) : null
  }

  get session(): Session { return this.state.session }
  get id(): string { return this.state.session.id }
  get isWorking(): boolean { return this.state.session.isProcessing }
  /** Whether there is something to stop: also a message on its way, which the engine has not said anything about yet */
  get canStop(): boolean { return this.isWorking || this.onTheirWay.size > 0 }
  get asks(): Ask[] { return [...this.asked.values()] }

  isOwn(message: Pick<Message, 'id' | 'sentAs'>): boolean { return this.own.has(message.sentAs ?? message.id) || this.own.has(message.id) }

  /** What the engine says about this moment ("Compacting the chat"), while it says something */
  get status(): string | undefined {
    const { currentStatus: said } = this.state.session
    if (said?.statusType === 'waiting_for_tools') return t('chat.processing.startingTools', { names: said.message })
    if (said?.statusType === 'model_at_work') return t(said.message === 'writing' ? 'chat.processing.writing' : 'chat.processing.thinking')
    return said?.message
  }

  /** What a step that goes on in the background does now, as far as it says so */
  nowIn(step: ActivityItem): string | undefined {
    return step.status === 'backgrounded' ? this.doing.get(step.taskId ?? '') ?? this.doing.get(step.toolUseId ?? '') : undefined
  }

  get turns(): Turn[] {
    const { messages, isProcessing } = this.state.session
    if (this.grouped?.messages !== messages || this.grouped.isProcessing !== isProcessing) {
      this.grouped = { messages, isProcessing, turns: groupMessagesByTurn(messages, { isSessionProcessing: isProcessing }) }
    }
    return this.grouped.turns
  }

  /** The last answer, whole. */
  get lastAnswer(): string {
    return this.turns.findLast((turn): turn is AssistantTurn => turn.type === 'assistant' && !!turn.response?.text)?.response?.text ?? ''
  }

  private take(session: Session): void {
    this.asked.clear()
    for (const request of session.pendingPermissions ?? []) this.asked.set(request.requestId, { kind: 'permission', id: request.requestId, request })
    for (const request of session.pendingUserQuestions ?? []) this.asked.set(request.requestId, { kind: 'question', id: request.requestId, request })
    for (const request of session.pendingElicitations ?? []) this.asked.set(request.requestId, { kind: 'form', id: request.requestId, request })
    this.lookForCards()
  }

  /** What waits as a message of the chat: a sign-in, the question of a hook, and the newest plan as long as nothing came after it. */
  private lookForCards(): void {
    for (const [id, ask] of this.asked) if (ask.kind === 'plan' || ask.kind === 'hook' || ask.kind === 'sign-in') this.asked.delete(id)
    for (const message of this.state.session.messages.slice(-20)) {
      if (message.role === 'auth-request' && message.authStatus === 'pending' && message.authRequestId) this.asked.set(message.authRequestId, { kind: 'sign-in', id: message.authRequestId, message })
      else if (message.hookConfirm?.status === 'pending') this.asked.set(message.id, { kind: 'hook', id: message.id, message })
    }
    if (this.state.session.isProcessing) return
    const last = this.state.session.messages.findLast((message) => message.role === 'plan' || (message.role === 'user' && !message.hidden))
    if (last?.role === 'plan' && !last.planDecision && !this.left.has(last.id)) this.asked.set(last.id, { kind: 'plan', id: last.id, message: last, isPlanExit: last.planExit === true })
  }

  private on(event: SessionEvent): void {
    // The answer to `load` comes after everything that is already in it, on the same line
    if (this.isLoading) return
    const wasWorking = this.isWorking
    switch (event.type) {
      case 'permission_request': this.asked.set(event.request.requestId, { kind: 'permission', id: event.request.requestId, request: event.request }); break
      case 'permission_answered': this.asked.delete(event.requestId); break
      case 'user_question_request': this.asked.set(event.request.requestId, { kind: 'question', id: event.request.requestId, request: event.request }); break
      case 'elicitation_request': this.asked.set(event.request.requestId, { kind: 'form', id: event.request.requestId, request: event.request }); break
      case 'user_question_closed':
      case 'elicitation_closed': this.asked.delete(event.requestId); break
      // The person took it back
      case 'messages_truncated': {
        this.sent = null
        const { messages } = this.state.session
        const [words = ''] = (messages.find((message) => message.id === event.fromMessageId)?.content ?? '').trim().split('\n')
        this.remark = { text: `The chat was taken back to before the message${words ? ` “${words.slice(0, 80)}${words.length > 80 ? '…' : ''}”` : ''}. What came after it, the agent does not know any more.` }
        break
      }
      case 'messages_restored': this.remark = { text: 'The part of the chat that was gone is back again.' }; break
      case 'session_deleted': this.remark = { text: 'This chat was deleted.' }; break
      case 'task_activity': {
        const words = event.summary ?? [event.lastToolName, event.toolUses ? `${event.toolUses} steps so far` : ''].filter(Boolean).join(', ')
        for (const name of [event.taskId, event.toolUseId]) if (name && words) this.doing.set(name, words)
        break
      }
      case 'complete':
      case 'interrupted': this.dropAsks(); break
      default:
    }
    const { state, effects } = processEvent(this.state, event as AgentEvent)
    this.state = state
    for (const effect of effects) {
      if (effect.type === 'restore_input') this.events.giveBack?.(effect.text)
      else if (effect.type === 'refresh_session') void this.load()
      else if (effect.type === 'toast_error') this.problem = effect.message
      // The app keeps these beside its chats. Here the chat says them, also when another window or the engine changed them
      else if (effect.type === 'permission_mode_changed') this.know({ permissionMode: effect.permissionMode })
      else if (effect.type === 'thinking_level_changed') this.know({ thinkingLevel: effect.thinkingLevel })
    }
    if (wasWorking !== this.isWorking || CARD_EVENTS.has(event.type)) this.lookForCards()
    this.events.event?.(event)
    if (wasWorking && !this.isWorking) this.events.end?.()
    this.events.change()
  }

  private know(what: Partial<Session>): void {
    this.state = { ...this.state, session: { ...this.state.session, ...what } }
  }

  /** With the end of a turn nothing of it waits any more. */
  private dropAsks(): void {
    for (const [id, ask] of this.asked) if (ask.kind === 'permission' || ask.kind === 'question' || ask.kind === 'form') this.asked.delete(id)
  }

  /** Reads the chat again: messages came back, or (`isOtherEngine`) another engine answers now. */
  async load(isOtherEngine = false): Promise<void> {
    this.isLoading = true
    const wasWorking = this.isWorking
    try {
      const session = await this.engine.api.getSessionMessages(this.id)
      if (session) {
        this.state = { session, streaming: null }
        this.take(session)
      }
    } finally {
      this.isLoading = false
    }
    // The engine takes a message of one name only once, so it is safe where nobody knows whether it arrived
    const { sent } = this
    if (isOtherEngine && sent && !this.state.session.messages.some((message) => message.sentAs === sent.id)) await this.send(sent.text, sent.options, sent.id, sent.files)
    if (wasWorking && !this.isWorking) this.events.end?.()
    this.events.change()
  }

  async send(text: string, options: SendMessageOptions = {}, id = `terminal-${crypto.randomUUID()}`, files: SentFiles = {}): Promise<void> {
    this.sent = { id, text, options, files }
    this.own.add(id)
    this.problem = null
    // Shown at once; the engine's own message takes its place
    const message: Message = { id, role: 'user', content: text, timestamp: Math.max(Date.now(), ...this.state.session.messages.slice(-1).map((one) => one.timestamp + 1)), isPending: true, ...(this.isWorking ? { isQueued: true } : {}) }
    this.state = { ...this.state, session: { ...this.state.session, messages: [...this.state.session.messages, message] } }
    this.events.change()
    const arrives = this.engine.api.sendMessage(this.id, text, files.attachments, files.stored, { ...options, optimisticMessageId: id, sentAs: id })
    this.onTheirWay.add(arrives)
    try {
      await arrives
    } catch (error) {
      if (error instanceof EngineGoneError) return
      this.sent = null
      this.state = { ...this.state, session: { ...this.state.session, messages: this.state.session.messages.filter((one) => one.id !== id) } }
      this.problem = error instanceof Error ? error.message : String(error)
      this.events.giveBack?.(text)
      this.events.change()
    } finally {
      this.onTheirWay.delete(arrives)
    }
  }

  /** One of the app's commands about this chat. */
  async command(command: SessionCommand): Promise<unknown> {
    // The typed forms of the app name an answer for each command; whoever asks here knows which one it gave
    return await this.engine.api.sessionCommand(this.id, command as Extract<SessionCommand, { type: 'flag' }>)
  }

  /** The plan stays in the chat; what is written next is about it. */
  leavePlan(id: string): void {
    this.left.add(id)
    this.asked.delete(id)
    this.events.change()
  }

  async answerSignIn(id: string, response: CredentialResponse): Promise<void> {
    await this.engine.api.respondToCredential(this.id, id, response)
  }

  async stop(): Promise<void> {
    // A Stop that overtakes the message would find nothing to stop, and the work would begin after it
    await Promise.allSettled(this.onTheirWay)
    await this.engine.api.cancelProcessing(this.id)
  }

  async allow(id: string, isAllowed: boolean, isAlways = false, options?: PermissionResponseOptions): Promise<void> {
    this.asked.delete(id)
    this.events.change()
    await this.engine.api.respondToPermission(this.id, id, isAllowed, isAlways, options)
  }

  async answer(id: string, answer: UserQuestionAnswer): Promise<void> {
    this.asked.delete(id)
    this.events.change()
    await this.engine.api.respondToUserQuestion(this.id, id, answer)
  }

  async answerForm(id: string, action: 'accept' | 'decline' | 'cancel', content?: Record<string, unknown>): Promise<void> {
    this.asked.delete(id)
    this.events.change()
    await this.engine.api.respondToElicitation(this.id, id, { action, ...(content ? { content } : {}) })
  }

  close(): void {
    this.off()
  }
}
