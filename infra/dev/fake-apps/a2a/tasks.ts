/** The tasks of the made-up agent: their steps, the open lines, the calls back, and who may see what (BAS-3, #1982). */
import { BadCommand, type Around, type Send } from '../core.ts'
import { isLoopback } from '../oauth.ts'
import { oldTask } from './old.ts'
import { A2aError, invalid, isInterrupted, isOver, type Artifact, type CallBack, type Message, type State, type StreamResponse, type Task } from './protocol.ts'
import type { Known, Step } from './shipments.ts'

/** An open line: what happens is put in, and read out in the same order. */
export class Line {
  private readonly events: StreamResponse[] = []
  private wake: () => void = () => {}
  private ended = false
  isCut = false

  push(event: StreamResponse): void {
    this.events.push(event)
    this.wake()
  }
  /** Nothing comes any more. What is in it is still read. */
  end(): void {
    this.ended = true
    this.wake()
  }
  /** Somebody listens. Whoever has left hears nothing more. */
  get isOpen(): boolean {
    return !this.ended
  }
  /** As when the line breaks: what is not read yet is lost. */
  cut(): void {
    this.isCut = true
    this.end()
  }
  /** The next event with whether it is the last one, or null at the end. */
  async next(): Promise<{ event: StreamResponse; last: boolean } | null> {
    for (;;) {
      if (this.isCut) return null
      const event = this.events.shift()
      if (event) return { event, last: this.ended && this.events.length === 0 }
      if (this.ended) return null
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
    }
  }
}

/** A task with what only the agent knows of it. */
export interface Doing {
  task: Task
  /** Who asked. Nobody else sees it. */
  owner: string
  /** What it was asked in this task, as it arrived. */
  asked: Message[]
  known: Known
  /** What is still to be done. */
  steps: Step[]
  /** Changes when a new message comes, so that what waits for its time from before does nothing. */
  turn: number
  /** The app cannot break it off. */
  fixed: boolean
  lines: Set<Line>
  /** `old`: in the form of version 0.3. */
  callBacks: Map<string, { config: CallBack; old: boolean }>
  /** Calls back that wait until the answer to a message is given. */
  held: (() => void)[] | null
  /** The calls back go out one after the other. */
  sending: Promise<unknown>
  /** The last change, in order: two changes in the same millisecond keep their order. */
  changed: number
  accepts: readonly string[] | null
}

export interface TaskSettings {
  /** How long each step takes. */
  pace_ms: number
  /** What a second message with the same number does: the document leaves it to the agent (3.3.1). */
  same_message: 'new_task' | 'same_task'
  /** Each call back arrives so often. */
  call_back_times: number
  /** The calls back go out before the answer to the message, and not after it. */
  call_back_first: boolean
  /** A contextId that the app made up: refused, or taken. The document leaves it to the agent (3.4.1). */
  contexts: 'own' | 'any'
  /** A task that was answered shows its question until the next step is done, as agents that are made with the kits of the protocol do. */
  question_stays: boolean
}

const MOST_CALL_BACKS = 10

export class Tasks {
  readonly all = new Map<string, Doing>()
  readonly contexts = new Map<string, { owner: string; known: Known }>()
  private counted = 0

  constructor(private readonly around: Around, private readonly settings: () => TaskSettings) {}

  /** The task when it is there for this app; a task of somebody else is not found, as one that is not there (3.3.2). */
  of(owner: string, id: string): Doing {
    const doing = this.all.get(id)
    if (!doing || doing.owner !== owner) throw new A2aError('TASK_NOT_FOUND', undefined, { metadata: { taskId: id.slice(0, 200), timestamp: this.around.now().toISOString() } })
    return doing
  }

  open(owner: string, message: Message): Doing {
    const there = message.contextId === undefined ? undefined : this.contexts.get(message.contextId)
    if (message.contextId !== undefined && there?.owner !== owner && (there !== undefined || this.settings().contexts === 'own')) throw invalid({ field: 'message.contextId', description: 'is unknown: this agent makes the contextId itself, so a first message has none' })
    const contextId = message.contextId ?? crypto.randomUUID()
    const context = this.contexts.get(contextId) ?? { owner, known: {} }
    this.contexts.set(contextId, context)
    const doing: Doing = { task: { id: crypto.randomUUID(), contextId, status: { state: 'TASK_STATE_SUBMITTED', timestamp: this.around.now().toISOString() } }, owner, asked: [], known: context.known, steps: [], turn: 0, fixed: false, lines: new Set(), callBacks: new Map(), held: null, sending: Promise.resolve(), changed: ++this.counted, accepts: null }
    this.all.set(doing.task.id, doing)
    return doing
  }

