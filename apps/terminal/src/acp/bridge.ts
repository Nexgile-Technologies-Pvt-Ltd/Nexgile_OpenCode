/**
 * What happens in a chat, told to an editor: words as they are written, thoughts, every step with its change, the list of what is to do, and
 * what was chosen. It remembers what it told, so each look at the chat sends only what is new (`docs/terminal/acp.md`).
 */
import type { Message, PermissionRequest } from '@nexgile/core/types'
import { answeredQuestions } from '@nexgile/ui/chat/answered-questions'
import type { ActivityItem, AssistantTurn, Turn } from '@nexgile/ui/chat/turn-utils'
import { describeStep, filePathOf, replayEdit, stepKind, type StepKind } from '@nexgile/ui/chat/work-log-summary'
import { resolve } from 'node:path'
import type { Chat } from '../chat/chat'
import { turnLines } from '../screen/conversation'
import { partsOf } from '../screen/diff'
import { readSmall } from '../screen/read-small'
import { clean, plain, type Line } from '../screen/text'
import { asWritten } from '../talk/files'
import type { Card, Notice, Talk } from '../talk/talk'
import { CELLS } from '../talk/written'
import { linksOf } from './links'
import { escaped, fenced } from './markdown'
import type { PlanEntry, SessionUpdate, TextUpdate, ToolCallUpdate, ToolContent, ToolKind, ToolStatus } from './protocol'
import type { CommandTerminals } from './terminals'

const KINDS: Record<StepKind, ToolKind> = {
  read: 'read', edit: 'edit', write: 'edit', changed: 'edit', command: 'execute', search: 'search', list: 'search', webSearch: 'fetch', fetch: 'fetch', subtask: 'think', todo: 'think', other: 'other',
}
const STATES: Record<ActivityItem['status'], ToolStatus> = { pending: 'pending', running: 'in_progress', backgrounded: 'in_progress', completed: 'completed', error: 'failed' }

/** What a step wrote, beyond which only its end is shown: there stands how it went */
const MOST_OUTPUT = 30_000
/** A file beyond this is shown with the lines that changed, and not whole */
const MOST_FILE = 400_000
/** How long the end of a turn waits for the text that a file had before */
const LOOKS_UP_WITHIN_MS = 3_000

export const kindOf = (toolName: string | undefined): ToolKind => KINDS[stepKind(toolName)]
export const textContent = (text: string): ToolContent => ({ type: 'content', content: { type: 'text', text } })
export const textOf = (lines: Line[]): string => lines.map(plain).join('\n')

export interface BridgePlace {
  talk: Talk
  send(update: SessionUpdate): void
  /** The editor shows what is said in between by itself */
  hasNotices: boolean
  /** Its terminals, in which the commands of the agent are shown */
  terminals: CommandTerminals | null
}

export class Bridge {
  /** `as`: the name that the editor knows a text by */
  private readonly texts = new Map<string, { text: string; version: number; as: string }>()
  /** The newest text of each kind */
  private readonly newest = new Map<TextUpdate, string>()
  private readonly steps = new Map<string, string>()
  private readonly cards = new Map<Card, string>()
  private notice: Notice | null = null
  private remark: Chat['remark'] = null
  /** The last text of each kind since the person wrote. The next one begins on a line of its own: some editors join them, also over the steps between them */
  private readonly last = new Map<TextUpdate, string>()
  private told = { plan: '', usage: '', title: '' }
  private failure: { id: string; words: string } | null = null
  private readonly lookups = new Set<Promise<void>>()
  private isReplaying = false

  constructor(private readonly place: BridgePlace) {}

  private get folder(): string { return this.place.talk.folder }

  private send(update: SessionUpdate): void {
    if (update.sessionUpdate !== 'usage_update' && update.sessionUpdate !== 'session_info_update') this.last.delete('user_message_chunk')
    this.place.send(update)
  }

  /** The person wrote, and the editor shows it itself: what comes now stands below it. */
  begins(): void { this.last.clear() }

  /** Tells what is there already, from its beginning. */
  replay(): void {
    this.isReplaying = true
    try { this.sync() } finally { this.isReplaying = false }
  }

  /** What is there already is known to the editor, or not wanted (`session/resume`). */
  skip(): void {
    const { send } = this.place
    this.place.send = () => {}
    try { this.replay() } finally { this.place.send = send }
    this.told = { plan: this.told.plan, usage: '', title: '' }
    // What the program said on the way is no part of the chat
    this.notice = null
    this.cards.clear()
  }

