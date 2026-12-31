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
}
export type Thread = { id: string; updated: number; turns: Turn[] }
export type Draft = { text: string; files: readonly File[]; repository?: ChatRepository | null; pickRepository?: boolean }
type Pending = { text: string; answer: string; model?: string; execution?: boolean; session?: string
  /** All workspaces are busy, and the task waits for its turn (TIM-4). */
  line?: ChatInLine | null }
interface Snapshot {
  selection: number
  modelId?: string
  threads: Thread[]
  active: string | null
  pending: Pending | null
  error: AgentsProblem | null
  retryExecution?: boolean
  draft: Draft
  /** The code that the chat is about, as the person chose it. */
  repository: ChatRepository | null
  /** The names of files that stood in the box before the page was loaded again, and that the browser did not keep. */
  lost: readonly string[]
  storageFailed: boolean
}

const empty = (): Draft => ({ text: '', files: [] })
const MAX_CHARS = 64_000
const MAX_CONTEXT = 80_000

const workspaceKey = (owner: string) => 'cowork-workspace/' + owner

/** Whoever once let their workspace start to answer a message is not asked again in this browser. */
export function mayAnswerInWorkspace(owner: string): boolean {
  try { return localStorage.getItem(workspaceKey(owner)) === '1' } catch { return false }
}

export function allowAnswersInWorkspace(owner: string) {
  try { localStorage.setItem(workspaceKey(owner), '1') } catch { /* Asked again next time. */ }
}

/** The API validates the same turn limits. Never send tools, links or system instructions from history. */
export function contextFor(thread?: Thread) {
  const turns: { question: string; answer: string }[] = []
  let remaining = MAX_CONTEXT
  for (const turn of (thread?.turns ?? []).slice(-20).reverse()) {
    if (!turn.answer || (turn.scope && !turn.session)) continue
    remaining -= turn.question.length + turn.answer.length
    if (remaining < 0) break
    turns.unshift({ question: turn.question, answer: turn.answer })
  }
  return turns
}

export function supportsDocuments(files: readonly File[]) {
  return files.every(file => kindOf(file) === 'text')
}

export async function messageFor({ text, files }: Draft) {
  if (!supportsDocuments(files) || files.reduce((total, file) => total + file.size, 0) > MAX_CHARS) return null
  let message = text.trim()
  for (const file of files) {
    const content = await file.text()
    if (content.includes('\0')) return null
    message += '\n\nAttached document ' + JSON.stringify(file.name) + ':\n' + content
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
}

export async function receive(response: Response, update: (answer: string, model?: string) => void) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('No chat stream')
  const decoder = new TextDecoder()
  let answer = '', pending = ''
  let model: string | undefined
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
        if (event.error) return { error: Object.hasOwn(errors, event.error) ? errors[event.error]! : errors.provider! } as const
        if (event.done) {
          const scope: Scope | undefined = event.scope === 'personal' || event.scope === 'repository' ? event.scope : undefined
          if (!scope && !answer.trim()) throw new Error('Empty reply')
          return { answer, model, scope, ...(event.cut === true && { cut: true }) } as const
        }
        if (typeof event.model === 'string') model = event.model
        if (typeof event.text === 'string') answer += event.text
        update(answer, model)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Browser-local, per-member history. Each thread has its own key to avoid overwriting chats in another tab. */
async function history(owner: string, write?: Thread): Promise<Thread[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('nexgile-cowork', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('threads')
    open.onerror = open.onblocked = () => reject(new Error('History unavailable'))
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('threads', write ? 'readwrite' : 'readonly')
      const store = tx.objectStore('threads')
      const read = write ? undefined : store.getAll(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))
      if (write) store.put(write, [owner, write.id])
      tx.oncomplete = () => resolve(read?.result ?? [])
      tx.onabort = () => reject(new Error('History unavailable'))
      db.close()
    }
  })
}

type Send = (input: { message: string; modelId?: string; turns: ReturnType<typeof contextFor> }, signal: AbortSignal) => Promise<Response>

/** Owned by the signed-in web tab so switching products never repeats a turn. */
export class ChatBook {
  private state: Snapshot = { selection: 0, threads: [], active: null, pending: null, error: null, draft: empty(), repository: null, lost: [], storageFailed: false }
  private listeners = new Set<() => void>()
  private controller?: AbortController
  private queued: Draft[] = []
  private selected = false
  private readonly ready: Promise<void>
  focus?: () => void