  /** A message of the app belongs to the task from now on. */
  hears(doing: Doing, message: Message): void {
    const kept: Message = { ...message, taskId: doing.task.id, contextId: doing.task.contextId }
    doing.asked.push(kept)
    doing.turn++
    ;(doing.task.history ??= []).push(kept)
  }

  /** Tells every open line and every address for calls back. */
  private tell(doing: Doing, event: StreamResponse, state: State | null): void {
    doing.changed = ++this.counted
    const closes = state !== null && (isOver(state) || state === 'TASK_STATE_INPUT_REQUIRED')
    for (const line of doing.lines) {
      line.push(structuredClone(event))
      if (closes) line.end()
    }
    if (closes) doing.lines.clear()
    for (const { config, old } of doing.callBacks.values()) {
      const go = this.callBack(doing, config, old, structuredClone(event), state)
      if (doing.held) doing.held.push(go)
      else go()
    }
  }

  private callBack(doing: Doing, config: CallBack, old: boolean, event: StreamResponse, state: State | null): () => void {
    const { call_back_times: times } = this.settings()
    // 0.3 sends the whole task, and only 1.0 says which piece is new
    if (old && state === null) return () => {}
    const kind = `call back/${event.statusUpdate?.status.state ?? (event.artifactUpdate ? 'artifact' : 'task')}`
    const body = JSON.stringify(old ? oldTask(structuredClone(doing.task)) : event)
    const send: Send = {
      service: 'a2a', kind, url: config.url, body, timeoutMs: 15_000, again: [1000, 10_000, 60_000],
      headers: signed => ({
        'content-type': old ? 'application/json' : 'application/a2a+json',
        // The protocol has no time in it, so a call back that somebody kept looks like a right one: the app has to know what it has seen
        ...(config.authentication ? { authorization: `${config.authentication.scheme} ${signed === 'wrong' ? 'made-up-wrong-credentials' : (config.authentication.credentials ?? '')}`.trim() } : {}),
        ...(config.token ? { 'x-a2a-notification-token': signed === 'wrong' ? 'made-up-wrong-token' : config.token } : {}),
      }),
    }
    return () => {
      for (let i = 0; i < times; i++) doing.sending = doing.sending.then(() => (doing.callBacks.has(config.id) ? this.around.send(send) : undefined))
    }
  }

  /** While `work` answers a message, the calls back of its task are kept: they go out after the answer, or before it when that was ordered. */
  async holding<T>(doing: Doing, work: () => Promise<T>): Promise<T> {
    if (this.settings().call_back_first) {
      const answer = await work()
      await doing.sending
      return answer
    }
    const mine = (doing.held ??= [])
    try {
      return await work()
    } finally {
      this.around.later(() => {
        if (doing.held === mine) doing.held = null
        for (const go of mine.splice(0)) go()
        return doing.sending
      }, 0)
    }
  }

  status(doing: Doing, state: State, message?: Pick<Message, 'parts'>): void {
    const { task } = doing
    const said: Message | undefined = message && { messageId: crypto.randomUUID(), contextId: task.contextId, taskId: task.id, role: 'ROLE_AGENT', parts: message.parts }
    task.status = { state, ...(said ? { message: said } : {}), timestamp: this.around.now().toISOString() }
    if (said) (task.history ??= []).push(said)
    this.tell(doing, { statusUpdate: { taskId: task.id, contextId: task.contextId, status: task.status } }, state)
  }

  artifact(doing: Doing, given: NonNullable<Step['artifact']>, append: boolean | undefined, last: boolean | undefined): void {
    const { task } = doing
    const list = (task.artifacts ??= [])
    const { accepts } = doing
    const parts = given.parts.filter(part => accepts === null || part.mediaType === undefined || accepts.some(mode => mode === part.mediaType || mode === '*/*' || (mode.endsWith('/*') && part.mediaType!.startsWith(mode.slice(0, -1)))))
    if (parts.length === 0) return
    const known = append ? (given.artifactId === undefined ? list.at(-1) : list.find(artifact => artifact.artifactId === given.artifactId)) : undefined
    const artifact: Artifact = { ...given, artifactId: known?.artifactId ?? given.artifactId ?? crypto.randomUUID(), parts }
    if (known) known.parts.push(...parts)
    else list.push(structuredClone(artifact))
    this.tell(doing, { artifactUpdate: { taskId: task.id, contextId: task.contextId, artifact, ...(append === undefined ? {} : { append }), ...(last === undefined ? {} : { lastChunk: last }) } }, null)
  }