  sync(): void {
    const { talk } = this.place
    const { chat } = talk
    if (chat) {
      const { turns } = chat
      turns.forEach((turn, i) => { this.turn(turn, i === turns.length - 1) })
      this.passing(chat)
      if (chat.remark && chat.remark !== this.remark) this.tell({ text: chat.remark.text, tone: 'warn' })
      this.remark = chat.remark
      this.usage()
      const { name, lastMessageAt } = chat.session
      if (name && name !== this.told.title) {
        this.told.title = name
        this.send({ sessionUpdate: 'session_info_update', title: clean(name), ...(lastMessageAt ? { updatedAt: new Date(lastMessageAt).toISOString() } : {}) })
      }
    }
    for (const card of talk.cards) {
      const text = textOf(card.lines(CELLS)).trim()
      if (!text || this.cards.get(card) === text) continue
      this.cards.set(card, text)
      this.say(fenced(text))
    }
    if (talk.notice && talk.notice !== this.notice) this.tell(talk.notice)
    this.notice = talk.notice
  }

  /** Words of the program itself. */
  say(markdown: string): void {
    this.text(`nexgile-${crypto.randomUUID()}`, markdown, 'agent_message_chunk')
  }

  /** Beside the chat where the editor has a place for it, and else in it. */
  tell({ text, tone }: Notice): void {
    const words = clean(text).trim()
    if (!words) return
    if (this.place.hasNotices) this.send({ sessionUpdate: 'notice', severity: tone === 'bad' ? 'error' : tone === 'warn' ? 'warning' : 'info', title: words })
    else this.say(escaped(words))
  }

  /** Waits until the changes that were looked up are told. */
  async settled(): Promise<void> {
    while (this.lookups.size) await Promise.all(this.lookups)
  }

  /** The failure that the turn ended with, once: it is the answer to the prompt. Any other one is told where it stands. */
  takeFailure(): string | null {
    const { failure } = this
    this.failure = null
    if (failure) this.texts.set(failure.id, { text: failure.words, version: 0, as: failure.id })
    return failure?.words ?? null
  }

  private text(id: string, whole: string, kind: TextUpdate): void {
    const before = this.texts.get(id) ?? this.renamed(id, whole, kind)
    if (before?.text === whole || (!before && !whole.trim())) return
    // At its end a text loses the empty lines that it was written with
    if (before && before.text.trimEnd() === whole.trimEnd()) return
    const isGrown = !!before && whole.startsWith(before.text)
    const version = before && !isGrown ? before.version + 1 : before?.version ?? 0
    const as = before?.as ?? id
    this.texts.set(id, { text: whole, version, as })
    this.newest.set(kind, id)
    const messageId = version ? `${as}-${version}` : as
    const last = this.last.get(kind)
    const gap = last && last !== messageId ? '\n\n' : ''
    if (kind === 'user_message_chunk') this.last.clear()
    else this.last.delete('user_message_chunk')
    this.last.set(kind, messageId)
    this.place.send({ sessionUpdate: kind, messageId, content: { type: 'text', text: gap + (isGrown ? whole.slice(before.text.length) : whole) } })
  }

  /** While it is written a text has a name of ours, and the engine's own once it is whole. It is the same text, and not told twice. */
  private renamed(id: string, whole: string, kind: TextUpdate): { text: string; version: number; as: string } | undefined {
    // A message of a person is whole at once, and so is all that is told again: "Go on, please" after "Go on" is another one
    if (this.isReplaying || kind === 'user_message_chunk') return undefined
    const name = this.newest.get(kind) ?? ''
    const told = this.texts.get(name)
    if (!told || !whole.startsWith(told.text.trimEnd()) || this.place.talk.chat?.session.messages.some((message) => message.id === name)) return undefined
    this.texts.delete(name)
    this.texts.set(id, told)
    this.newest.set(kind, id)
    return told
  }

  private turn(turn: Turn, isLast: boolean): void {
    if (turn.type === 'assistant') return this.assistant(turn)
    const { message } = turn
    if (turn.type === 'user') return this.user(message)
    const words = textOf(turnLines(turn, { cells: CELLS, isUnfolded: true, folder: this.folder, readFile: readSmall })).trim()
    if (turn.type === 'auth-request') return this.text(`${message.id}:${message.authStatus ?? ''}`, escaped(words), 'agent_message_chunk')
    if (message.role === 'error' && isLast && !this.isReplaying && !this.texts.has(message.id)) {
      this.failure = { id: message.id, words }
      return
    }
    if (this.failure?.id === message.id) this.failure = null
    this.text(message.id, escaped(words), 'agent_message_chunk')
  }

  private user(message: Message): void {
    // The editor shows what was written in it
    if (this.place.talk.chat?.isOwn(message) || message.isPending) return
    const files = (message.attachments ?? []).map((file) => `\n[${clean(file.name)}]`).join('')
    this.text(message.sentAs ?? message.id, `${clean(asWritten(message.shownAs ?? message.content)).trimEnd()}${files}`, 'user_message_chunk')
  }

