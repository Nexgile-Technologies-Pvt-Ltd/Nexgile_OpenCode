/**
 * What waits for the person, asked in the editor: a yes or no and short choices as `session/request_permission`, questions and forms as a form
 * where the editor can show one (`elicitation/create`), everything else as words, and then the next message is the answer. A key or a code is
 * never asked for here: an editor keeps what is written in it. Only an answer that names what was offered counts; all else is a no.
 */
import type { PermissionRequest } from '@nexgile/core/types'
import type { McpElicitationRequest, UserQuestionRequest } from '@nexgile/shared/protocol'
import type { ActivityItem } from '@nexgile/ui/chat/turn-utils'
import { resolve } from 'node:path'
import type { Ask } from '../chat/chat'
import { clean, cleanVisibly, plain } from '../screen/text'
import { permissionFacts } from '../talk/asks'
import type { Dialog, Option } from '../talk/dialog'
import type { Talk } from '../talk/talk'
import { answer, CELLS, dialogText } from '../talk/written'
import { idOf, kindOf, textContent, type Bridge } from './bridge'
import type { Peer } from './json-rpc'
import { RPC_ERROR, RpcError } from './json-rpc'
import { escaped, fenced } from './markdown'
import type { ElicitationAnswer, PermissionAnswer, PermissionOption, SessionUpdate, ToolCallUpdate, ToolContent } from './protocol'

/** More choices than this are a list to read, and no row of buttons */
const MOST_BUTTONS = 8
const LINGERS_MS = 1_500
/** A command without a sign that an editor may take for Markdown, short enough to be read at once */
const PLAIN = /^[\p{L}\p{N} ./:=@,+-]{1,80}$/u

/** Editors may sort the fields of a form by these names (Zed does): the own words stay beside their question, and the tenth question comes after the second. */
const fieldOf = (question: number, part: 'answer' | 'words'): string => `q${String(question + 1).padStart(2, '0')}_${part}`

export interface AsksPlace {
  talk: Talk
  peer: Peer
  bridge: Bridge
  sessionId: string
  send(update: SessionUpdate): void
  /** What the editor can show beside a question for permission */
  forms: { hasFields: boolean; hasPages: boolean }
  /** Something changed about what waits. */
  change(): void
}

type Questions = Extract<UserQuestionRequest, { kind: 'questions' }>

export class Asks {
  private current: { key: string; stop: AbortController } | null = null
  /** Answers that are on their way to the engine */
  private readonly answering = new Set<string>()
  /** What the next message of the person answers */
  private written: { key: string } | null = null
  private isOver = false
  private n = 0

  constructor(private readonly place: AsksPlace) {}

  /** The editor was asked, and the turn cannot go on before there is an answer. */
  get isBusy(): boolean { return !!this.current || this.answering.size > 0 }
  /** The question stands in the chat as words: the prompt ends, and the next one holds the answer. */
  get waitsForWords(): boolean { return !!this.written }

  private keyOf(dialog: Dialog): string {
    const ask = this.place.talk.asked
    return ask && this.isForm(ask) ? ask.id : dialog.id
  }

  /** Looks whether something new waits, or what was asked for is answered already (in the app, in another window). */
  look(): void {
    if (this.isOver) return
    const { talk } = this.place
    if (talk.reply) return this.lookAtReply()
    const { dialog } = talk
    const key = dialog ? this.keyOf(dialog) : null
    if (this.current && this.current.key !== key) this.stop()
    if (this.written && this.written.key !== key) this.written = null
    if (!dialog || !key || this.current || this.written || this.answering.has(key)) return
    void this.ask(dialog, key)
  }

  private lookAtReply(): void {
    const { talk } = this.place
    const reply = talk.reply!
    const key = `reply:${reply.prompt}`
    if (this.written?.key === key) return
    this.stop()
    if (reply.isSecret) {
      // No choice that leads here is offered; this holds if one is forgotten
      void talk.run(() => reply.cancel())
      return
    }
    this.write(key, `${escaped(clean(reply.prompt))}${reply.isOptional ? ' (may be left empty: write -)' : ''}`)
  }

  private write(key: string, words: string): void {
    this.place.bridge.sync()
    this.place.bridge.say(words)
    this.written = { key }
    this.place.change()
  }

