import type { MessageUnderRules } from '@nexgile/core/types'
import { MAP_ASK_LIMITS } from '@nexgile/platform-client'
import type { CoworkCodeAsk, CoworkCodeDepth, CoworkCodeSaid, CoworkCodeStep, CoworkRulesKnown, CoworkRulesLine } from '@nexgile/platform-client'
import { budgetEndWords } from '../../budgets/refusal'
import { CHATS_DATABASE, CHATS_STORE } from '../../security/clear-browser-data'
import { askOf, foundFor, keepDepth, readDepth, type Look } from './code-chat/code-chat'
import { kindOf } from './chat-files'
import type { ChatRepository } from './repository-search'
import { chatStartProblem, type ChatInLine } from './chat-start'
import type { AgentsProblem } from './agents-errors'
import { keepDraft, readDraft } from './kept-draft'

export type Scope = 'personal' | 'repository'
export type Turn = {
  question: string
  answer: string
  scope?: Scope
  model?: string
  /** The answer reached the greatest length for one reply, and is not whole. */
  cut?: boolean
  // This is always an app-generated workspace address, never model output.
  session?: string
  needsApproval?: boolean
  /** What the organisation's rules did with the question (CTL-13), which stands here as they left it. */
  underRules?: MessageUnderRules
  /** What an answer about code rests on (WIS-2), how deep it looked, and what it looked at. */
  code?: CoworkCodeSaid
  depth?: CoworkCodeDepth
  steps?: CoworkCodeStep[]
  /**
   * Ask of the company map answers it (USE-10): the id of its question there, and of the one before it in this chat. The answer itself is not kept in the browser, except where
   * somebody went on from it (`begin`): then `answer` holds it in words, for the model and for a workspace; the chat shows the card.
   */
  asked?: { id: string; follows: string | null }
}
/** `looksIn`: the repositories that the person chose for the questions of this chat; left out: all. */
export type Thread = { id: string; updated: number; turns: Turn[]; rules?: ChatRules; looksIn?: Look['repositories'] }
/** What the server has to know again of a chat with which a rule had to do (`CoworkRulesKnown`); it keeps nothing of it, so the browser does. */
type ChatRules = Pick<CoworkRulesKnown, 'key' | 'through'>
type RulesAsk = Extract<CoworkRulesLine, { ruled: 'asks' }>
/** `contact`: whom to ask. `isFinal`: the same message gets the same answer. */
type ChatError = AgentsProblem & { contact?: string; isFinal?: true }
export type Draft = { text: string; files: readonly File[]; repository?: ChatRepository | null; pickRepository?: boolean }
type Pending = { text: string; answer: string; model?: string; execution?: boolean; session?: string
  /** What it has looked at so far in the code; the last one is what it does now. */
  steps?: readonly CoworkCodeStep[]
  /** All workspaces are busy, and the task waits for its turn (TIM-4). */
  line?: ChatInLine | null }
interface Snapshot {
  selection: number
  modelId?: string
  threads: Thread[]
  active: string | null
  pending: Pending | null
  error: ChatError | null
  /** A rule asks before the draft goes to a model. */
  asks: RulesAsk | null
  retryExecution?: boolean
  draft: Draft
  /** The code that the chat is about, as the person chose it. */
  repository: ChatRepository | null
  /** Where a question about code looks, and how deep. */
  look: Look
  /** The names of files that stood in the box before the page was loaded again, and that the browser did not keep. */
  lost: readonly string[]
  storageFailed: boolean
}

const empty = (): Draft => ({ text: '', files: [] })
const MAX_CHARS = 64_000
const MAX_CONTEXT = 80_000
/** As many as the API takes; the first ones are asked about again. */
const MAX_LET_THROUGH = 500
/** A question as the rules of the organisation left it. */
export type KeptQuestion = Pick<Turn, 'question' | 'underRules'>

const workspaceKey = (owner: string) => 'cowork-workspace/' + owner

/** Whoever once let their workspace start to answer a message is not asked again in this browser. */
export function mayAnswerInWorkspace(owner: string): boolean {
  try { return localStorage.getItem(workspaceKey(owner)) === '1' } catch { return false }
}

export function allowAnswersInWorkspace(owner: string) {
  try { localStorage.setItem(workspaceKey(owner), '1') } catch { /* Asked again next time. */ }
}

/** What a model is told of an answer that stands on a card: that it is there. Its number was counted after the model had ended, so the model cannot repeat it. Where the chat went on from an answer, it gets the words of that one. */
const ON_A_CARD = 'The app answered this with a card from the sources of the organisation, which you cannot see: the number, or why there is none.'