  constructor(private owner: string, private send: Send) {
    // What was not sent before this page was loaded: the way to the settings and back loads it twice
    const kept = readDraft(owner)
    if (kept) this.state = { ...this.state, draft: { text: kept.text, files: kept.files }, repository: kept.repository, lost: kept.lost }
    this.ready = history(owner).then(threads => {
      const active = this.selected ? null : this.remember()
      this.set({ threads: threads.sort((a, b) => b.updated - a.updated),
        ...(active && threads.some(thread => thread.id === active) && { active }) })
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
    this.set({ draft, lost, error: null, retryExecution: false })
  }
  chooseRepository(repository: ChatRepository | null) { if (!this.controller) this.set({ repository }) }
  /** The person goes on without the files that the browser did not keep. */
  letGo() { if (!this.controller) this.set({ lost: [] }) }
  chooseModel(modelId?: string) { if (!this.controller) this.set({ modelId, error: null }) }
  select(id: string | null) {
    if (this.controller) return
    this.selected = true
    this.remember(id)
    this.set({ active: id, draft: empty(), repository: null, lost: [], error: null, selection: this.state.selection + 1 })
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

  private async save(turn: Turn, replace: boolean) {
    const current = this.current()
    const thread = {
      id: current?.id ?? crypto.randomUUID(), updated: Date.now(),
      turns: [...(current?.turns.slice(0, replace ? -1 : undefined) ?? []), turn],
    }
    this.remember(thread.id)
    this.set({ threads: [thread, ...this.state.threads.filter(item => item.id !== thread.id)], active: thread.id, draft: empty(), lost: [],
      pending: turn.session && !turn.answer ? { text: turn.question, answer: '', execution: true, session: turn.session } : null })
    await history(this.owner, thread).catch(() => this.set({ storageFailed: true }))
  }

  async ask(draft = this.state.draft, fromHome = false) {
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
    this.set({ draft, pending: { text: draft.text, answer: '' }, error: null, retryExecution: false, ...(fromHome && { active: null, repository: null, lost: [], selection: this.state.selection + 1 }) })
    try {
      await this.ready
      const message = await messageFor(draft)
      if (ctrl.signal.aborted) return
      if (!message) {
        this.set({ error: { key: 'cloud.cowork.direct.document' } })
        return
      }
      const { modelId } = this.state
      const response = await this.send({ message, turns: contextFor(this.current()), ...(modelId && { modelId }) }, ctrl.signal)
      const result = await receive(response, (answer, model) => {
        if (!ctrl.signal.aborted) this.set({ pending: { text: draft.text, answer, model } })
      })
      if (ctrl.signal.aborted) return
      if ('error' in result && result.error) this.set({ error: { key: result.error } })
      else if ('answer' in result && typeof result.answer === 'string') {
        await this.save({ question: message, answer: result.answer, scope: result.scope, model: result.model, ...(result.cut && { cut: true }) }, false)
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
  async run(task: Draft, execute: (signal: AbortSignal, onLine: (line: ChatInLine | null) => void) => Promise<{ session: string; reply?: Promise<{ answer: string; needsApproval?: boolean }> }>, offer?: Turn) {
    if (this.controller || !task.text.trim()) return
    const ctrl = this.controller = new AbortController()
    this.set({ pending: { text: task.text, answer: '', execution: true }, error: null })
    try {
      await this.ready
      ctrl.signal.throwIfAborted()
      const { session, reply } = await execute(ctrl.signal, line => {
        const { pending } = this.state
        if (this.controller === ctrl && pending && (line || pending.line)) this.set({ pending: { ...pending, line } })
      })
      if (ctrl.signal.aborted) return
      // Persist the session as soon as the runner accepts it. Reloading or
      // leaving while a command is running must never send the command again.
      const started: Turn = { question: task.text, answer: '', scope: 'personal', session }
      await this.save(started, !!offer)
      if (!reply || ctrl.signal.aborted) return
      const result = await reply
      if (!ctrl.signal.aborted) await this.save({ ...started, ...result }, true)
    } catch (cause) {
      if (!ctrl.signal.aborted) this.set({ error: chatStartProblem(cause), retryExecution: true })
    } finally {
      this.finish(ctrl)
    }
  }
}