  /** Does the steps until the task waits for somebody, is over, or has nothing more to do. */
  go(doing: Doing): void {
    const { turn } = doing
    const step = doing.steps[0]
    if (!step || isOver(doing.task.status.state)) return
    const now = (): Promise<unknown> => {
      // A new message, or somebody broke it off, in the meantime
      if (doing.turn !== turn || isOver(doing.task.status.state)) return Promise.resolve()
      doing.steps.shift()
      this.do(doing, step)
      if (step.state === undefined || !isInterrupted(step.state)) this.go(doing)
      return doing.sending
    }
    const wait = step.wait_ms ?? this.settings().pace_ms
    if (wait > 0) this.around.later(now, wait)
    else void now()
  }

  do(doing: Doing, step: Step): void {
    const words = doing.asked.flatMap(message => message.parts.map(part => part.text ?? '')).filter(text => text !== '').join('\n')
    const said = (text: string) => text.replaceAll('{words}', () => words)
    step.run?.()
    if (step.cut) {
      for (const line of doing.lines) line.cut()
      doing.lines.clear()
    }
    if (step.artifact) this.artifact(doing, { ...step.artifact, parts: step.artifact.parts.map(part => (part.text === undefined ? part : { ...part, text: said(part.text) })) }, step.append, step.last)
    if (step.state) this.status(doing, step.state, step.parts ? { parts: step.parts } : step.text === undefined ? undefined : { parts: [{ text: said(step.text) }] })
  }

  /** A line that begins with the task as it stands now. */
  line(doing: Doing, historyLength?: number): Line {
    const line = new Line()
    line.push({ task: shown(doing.task, { historyLength }) })
    if (isOver(doing.task.status.state)) line.end()
    else doing.lines.add(line)
    return line
  }

  cancel(doing: Doing): void {
    const { state } = doing.task.status
    if (isOver(state) || doing.fixed) throw new A2aError('TASK_NOT_CANCELABLE', undefined, { metadata: { taskId: doing.task.id, state } })
    doing.turn++
    doing.steps = []
    this.status(doing, 'TASK_STATE_CANCELED')
  }

  // ── Calls back ────────────────────────────────────────────────────────────────────────────────────────────────────

  addCallBack(doing: Doing, config: Partial<CallBack> & { url: string }, field: string, old: boolean): CallBack {
    if (!isLoopback(config.url)) throw invalid({ field: `${field}url`, description: 'is an address of this machine, such as http://127.0.0.1:4150/a2a/call-back: the made-up services send nothing elsewhere' })
    const id = config.id || crypto.randomUUID()
    if (!doing.callBacks.has(id) && doing.callBacks.size >= MOST_CALL_BACKS) throw invalid({ field: `${field}url`, description: `is one too many: a task has at most ${MOST_CALL_BACKS} addresses for calls back` })
    const kept: CallBack = { ...config, id, taskId: doing.task.id }
    doing.callBacks.set(id, { config: kept, old })
    return kept
  }

  reset(): void {
    for (const doing of this.all.values()) for (const line of doing.lines) line.cut()
    this.all.clear()
    this.contexts.clear()
  }

  /** A command names a task by its number, or means the last one. */
  named(id: unknown): Doing {
    const doing = id === undefined ? [...this.all.values()].at(-1) : this.all.get(String(id))
    if (!doing) throw new BadCommand(id === undefined ? 'nobody asked for anything yet' : `there is no task ${JSON.stringify(String(id).slice(0, 60))}`)
    return doing
  }
}

/** A task as it is given out: as much of the history as was asked for, and the artifacts only where they belong. */
export function shown(task: Task, { historyLength, artifacts = true }: { historyLength?: number; artifacts?: boolean } = {}): Task {
  const { history, artifacts: made, ...rest } = structuredClone(task)
  const kept = historyLength === undefined ? history : historyLength === 0 ? undefined : history?.slice(-historyLength)
  return { ...rest, ...(artifacts && made ? { artifacts: made } : {}), ...(kept && kept.length > 0 ? { history: kept } : {}) }
}