/** The API validates the same turn limits. Never send tools, links or system instructions from history. */
export function contextFor(thread?: Thread) {
  const turns: { question: string; answer: string; byMap?: true }[] = []
  let remaining = MAX_CONTEXT
  for (const turn of (thread?.turns ?? []).slice(-20).reverse()) {
    const answer = turn.asked ? turn.answer || ON_A_CARD : turn.answer
    if (!answer || (turn.scope && !turn.session)) continue
    remaining -= turn.question.length + answer.length
    if (remaining < 0) break
    turns.unshift({ question: turn.question, answer, ...(turn.asked && { byMap: true as const }) })
  }
  return turns
}

/** Who gave the answer, as the agent in a workspace reads it. */
const BY_THE_MAP = 'the company map, which counted it in the sources of the organisation'
/** The same for a workspace that goes on: with the places in the code that the answers found (WIS-2), and with what no model said (USE-10). */
export const contextForWorkspace = (thread?: Thread) =>
  contextFor(thread).slice(-4).map(({ byMap, ...turn }) => {
    const code = thread?.turns.findLast(one => one.question === turn.question && one.answer === turn.answer)?.code
    return { ...turn, ...(byMap && { answeredBy: BY_THE_MAP }), ...(code && code.places.length > 0 && { found: foundFor(code) }) }
  })

export function supportsDocuments(files: readonly File[]) {
  return files.every(file => kindOf(file) === 'text')
}

const ATTACHED = '\n\nAttached document '
/** What the person wrote of a message, without the documents in it. */
export const ownWords = (message: string): string => message.split(ATTACHED)[0]!

export async function messageFor({ text, files }: Draft) {
  if (!supportsDocuments(files) || files.reduce((total, file) => total + file.size, 0) > MAX_CHARS) return null
  let message = text.trim()
  for (const file of files) {
    const content = await file.text()
    if (content.includes('\0')) return null
    message += ATTACHED + JSON.stringify(file.name) + ':\n' + content
  }
  return message.length <= MAX_CHARS ? message : null
}

/** The connected model is reached by a workspace only. Whether one may start for it is the person's word. */
export const ANSWERS_IN_WORKSPACE = 'cloud.cowork.direct.workspaceAnswers'

const errors: Record<string, string> = {
  no_model: 'cloud.cowork.direct.noModel',
  workspace: ANSWERS_IN_WORKSPACE,
  model: 'cloud.cowork.direct.modelGone',
  too_long: 'cloud.cowork.direct.tooLong',
  filtered: 'cloud.cowork.direct.filtered',
  credentials: 'cloud.cowork.direct.credentials',
  balance: 'cloud.cowork.direct.balance',
  limited: 'cloud.cowork.direct.limited',
  timeout: 'cloud.cowork.direct.timeout',
  provider: 'cloud.cowork.direct.provider',
  access: 'cloud.cowork.code.noAccess',
  steps: 'cloud.cowork.code.noAnswer',
}

/** What the chat says of a message that a rule stopped. */
function refusedBy({ rules, contact, isUnchecked }: Extract<CoworkRulesLine, { ruled: 'refused' }>): ChatError {
  if (rules.length === 0) return { key: 'cloud.cowork.direct.uncheckedAll' }
  const values = { count: rules.length, names: rules.map(name => `“${name}”`).join(', ') }
  return { key: isUnchecked ? 'cloud.cowork.direct.unchecked' : 'cloud.cowork.direct.refused', values, ...(contact && { contact }), ...(!isUnchecked && { isFinal: true }) }
}