  /** Takes back what the editor was asked. */
  private stop(): void {
    const { current } = this
    this.current = null
    current?.stop.abort()
  }

  /** A turn was stopped: nothing that was asked waits any more. */
  drop(): void {
    this.stop()
    this.written = null
  }

  close(): void {
    this.isOver = true
    this.drop()
  }

  private async ask(dialog: Dialog, key: string): Promise<void> {
    const { talk, bridge } = this.place
    const { asked } = talk
    const options = dialog.options.filter((one) => !one.needsSecret && !one.opensChat)
    if (!asked || !this.isForm(asked)) {
      if (dialog.several || options.length > MOST_BUTTONS) return this.write(key, listed({ ...dialog, options }))
    }
    const stop = new AbortController()
    this.current = { key, stop }
    // What is asked about stands there before the question
    bridge.sync()
    let choice: () => unknown
    try {
      choice = asked && this.isForm(asked) ? await this.askForm(asked, stop.signal) : await this.askChoice(dialog, asked, options, stop.signal)
    } catch (error) {
      if (stop.signal.aborted) return
      // An editor that cannot show it has not said yes
      if (!(error instanceof RpcError) || error.code !== RPC_ERROR.cancelled) bridge.say(`The editor could not show a question, so it is answered with no: ${escaped(error instanceof Error ? error.message : String(error))}`)
      choice = () => refuse(dialog)
    }
    if (stop.signal.aborted || this.current?.stop !== stop) return
    this.current = null
    this.answering.add(key)
    try {
      await talk.run(choice)
      // The engine says a moment later that it has the answer. What is still there then waits again, such as a page that did not open
      for (const until = Date.now() + LINGERS_MS; this.isThere(key) && Date.now() < until;) await new Promise((done) => { setTimeout(done, 20) })
    } finally {
      this.answering.delete(key)
      this.look()
      this.place.change()
    }
  }

  private isThere(key: string): boolean {
    const { talk } = this.place
    const dialog = this.isOver || talk.reply ? null : talk.dialog
    return !!dialog && this.keyOf(dialog) === key
  }

  // ---- a yes, a no, or a short choice ----

  private async askChoice(dialog: Dialog, asked: Ask | null, options: Option[], signal: AbortSignal): Promise<() => unknown> {
    const { peer, sessionId, bridge, send } = this.place
    const offered: PermissionOption[] = options.map((one, i) => ({
      optionId: String(i + 1),
      name: one.plain ?? `${clean(one.label)}${one.detail ? ` (${clean(one.detail)})` : ''}`,
      kind: one.means === 'always' ? 'allow_always' : one.means === 'no' ? 'reject_once' : 'allow_once',
    }))
    if (!offered.length) {
      bridge.say(this.withoutKeys(dialog))
      return () => refuse(dialog)
    }
    const request = asked?.kind === 'permission' ? asked.request : null
    const step = request ? bridge.stepOf(request) : undefined
    const card = this.card(dialog, request, step)
    if (!step) send({ sessionUpdate: 'tool_call', ...card, status: 'pending' })
    let isYes = false
    try {
      const result = await peer.request<PermissionAnswer | null>('session/request_permission', { sessionId, toolCall: card, options: offered }, signal)
      const option = result?.outcome?.outcome === 'selected' ? options[Number(result.outcome.optionId) - 1] : undefined
      if (!option) return () => refuse(dialog)
      isYes = option.means !== 'no'
      return () => (option.plain ? refuse(dialog) : option.run())
    } finally {
      if (step) bridge.forget(step)
      else send({ sessionUpdate: 'tool_call_update', toolCallId: card.toolCallId, status: isYes ? 'completed' : 'failed' })
    }
  }