  private assistant(turn: AssistantTurn): void {
    for (const step of turn.activities) {
      switch (step.type) {
        case 'tool': this.step(step); break
        case 'thinking': this.text(step.id, step.content ?? '', 'agent_thought_chunk'); break
        case 'status': this.text(step.id, escaped(clean(step.content ?? '')), 'agent_thought_chunk'); break
        // What a helper says belongs to its step
        default: this.text(step.messageId ?? step.id, step.content ?? '', step.parentId ? 'agent_thought_chunk' : 'agent_message_chunk')
      }
    }
    if (turn.todos) this.plan(turn.todos.map((todo) => ({ content: clean(todo.content), priority: 'medium', status: todo.status === 'interrupted' ? 'pending' : todo.status })))
    if (turn.response) this.text(turn.response.messageId ?? `${turn.turnId}:answer`, turn.response.text, 'agent_message_chunk')
  }

  /** What is said only while it lasts, and stands nowhere in the chat: once in each turn. */
  private passing(chat: Chat): void {
    const { currentStatus, messages } = chat.session
    if (!chat.isWorking || (currentStatus?.statusType !== 'waiting_for_tools' && currentStatus?.statusType !== 'model_at_work')) return
    const asked = messages.findLast((message) => message.role === 'user')
    this.text(`${asked?.sentAs ?? asked?.id ?? ''}:${currentStatus.statusType}:${currentStatus.message}`, escaped(clean(chat.status ?? '')), 'agent_thought_chunk')
  }

  private plan(entries: PlanEntry[]): void {
    const sign = JSON.stringify(entries)
    if (sign === this.told.plan) return
    this.told.plan = sign
    this.send({ sessionUpdate: 'plan', entries })
  }

  private usage(): void {
    const session = this.place.talk.chat?.session
    const used = session?.tokenUsage?.contextUsage?.usedTokens ?? session?.tokenUsage?.contextTokens
    const size = session?.tokenUsage?.contextUsage?.limitTokens ?? session?.tokenUsage?.contextWindow
    if (!session?.tokenUsage || !used || !size) return
    const amount = session.tokenUsage.costUsd
    const sign = `${used}/${size}/${amount}`
    if (sign === this.told.usage) return
    this.told.usage = sign
    this.send({ sessionUpdate: 'usage_update', used, size, ...(amount ? { cost: { amount, currency: 'USD' } } : {}) })
  }

  // ---- steps ----

  /** The step that a question is about, as the editor knows it. */
  stepOf(request: PermissionRequest): ActivityItem | undefined {
    const same = (one: unknown, other: unknown) => typeof one === 'string' && typeof other === 'string' && one.trim() === other.trim()
    const open = this.place.talk.chat?.turns.flatMap((turn) => (turn.type === 'assistant' ? turn.activities : []))
      .filter((step) => step.type === 'tool' && (step.status === 'running' || step.status === 'pending') && step.toolName?.toLowerCase() === request.toolName.toLowerCase()) ?? []
    return open.findLast((step) => {
      const path = filePathOf(step)
      if (request.change && request.command) return !!path && resolve(this.folder, path) === resolve(this.folder, request.command)
      if (request.command && request.command !== request.toolName && step.toolInput?.command !== undefined) return same(step.toolInput.command, request.command)
      return true
    })
  }

  /** The editor shows something else in its place now: with the next look it is told anew. */
  forget(step: ActivityItem): void {
    const id = idOf(step)
    if (this.steps.has(id)) this.steps.set(id, '')
  }

  private step(step: ActivityItem): void {
    const id = idOf(step)
    const title = this.title(step)
    const sign = [step.status, title, step.content?.length ?? 0, step.error?.length ?? 0, this.terminalOf(step)?.id, this.nowIn(step)].join('|')
    const before = this.steps.get(id)
    if (before === sign) return
    this.steps.set(id, sign)
    const content = this.content(step)
    const told: ToolCallUpdate & { title: string } = {
      toolCallId: id, title, kind: kindOf(step.toolName), status: STATES[step.status], ...(content ? { content } : {}),
      ...(step.toolName ? { name: step.toolName } : {}), ...this.locations(step), ...(step.toolInput ? { rawInput: step.toolInput } : {}),
    }
    this.send(before === undefined ? { sessionUpdate: 'tool_call', ...told } : { sessionUpdate: 'tool_call_update', ...told })
    if (step.status === 'completed' && !this.isReplaying && isChange(step)) this.lookUp(step, told)
  }

  private title(step: ActivityItem): string {
    const command = commandOf(step)
    const words = clean(command === null ? describeStep(step).text : command).trim()
    const [first = ''] = words.split('\n')
    return `${step.parentId ? '↳ ' : ''}${first.slice(0, 300)}${first.length < words.length ? ' …' : ''}${step.status === 'backgrounded' ? ' (in the background)' : ''}`
  }