type Update = (now: { answer: string; model?: string; kept?: string; steps: readonly CoworkCodeStep[] }) => void
export async function receive(response: Response, update: Update) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('No chat stream')
  const decoder = new TextDecoder()
  let answer = '', pending = ''
  let model: string | undefined
  let kept: Extract<CoworkRulesLine, { ruled: 'kept' }> | undefined
  let steps: CoworkCodeStep[] = []
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) throw new Error('Incomplete reply')
      pending += decoder.decode(chunk.value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.error) {
          const budget = event.error === 'budget' ? budgetEndWords(event.end) : null
          return { error: budget ?? { key: Object.hasOwn(errors, event.error) ? errors[event.error]! : errors.provider! } } as const
        }
        if (event.ruled) {
          const line = event as CoworkRulesLine
          if (line.ruled === 'asks') return { asks: line } as const
          if (line.ruled === 'refused') return { refused: refusedBy(line) } as const
          kept = line
        }
        if (event.done) {
          if (event.data === true) return { isForMap: true, model, kept } as const
          const scope: Scope | undefined = event.scope === 'personal' || event.scope === 'repository' ? event.scope : undefined
          if (!scope && !answer.trim()) throw new Error('Empty reply')
          return { answer, model, scope, kept, ...(event.cut === true && { cut: true }), ...(event.code && { code: event.code as CoworkCodeSaid }), ...(steps.length > 0 && { steps }) } as const
        }
        if (event.step) {
          // What was said before it looks further was no answer yet
          answer = ''
          steps = [...steps, event.step as CoworkCodeStep]
        }
        if (typeof event.model === 'string') model = event.model
        if (typeof event.text === 'string') answer += event.text
        update({ answer, model, kept: kept?.message, steps })
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Browser-local, per-member history. Each thread has its own key to avoid overwriting chats in another tab. */
async function history(owner: string, write?: Thread): Promise<Thread[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(CHATS_DATABASE, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(CHATS_STORE)
    open.onerror = open.onblocked = () => reject(new Error('History unavailable'))
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(CHATS_STORE, write ? 'readwrite' : 'readonly')
      const store = tx.objectStore(CHATS_STORE)
      const read = write ? undefined : store.getAll(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))
      if (write) store.put(write, [owner, write.id])
      tx.oncomplete = () => resolve(read?.result ?? [])
      tx.onabort = () => reject(new Error('History unavailable'))
      db.close()
    }
  })
}

type Send = (input: { message: string; modelId?: string; turns: ReturnType<typeof contextFor>; rules?: CoworkRulesKnown; code?: CoworkCodeAsk; data?: true }, signal: AbortSignal) => Promise<Response>

/** Owned by the signed-in web tab so switching products never repeats a turn. */
export class ChatBook {
  private state: Snapshot = { selection: 0, threads: [], active: null, pending: null, error: null, asks: null, draft: empty(), repository: null, lost: [], storageFailed: false, look: { depth: 'quick', repositories: null } }
  private listeners = new Set<() => void>()
  private controller?: AbortController
  private queued: Draft[] = []
  private selected = false
  private readonly ready: Promise<void>
  focus?: () => void

  /** Asked of the company map since this page was loaded; what was asked before is opened by its id. */
  private readonly newlyAsked = new Set<string>()

  /** `mayLook`: whether this chat can read the code of the organisation (`cloud.platform_code_index`). `mayAsk`: whether it can show an answer of the company map (`cloud.company_map`). */
  constructor(private owner: string, private send: Send, private mayLook: () => boolean | Promise<boolean> = () => false, private mayAsk: () => boolean | Promise<boolean> = () => false) {
    this.state = { ...this.state, look: { depth: readDepth(owner), repositories: null } }
    // What was not sent before this page was loaded: the way to the settings and back loads it twice
    const kept = readDraft(owner)
    if (kept) this.state = { ...this.state, draft: { text: kept.text, files: kept.files }, repository: kept.repository, lost: kept.lost }
    this.ready = history(owner).then(threads => {
      const active = this.selected ? null : this.remember()
      this.set({ threads: threads.sort((a, b) => b.updated - a.updated),
        ...(active && threads.some(thread => thread.id === active) && { active, look: this.lookOf(threads.find(thread => thread.id === active)) }) })
    })
      .catch(() => this.set({ storageFailed: true }))
  }

  snapshot = () => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  private set(change: Partial<Snapshot>) {
    this.state = { ...this.state, ...change }
    if ('draft' in change || 'repository' in change || 'lost' in change) {
      const { draft: { text, files }, repository, lost } = this.state
      keepDraft(this.owner, { text, files, repository, lost })
    }
    this.listeners.forEach(fn => fn())
  }

  private lookOf(thread?: Thread): Look { return { depth: this.state.look.depth, repositories: thread?.looksIn ?? null } }

  current() { return this.state.threads.find(item => item.id === this.state.active) }

  async unfinishedTask() {
    await this.ready
    const last = this.current()?.turns.at(-1)
    return last?.session && !last.answer ? last.session : undefined
  }

  async finishTask(session: string, answer: string) {
    const last = this.current()?.turns.at(-1)
    if (this.controller || !answer.trim() || last?.session !== session || last.answer) return
    await this.save({ ...last, answer, needsApproval: false }, true)
  }

  /** EVR-4: what was said in a talk stands with the chats. The chat that is open stays open. */
  async keepTalk(id: string, turns: readonly Turn[]) {
    await this.ready
    const thread: Thread = { id, updated: Date.now(), turns: [...turns] }
    this.set({ threads: [thread, ...this.state.threads.filter(item => item.id !== id)] })
    await history(this.owner, thread).catch(() => this.set({ storageFailed: true }))
  }