  private card(dialog: Dialog, request: PermissionRequest | null, step: ActivityItem | undefined): ToolCallUpdate & { title: string } {
    const toolCallId = step ? idOf(step) : `question-${++this.n}-${dialog.id}`
    const { folder } = this.place.talk
    if (request && request.type !== 'message_rule' && request.type !== 'supervised_review') {
      const { title, file, command, reason, risks, notes } = permissionFacts(request, folder)
      const [first = ''] = (file ?? command ?? '').trim().split('\n')
      const facts = [
        ...(request.arguments ?? []).map((one) => `${cleanVisibly(one.name)}: ${cleanVisibly(one.value)}${one.more ? ` … and ${one.more.toLocaleString('en')} more signs` : ''}`),
        ...(request.skillCommands ?? []).map(cleanVisibly),
      ]
      const words = [reason, ...notes].filter((text): text is string => !!text).map((text) => escaped(cleanVisibly(text)))
      return {
        toolCallId,
        // Some editors show nothing of a question but this line, so it says what a yes does
        title: first ? `${file ? 'Change ' : ''}${cleanVisibly(first).slice(0, 300)}` : title,
        kind: request.change ? 'edit' : command ? 'execute' : kindOf(request.toolName),
        status: 'pending',
        content: [
          // All of it, sign by sign: whoever says yes must be able to read what runs. One that the title shows as it is stands there once
          ...(command && !PLAIN.test(command.trim()) ? [textContent(fenced(cleanVisibly(command), 'sh'))] : []),
          ...(request.change ? this.change(request, request.change) : []),
          ...(facts.length ? [textContent(fenced(facts.join('\n')))] : []),
          ...(risks.length || words.length ? [textContent([...(risks.length ? [`**${escaped(risks.join(' · '))}**`] : []), ...words].join('\n\n'))] : []),
        ],
        ...(file ? { locations: [{ path: resolve(folder, request.command!) }] } : {}),
      }
    }
    const [title = 'A question', ...more] = dialog.body(CELLS).map(plain).filter((line, i) => i > 0 || line.trim())
    const without = dialog.options.some((one) => one.needsSecret) ? [textContent(this.withoutKeys(dialog))] : []
    const body = more.join('\n').trim()
    return { toolCallId, title, kind: 'other', status: 'pending', content: [...(body ? [textContent(escaped(body).replaceAll('\n', '  \n'))] : []), ...without] }
  }

  /** The lines that the engine would change, as it will change them. */
  private change(request: PermissionRequest, { lines, more, replaces }: NonNullable<PermissionRequest['change']>): ToolContent[] {
    const side = (left: 'added' | 'removed') => lines.filter((line) => line.kind !== left).map((line) => (line.kind === 'gap' ? '⋮' : line.text)).join('\n')
    const path = resolve(this.place.talk.folder, request.command ?? request.toolName)
    return [
      { type: 'diff', path, oldText: side('added'), newText: side('removed') },
      ...(more ? [textContent(`and ${more.toLocaleString('en')} more lines`)] : []),
      ...(replaces ? [textContent(`The whole file is written again: ${replaces.toLocaleString('en')} lines.`)] : []),
    ]
  }

  private withoutKeys(dialog: Dialog): string {
    const { chat } = this.place.talk
    const about = dialog.body(CELLS).map(plain).join(' ').trim()
    return `${escaped(about)}\n\nA key or a code is never written in an editor, which keeps what is written in it. Type it in the Nexgile app, or in a terminal with \`nexgile ${chat?.session.messages.length ? `resume ${chat.id}` : 'login'}\`.`
  }

  // ---- questions and forms with fields ----

  private isForm(ask: Ask): ask is Extract<Ask, { kind: 'question' | 'form' }> {
    const { hasFields, hasPages } = this.place.forms
    return ask.kind === 'question' ? hasFields && ask.request.kind === 'questions' : ask.kind === 'form' && (ask.request.mode === 'url' ? hasPages : hasFields)
  }

  private async askForm(ask: Extract<Ask, { kind: 'question' | 'form' }>, signal: AbortSignal): Promise<() => unknown> {
    return ask.kind === 'question' ? this.askQuestions(ask.request as Questions, signal) : this.askSource(ask.request, signal)
  }