  private locations(step: ActivityItem): Pick<ToolCallUpdate, 'locations'> {
    const path = filePathOf(step)
    if (!path) return {}
    const { offset } = step.toolInput ?? {}
    const line = typeof offset === 'number' && offset > 0 ? Math.trunc(offset) : undefined
    return { locations: [{ path: resolve(this.folder, path), ...(line ? { line } : {}) }] }
  }

  private nowIn(step: ActivityItem): string | undefined { return this.place.talk.chat?.nowIn(step) }

  private terminalOf(step: ActivityItem): { id: string; isReleased: boolean } | null {
    return commandOf(step) === null ? null : this.place.terminals?.of(idOf(step), step.status === 'completed' || step.status === 'error') ?? null
  }

  /** Undefined: it stays what the editor has. */
  private content(step: ActivityItem): ToolContent[] | undefined {
    const command = commandOf(step)
    const terminal = this.terminalOf(step)
    if (terminal?.isReleased) return undefined
    if (terminal) {
      const why = step.status === 'error' ? this.place.terminals!.notIn(idOf(step), clean(step.error || step.content || '')) : ''
      return [{ type: 'terminal', terminalId: terminal.id }, ...(why ? [textContent(fenced(shortened(why)))] : [])]
    }
    const whole = command?.trim().includes('\n') ? [textContent(fenced(clean(command.trim()), 'sh'))] : []
    if (step.status === 'error') {
      const why = clean(step.error || step.content || '').trim()
      return [...whole, ...(why ? [textContent(fenced(shortened(why)))] : [])]
    }
    if (isChange(step)) return this.change(step)
    const answers = answeredQuestions(step)
    if (answers?.length) return [textContent(answers.map((one) => `**${escaped(clean(one.question))}**\n${escaped(clean(one.answer))}`).join('\n\n'))]
    const now = this.nowIn(step)
    if (now) return [...whole, textContent(escaped(clean(now)))]
    const kind = stepKind(step.toolName)
    const output = clean(step.content ?? '').trim()
    const links = linksOf(step, { workspaceId: this.place.talk.workspaceId, chatId: this.place.talk.chat?.id ?? '' }).map((content): ToolContent => ({ type: 'content', content }))
    // The editor has the file itself
    if (!output || kind === 'read' || kind === 'todo') return [...whole, ...links]
    return [...whole, textContent(kind === 'subtask' ? output : fenced(shortened(output))), ...links]
  }

  /** The changed lines as the step names them. */
  private change(step: ActivityItem): ToolContent[] {
    const path = resolve(this.folder, filePathOf(step)!)
    const isWritten = typeof step.toolInput?.content === 'string'
    // Before it is written, what stands there is what it takes the place of
    const before = isWritten && step.status !== 'completed' ? readSmall(path) : null
    return partsOf(step.toolInput, step.status === 'completed' ? readSmall(path) : null).map((part) => ({ type: 'diff', path, oldText: isWritten ? before : part.before, newText: part.after }))
  }

  /** The whole file before and after, as the protocol wants it: an editor then has the right numbers of the lines, and what stood there before. */
  private lookUp(step: ActivityItem, told: ToolCallUpdate): void {
    const { chat, api } = this.place.talk
    if (!chat || !step.toolUseId) return
    const look = async () => {
      const review = await api.getTurnReview(chat.id, [step.toolUseId!])
      const file = review.files[0]
      if (!file?.reviewable) return
      const oldText = file.baselineExisted ? file.baselineContent : null
      const newText = typeof step.toolInput?.content === 'string' ? step.toolInput.content : replayEdit(file.baselineContent, step.toolInput)
      if (newText === null || newText.length + (oldText?.length ?? 0) > MOST_FILE) return
      // The rest is as before. It goes along, because a plugin of Neovim takes a step without a kind for another kind of step
      this.place.send({ sessionUpdate: 'tool_call_update', ...told, content: [{ type: 'diff', path: file.filePath, oldText, newText }] })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    // Without it the changed lines are there already
    const lookup = Promise.race([look().catch(() => {}), new Promise<void>((done) => { timer = setTimeout(done, LOOKS_UP_WITHIN_MS) })]).finally(() => { clearTimeout(timer); this.lookups.delete(lookup) })
    this.lookups.add(lookup)
  }
}

export const idOf = (step: ActivityItem): string => step.toolUseId ?? step.id

const isChange = (step: ActivityItem): boolean => ['edit', 'write'].includes(stepKind(step.toolName)) && !!filePathOf(step)
const commandOf = (step: ActivityItem): string | null => (stepKind(step.toolName) === 'command' && typeof step.toolInput?.command === 'string' ? step.toolInput.command : null)

function shortened(text: string): string {
  return text.length <= MOST_OUTPUT ? text : `… ${(text.length - MOST_OUTPUT).toLocaleString('en')} signs before\n${text.slice(-MOST_OUTPUT)}`
}