  private remember(id?: string | null) {
    const key = 'cowork-active/' + this.owner
    try {
      if (id === undefined) return sessionStorage.getItem(key)
      if (id) sessionStorage.setItem(key, id)
      else sessionStorage.removeItem(key)
    } catch { /* History remains available when tab storage is disabled. */ }
  }

  edit(draft: Draft) {
    if (this.controller) return
    // Added once more: the page need not ask for it any longer
    const lost = this.state.lost.filter(name => !draft.files.some(file => file.name === name))
    this.set({ draft, lost, error: null, asks: null, retryExecution: false })
  }
  chooseRepository(repository: ChatRepository | null) { if (!this.controller) this.set({ repository }) }
  /** The person goes on without the files that the browser did not keep. */
  letGo() { if (!this.controller) this.set({ lost: [] }) }
  chooseLook(look: Partial<Look>) {
    if (this.controller) return
    if (look.depth) keepDepth(this.owner, look.depth)
    this.set({ look: { ...this.state.look, ...look } })
  }
  chooseModel(modelId?: string) { if (!this.controller) this.set({ modelId, error: null }) }
  select(id: string | null) {
    if (this.controller) return
    this.selected = true
    this.remember(id)
    this.set({ active: id, look: this.lookOf(this.state.threads.find(thread => thread.id === id)), draft: empty(), repository: null, lost: [], error: null, asks: null, selection: this.state.selection + 1 })
    this.focus?.()
  }

  stop() {
    this.queued = []
    const controller = this.controller
    this.controller = undefined
    controller?.abort()
    this.set({ pending: null })
  }

  private finish(ctrl: AbortController) {
    if (this.controller !== ctrl) return
    this.controller = undefined
    this.set({ pending: null })
    const next = this.queued.shift()
    if (next) void this.ask(next, true)
  }

  private async save(turn: Turn, replace: boolean, known?: ChatRules) {
    const current = this.current()
    const rules = known ?? current?.rules
    const looksIn = this.state.look.repositories
    const thread: Thread = {
      id: current?.id ?? crypto.randomUUID(), updated: Date.now(),
      turns: [...(current?.turns.slice(0, replace ? -1 : undefined) ?? []), turn],
      ...(rules && { rules }),
      ...(looksIn && { looksIn }),
    }
    this.remember(thread.id)
    this.set({ threads: [thread, ...this.state.threads.filter(item => item.id !== thread.id)], active: thread.id, draft: empty(), lost: [],
      pending: turn.session && !turn.answer ? { text: turn.question, answer: '', execution: true, session: turn.session } : null })
    await history(this.owner, thread).catch(() => this.set({ storageFailed: true }))
  }

  /** A chat that begins with what was asked and answered elsewhere (Ask of the company map, USE-10). What stands in the box of Cowork stays there. */
  async begin(turn: Pick<Turn, 'question' | 'answer' | 'asked'>) {
    await this.ready
    // what is being answered there now ends, and its words are in the box again
    if (this.controller) this.stop()
    const { draft, lost, repository } = this.state
    this.select(null)
    await this.save(turn, false)
    this.set({ draft, lost, repository })
  }

  isNewlyAsked = (id: string): boolean => this.newlyAsked.has(id)
  private asked(): NonNullable<Turn['asked']> {
    const asked = { id: crypto.randomUUID(), follows: this.current()?.turns.findLast(turn => turn.asked)?.asked?.id ?? null }
    this.newlyAsked.add(asked.id)
    return asked
  }
  /** A question for the company map itself, such as one that a card offers. What stands in the box stays there. */
  async askMap(question: string, follows: string | null) {
    if (this.controller || !question.trim()) return
    await this.ready
    const { draft, lost } = this.state
    await this.save({ question: question.trim(), answer: '', asked: { ...this.asked(), follows } }, false)
    this.set({ draft, lost })
  }

  /** What the person says to a rule that asks first: the message goes on as it is, or with signs in the place of what the rule found. */
  async answerRule(goesOn: boolean) {
    const { asks } = this.state
    if (!asks) return
    const { key, of, asked } = asks
    await this.ask(this.state.draft, false, { key, through: this.current()?.rules?.through ?? [], said: { of, goesOn, asked } })
  }
  /** The message stays in its box. */
  letRuleGo() { this.set({ asks: null }) }