  private async askQuestions(request: Questions, signal: AbortSignal): Promise<() => unknown> {
    const chat = this.place.talk.chat!
    const properties: Record<string, object> = {}
    request.questions.forEach((one, i) => {
      const title = clean(one.header || `Question ${i + 1}`)
      const options = one.options.map((option) => ({ const: option.label, title: clean(option.label), ...(option.description ? { description: clean(option.description) } : {}) }))
      const standard = one.options.some((option) => option.label === one.default) ? one.default : undefined
      if (options.length) {
        properties[fieldOf(i, 'answer')] = one.multiple
          ? { type: 'array', title, description: clean(one.question), items: { anyOf: options }, ...(standard ? { default: [standard] } : {}) }
          : { type: 'string', title, description: clean(one.question), oneOf: options, ...(standard ? { default: standard } : {}) }
      }
      properties[fieldOf(i, 'words')] = { type: 'string', title: options.length ? `${title}: something else` : title, ...(options.length ? {} : { description: clean(one.question) }) }
    })
    const result = await this.place.peer.request<ElicitationAnswer | null>('elicitation/create', {
      sessionId: this.place.sessionId, mode: 'form',
      message: request.questions.length === 1 ? clean(request.questions[0]!.question) : `${request.questions.length} questions`,
      requestedSchema: { type: 'object', properties },
    }, signal)
    const content = result?.action === 'accept' ? result.content ?? {} : null
    const answers = request.questions.map((one, i) => {
      const typed = content?.[fieldOf(i, 'words')]
      const own = typeof typed === 'string' && typed.trim() ? [typed.trim()] : []
      if (own.length && !one.multiple) return own
      const picked = content?.[fieldOf(i, 'answer')]
      const names = Array.isArray(picked) ? picked : [picked]
      return [...one.options.map((option) => option.label).filter((label) => names.includes(label)), ...own]
    })
    return () => chat.answer(request.requestId, answers.some((one) => one.length) ? { action: 'answer', answers } : { action: 'dismiss' })
  }

  /** A source asks for something itself. What comes back holds only what it asked for. */
  private async askSource(request: McpElicitationRequest, signal: AbortSignal): Promise<() => unknown> {
    const chat = this.place.talk.chat!
    const message = `${clean(request.serverName)}: ${clean(request.message)}`
    const result = await this.place.peer.request<ElicitationAnswer | null>('elicitation/create', {
      sessionId: this.place.sessionId, message,
      ...(request.mode === 'url' ? { mode: 'url', elicitationId: request.requestId, url: request.url ?? '' } : { mode: 'form', requestedSchema: { type: 'object', properties: {}, ...request.requestedSchema } }),
    }, signal)
    if (result?.action !== 'accept') return () => chat.answerForm(request.requestId, result?.action === 'decline' ? 'decline' : 'cancel')
    if (request.mode === 'url') return () => chat.answerForm(request.requestId, 'accept')
    const names = Object.keys((request.requestedSchema?.properties ?? {}) as object)
    const given = Object.entries(result.content ?? {}).filter(([name, value]) => names.includes(name) && (['string', 'number', 'boolean'].includes(typeof value) || (Array.isArray(value) && value.every((one) => typeof one === 'string'))))
    return () => chat.answerForm(request.requestId, 'accept', Object.fromEntries(given))
  }

  // ---- answers as words ----

  /** The next message of the person. False: it is no answer, and goes to the agent. */
  async take(text: string): Promise<boolean> {
    const { written } = this
    this.written = null
    const { talk } = this.place
    if (!written) return false
    if (talk.reply) {
      const isLeftEmpty = talk.reply.isOptional && text.trim() === '-'
      await talk.submitReply(isLeftEmpty ? '' : text)
      this.look()
      return true
    }
    const { dialog } = talk
    if (!dialog || this.keyOf(dialog) !== written.key) return false
    const shown = { ...dialog, options: dialog.options.filter((one) => !one.needsSecret && !one.opensChat) }
    const named = shown.options.find((one) => one.label.toLowerCase() === text.trim().toLowerCase())
    const own = shown.options.find((one) => one.takesWords)
    this.answering.add(written.key)
    try {
      if (await answer(shown, text, talk)) return true
      if (named && !dialog.several) await talk.run(() => named.run())
      else if (own) {
        await talk.run(() => own.run())
        await talk.submitReply(text)
      } else if (!dialog.isFromWork) {
        await talk.run(() => dialog.cancel())
        return false
      } else this.place.bridge.say('This is none of the answers.')
      return true
    } finally {
      this.answering.delete(written.key)
      this.look()
    }
  }
}

/** A question with its answers as numbers. */
function listed(dialog: Dialog): string {
  const lines = dialogText(dialog)
  const from = lines.length - 1 - dialog.options.length
  // The numbers stay numbers, and every choice has a line of its own
  return [...lines.slice(0, from), ...lines.slice(from).map((line) => line.trim())].map(escaped).join('  \n')
}

const refuse = (dialog: Dialog): unknown => (dialog.refuse ?? dialog.cancel)()