  async ask(draft = this.state.draft, fromHome = false, said?: CoworkRulesKnown) {
    if (this.controller) {
      if (fromHome) this.queued.push(draft)
      return
    }
    if (fromHome && (draft.pickRepository || draft.repository || !draft.text.trim())) {
      this.select(null)
      this.edit(draft)
      return
    }
    if (!draft.text.trim()) return
    if (fromHome) {
      this.selected = true
      this.remember(null)
    }
    const ctrl = this.controller = new AbortController()
    this.set({ draft, pending: { text: draft.text, answer: '' }, error: null, asks: null, retryExecution: false, ...(fromHome && { active: null, look: this.lookOf(), repository: null, lost: [], selection: this.state.selection + 1 }) })
    try {
      await this.ready
      const message = await messageFor(draft)
      if (ctrl.signal.aborted) return
      if (!message) {
        this.set({ error: { key: 'cloud.cowork.direct.document' } })
        return
      }
      const code = (await this.mayLook()) ? this.state.look : null
      const data = draft.files.length === 0 && message.length <= MAP_ASK_LIMITS.questionChars && await this.mayAsk()
      if (ctrl.signal.aborted) return
      const { modelId } = this.state
      const thread = this.current()
      const rules = said ?? thread?.rules
      const known = rules && { ...rules, through: rules.through.slice(-MAX_LET_THROUGH) }
      const response = await this.send({ message, turns: contextFor(thread), ...(modelId && { modelId }), ...(known && { rules: known }), ...(code && { code: askOf(code) }), ...(data && { data: true as const }) }, ctrl.signal)
      const result = await receive(response, ({ answer, model, kept, steps }) => {
        if (!ctrl.signal.aborted) this.set({ pending: { text: kept === undefined ? draft.text : ownWords(kept), answer, model, ...(steps.length > 0 && { steps }) } })
      })
      if (ctrl.signal.aborted) return
      if ('asks' in result && result.asks) this.set({ asks: result.asks })
      else if ('refused' in result && result.refused) this.set({ error: result.refused })
      else if ('error' in result && result.error) this.set({ error: result.error })
      else if ('isForMap' in result || ('answer' in result && typeof result.answer === 'string')) {
        const { kept } = result
        const through = [...(known?.through ?? []), ...(kept?.through ?? [])]
        const underRules = kept && { underRules: { did: kept.did, rules: kept.rules, ...(kept.contact && { contact: kept.contact }) } }
        if ('isForMap' in result) return await this.save({ question: kept?.message ?? message, answer: '', asked: this.asked(), ...underRules }, false, kept ? { key: kept.key, through } : rules)
        await this.save({
          question: kept?.message ?? message, answer: result.answer, scope: result.scope, model: result.model, ...(result.cut && { cut: true }),
          ...underRules,
          ...(code && result.code && { code: result.code, depth: code.depth, steps: result.steps }),
        }, false, kept ? { key: kept.key, through } : rules)
      }
    } catch (cause) {
      if (!ctrl.signal.aborted) {
        const problem = chatStartProblem(cause)
        this.set({ error: problem.key === 'cloud.cowork.startFailed' ? { key: errors.provider! } : problem })
      }
    } finally {
      this.finish(ctrl)
    }
  }

  /** Only a user's explicit execution action calls this. A model can offer it, never start it. */
  async run(task: Draft, execute: (signal: AbortSignal, onLine: (line: ChatInLine | null) => void) => Promise<{ session: string; kept?: KeptQuestion; reply?: Promise<{ answer: string; needsApproval?: boolean; kept?: KeptQuestion }> }>, offer?: Turn) {
    if (this.controller || !task.text.trim()) return
    const ctrl = this.controller = new AbortController()
    this.set({ pending: { text: task.text, answer: '', execution: true }, error: null, asks: null })
    try {
      await this.ready
      ctrl.signal.throwIfAborted()
      const { session, reply, kept } = await execute(ctrl.signal, line => {
        const { pending } = this.state
        if (this.controller === ctrl && pending && (line || pending.line)) this.set({ pending: { ...pending, line } })
      })
      if (ctrl.signal.aborted) return
      // Persist the session as soon as the runner accepts it. Reloading or
      // leaving while a command is running must never send the command again.
      const started: Turn = { question: task.text, answer: '', scope: 'personal', session, ...kept }
      await this.save(started, !!offer)
      if (!reply || ctrl.signal.aborted) return
      const { kept: later, ...result } = await reply
      if (!ctrl.signal.aborted) await this.save({ ...started, ...later, ...result }, true)
    } catch (cause) {
      if (!ctrl.signal.aborted) this.set({ error: chatStartProblem(cause), retryExecution: true })
    } finally {
      this.finish(ctrl)
    }
  }
}
