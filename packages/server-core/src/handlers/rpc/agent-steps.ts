/**
 * LIV-1: what the agent of an Ask the agent turn does, out of its tool calls: the events `step` and `todo` of
 * `specs:agentChatEvent` (`@nexgile/shared/specs/agent-chat-steps`). Never out of its text.
 *
 * - A call is one step: it starts once the engine has the whole input of the call (it may tell of a call before that, with
 *   nothing in it), and ends with its result. Calls of sub-agents are left out by whoever feeds this.
 * - A step names its tool and what the call was about: an id, a key, or a file of the checkouts that is really there. Search
 *   words, commands, addresses and texts stay here.
 * - The to-do list comes from `TodoWrite` (the whole list each time; the Pi engine's `update_todo_list` is told of as one) or
 *   from `TaskCreate` and `TaskUpdate` (one line each). A line keeps its id while the list changes; one that the agent took off
 *   without doing it is `left_out`, and one that it had done stays done.
 */
import { realpathSync, statSync } from 'fs'
import { isAbsolute, relative, resolve, sep } from 'path'
import {
  SPEC_AGENT_STEP_REF_MAX_CHARS,
  SPEC_AGENT_TODO_LINE_MAX_CHARS,
  SPEC_AGENT_TODO_LINES_MAX,
  specAgentStepTool,
  type SpecAgentChatStep,
  type SpecAgentChatStepTarget,
  type SpecAgentChatTodo,
} from '@nexgile/shared/specs/agent-chat-steps'

/** Lines remembered of a list, also those that are not told. */
const LINES_KEPT = 200
/** Where the code of a release is, beside the repositories (`apps/cloud-runner/src/github/releases.ts`). */
const RELEASES_FOLDER = `.releases${sep}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g

type Input = Record<string, unknown>
type State = SpecAgentChatTodo['lines'][number]['state']

const isFileThere = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const word = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= SPEC_AGENT_STEP_REF_MAX_CHARS ? v.trim() : null)

// ── what a call is about ────────────────────────────────────────────────────

/** Which field of a tool's input names its target. */
const TARGET_FIELDS: Readonly<Record<string, readonly [SpecAgentChatStepTarget['kind'], string]>> = {
  read_spec_document: ['document', 'document'],
  list_document_comments: ['document', 'document'],
  get_document_changes: ['document', 'document'],
  list_backlinks: ['document', 'document'],
  read_wireframe: ['document', 'document'],
  read_frames: ['document', 'document'],
  suggest_spec_change: ['document', 'document'],
  comment_on_document: ['document', 'document'],
  suggest_quality_targets: ['document', 'document'],
  suggest_measured_targets: ['document', 'document'],
  suggest_from_copy: ['document', 'document'],
  propose_wireframe: ['document', 'document'],
  get_work_item: ['workItem', 'item'],
  add_comment: ['workItem', 'item'],
  update_work_item: ['workItem', 'item'],
  update_work_item_status: ['workItem', 'item'],
  read_shared_chats: ['workItem', 'item'],
  read_knowledge_outline: ['knowledgeFile', 'fileId'],
  read_knowledge_file: ['knowledgeFile', 'fileId'],
  view_knowledge_image: ['knowledgeFile', 'fileId'],
  suggest_knowledge_change: ['knowledgeFile', 'file'],
  read_skill: ['skill', 'skill'],
  get_feedback_item: ['feedbackItem', 'item'],
  triage_feedback: ['feedbackItem', 'item'],
  get_feedback_theme: ['theme', 'theme'],
  update_feedback_theme: ['theme', 'theme'],
  get_test_case: ['testCase', 'case'],
  open_repository: ['repository', 'repository'],
}

const outside = (place: string): boolean => !place || place === '..' || place.startsWith(`..${sep}`) || isAbsolute(place)
const realOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A file under the checkouts as `owner/name/path`, or null for one that is not there or outside. */
function codeRef(path: string, workingDirectory: string, isFile: (path: string) => boolean): string | null {
  const root = resolve(workingDirectory)
  const file = isAbsolute(path) ? resolve(path) : resolve(root, path)
  let place = relative(root, file)
  // the engine may name a file by where the folder really is, and either of them may be reached through a link
  if (outside(place)) place = relative(realOf(root), file)
  if (outside(place)) place = relative(realOf(root), realOf(file))
  if (outside(place) || !isFile(file)) return null
  if (place.startsWith(RELEASES_FOLDER)) place = place.slice(RELEASES_FOLDER.length)
  return word(place.split(sep).join('/'))
}

/** What a call of the step `tool` is about; null when it names nothing that a person could open. */
export function stepTarget(tool: string, input: Input, o: { workingDirectory?: string; isFile?: (path: string) => boolean }): SpecAgentChatStepTarget | null {
  const project = word(input.project)
  const inProject = project ? { project } : {}
  if (tool === 'read_code_file') {
    const path = word(input.file_path) ?? word(input.path)
    const ref = path && o.workingDirectory ? codeRef(path, o.workingDirectory, o.isFile ?? isFileThere) : null
    if (!ref) return null
    const line = input.offset
    return { kind: 'code', ref, ...(typeof line === 'number' && Number.isInteger(line) && line >= 1 ? { line } : {}) }
  }
  if (tool === 'read_code_file_as_rules') {
    const [repository, path] = [word(input.repository), word(input.path)]
    // by its id the repository is not a part of the place; without one it is the project's first, which the call does not say
    return repository && path && !UUID.test(repository) ? { kind: 'code', ref: `${repository}/${path}` } : null
  }
  const field = Object.hasOwn(TARGET_FIELDS, tool) ? TARGET_FIELDS[tool]! : null
  if (!field) return null
  const ref = word(input[field[1]])
  if (ref) return { kind: field[0], ref, ...inProject }
  // a document may be named by its spec and which of its documents it is
  const [spec, part] = [word(input.spec), word(input.kind)]
  return tool === 'read_spec_document' && spec && part ? { kind: 'document', ref: spec, part, ...inProject } : null
}

/** Whether the engine may tell of a call before it has the input that says what it is about. */
const waitsForInput = (tool: string): boolean => Object.hasOwn(TARGET_FIELDS, tool) || tool === 'read_code_file' || tool === 'read_code_file_as_rules'

// ── the to-do list ──────────────────────────────────────────────────────────

const STATES: Readonly<Record<string, State>> = { pending: 'open', in_progress: 'doing', completed: 'done' }

interface Line {
  id: string
  words: string
  state: State
  /** The number the engine gave the line (`TaskCreate`). */
  task?: string
  /** The agent's last list does not have it any more. */
  gone?: true | undefined
}

/** The agent's to-do list, with ids that stay. */
export class AgentTodoList {
  private lines: Line[] = []
  private given = 0
  private told = ''

  private line(words: string, state: State, task?: string): Line {
    return { id: `t${++this.given}`, words, state, ...(task ? { task } : {}) }
  }

  private static wordsOf(v: unknown): string {
    if (typeof v !== 'string') return ''
    const words = v.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
    // by whole characters, so that none is cut in two
    return words.length <= SPEC_AGENT_TODO_LINE_MAX_CHARS ? words : `${words.slice(0, SPEC_AGENT_TODO_LINE_MAX_CHARS - 1).replace(/[\ud800-\udbff]$/, '')}…`
  }

  /** `TodoWrite`: the whole list as it is from now on. */
  write(todos: unknown): void {
    if (!Array.isArray(todos)) return
    const next = todos.slice(0, LINES_KEPT).flatMap((todo) => {
      const t = (todo ?? {}) as Input
      const words = AgentTodoList.wordsOf(t.content)
      return words ? [{ words, state: STATES[String(t.status)] ?? 'open' }] : []
    })
    const before = this.lines
    const used = new Set<Line>()
    const sameWords = next.map((n) => {
      const line = before.find((l) => !used.has(l) && l.words === n.words)
      if (line) used.add(line)
      return line ?? null
    })
    // a line that says it in other words, at the same place of a list of the same length, is the same line
    const shown = before.filter((l) => !l.gone)
    const lines = next.map((n, i) => {
      let line = sameWords[i]
      const there = shown[i]
      if (!line && shown.length === next.length && there && !used.has(there)) {
        used.add(there)
        line = there
      }
      return line ? { ...line, ...n, gone: undefined } : this.line(n.words, n.state)
    })
    // what is not in it any more: done stays done, the rest was left out; each after the line it stood behind
    before.forEach((l, i) => {
      if (used.has(l)) return
      const gone: Line = { ...l, state: l.state === 'done' ? 'done' : 'left_out', gone: true }
      let at = 0
      for (let j = i - 1; j >= 0 && at === 0; j--) at = lines.findIndex((x) => x.id === before[j]!.id) + 1
      lines.splice(at, 0, gone)
    })
    this.lines = lines.slice(0, LINES_KEPT)
  }

  /** `TaskCreate`: one more line, under the number its result names. */
  add(subject: unknown, result: unknown): void {
    const words = AgentTodoList.wordsOf(subject)
    const task = typeof result === 'string' ? /#(\d{1,9})/.exec(result)?.[1] : undefined
    if (words && this.lines.length < LINES_KEPT) this.lines.push(this.line(words, 'open', task))
  }

  /** `TaskUpdate`: a line's state, or its words. */
  update(input: Input): void {
    const line = this.lines.find((l) => l.task !== undefined && l.task === String(input.taskId ?? ''))
    if (!line) return
    if (input.status === 'deleted') line.state = line.state === 'done' ? 'done' : 'left_out'
    else line.state = STATES[String(input.status)] ?? line.state
    line.words = AgentTodoList.wordsOf(input.subject) || line.words
  }

  /** The list, when it changed since it was last asked for. What does not fit is counted; lines that were left out go first. */
  changed(): SpecAgentChatTodo | null {
    let shown = this.lines
    for (let i = shown.length - 1; i >= 0 && shown.length > SPEC_AGENT_TODO_LINES_MAX; i--) if (shown[i]!.state === 'left_out') shown = shown.filter((_, j) => j !== i)
    shown = shown.slice(0, SPEC_AGENT_TODO_LINES_MAX)
    if (shown.length === 0) return null
    const todo: SpecAgentChatTodo = { lines: shown.map(({ id, words, state }) => ({ id, words, state })), more: this.lines.length - shown.length }
    const now = JSON.stringify(todo)
    if (now === this.told) return null
    this.told = now
    return todo
  }
}

// ── the steps ───────────────────────────────────────────────────────────────

export interface AgentStepsOptions {
  /** LIV-3: the id of the helper whose steps these are: each carries it, and none has the id of a step of the agent. */
  helper?: string
  /** The MCP source of the chat's session; null: it has none. */
  slug: string | null
  /** The checkouts folder, when the agent may read code. */
  workingDirectory?: string
  isFile?: (path: string) => boolean
  push: (event: { kind: 'step'; step: SpecAgentChatStep } | { kind: 'todo'; todo: SpecAgentChatTodo }) => void
}

export interface AgentToolEvent {
  toolName?: unknown
  toolUseId?: unknown
  input?: unknown
  isError?: unknown
  result?: unknown
}

/** The steps and the to-do list of one turn, told as its tool calls come in. */
export class AgentSteps {
  private readonly todo = new AgentTodoList()
  /** The calls that go on: the step's id, or null while the call's input is waited for. */
  private readonly running = new Map<string, { tool: string; id: string | null }>()
  /** Calls whose result came: the engine tells of a call again when it knows more of it. */
  private readonly ended = new Set<string>()
  /** `TaskCreate` and `TaskUpdate` count once they worked. */
  private readonly tasks = new Map<string, { name: string; input: Input }>()
  private given = 0
  private unnamed = 0
  /** How many calls the turn made: each once, however often the engine told of it. */
  calls = 0

  constructor(private readonly o: AgentStepsOptions) {}

  /** How many calls have not come back yet. */
  get open(): number {
    return this.running.size + this.tasks.size
  }

  started(e: AgentToolEvent): void {
    if (typeof e.toolName !== 'string') return
    const key = typeof e.toolUseId === 'string' && e.toolUseId ? e.toolUseId : `unnamed ${++this.unnamed} ${e.toolName}`
    if (this.ended.has(key)) return
    const input = e.input && typeof e.input === 'object' && !Array.isArray(e.input) ? (e.input as Input) : {}
    const known = this.running.get(key)
    if (!known && !this.tasks.has(key)) this.calls++
    if (e.toolName === 'TodoWrite') {
      this.running.set(key, { tool: '', id: null })
      this.todo.write(input.todos)
      return this.tellTodo()
    }
    if (e.toolName === 'TaskCreate' || e.toolName === 'TaskUpdate') return void this.tasks.set(key, { name: e.toolName, input })
    if (known && known.id !== null) return
    const tool = specAgentStepTool(e.toolName, this.o.slug)
    if (tool === null || (waitsForInput(tool) && Object.keys(input).length === 0)) return void this.running.set(key, { tool: tool ?? '', id: null })
    this.begin(key, tool, input)
  }

  finished(e: AgentToolEvent): void {
    const key = typeof e.toolUseId === 'string' && e.toolUseId ? e.toolUseId : [...this.running.keys()].find((k) => k.startsWith('unnamed ') && k.endsWith(` ${String(e.toolName)}`))
    if (key === undefined || this.ended.has(key)) return
    this.ended.add(key)
    const failed = e.isError === true
    const task = this.tasks.get(key)
    if (task) {
      this.tasks.delete(key)
      if (failed) return
      if (task.name === 'TaskCreate') this.todo.add(task.input.subject, e.result)
      else this.todo.update(task.input)
      return this.tellTodo()
    }
    const call = this.running.get(key)
    if (!call) return
    this.running.delete(key)
    // its input never came: a call with nothing in it
    const id = call.id ?? (call.tool ? this.begin(key, call.tool, {}) : null)
    if (id === null) return
    this.running.delete(key)
    this.o.push({ kind: 'step', step: { id, state: failed ? 'failed' : 'done' } })
  }

  /** The turn ended, or was stopped: what still went on ended with it. */
  close(state: 'done' | 'stopped'): void {
    for (const { id } of this.running.values()) if (id !== null) this.o.push({ kind: 'step', step: { id, state } })
    this.running.clear()
  }

  private begin(key: string, tool: string, input: Input): string {
    const id = `${this.o.helper ?? ''}s${++this.given}`
    const target = stepTarget(tool, input, this.o)
    this.running.set(key, { tool, id })
    this.o.push({ kind: 'step', step: { id, state: 'running', tool, ...(target ? { target } : {}), ...(this.o.helper ? { helper: this.o.helper } : {}) } })
    return id
  }

  private tellTodo(): void {
    const todo = this.todo.changed()
    if (todo) this.o.push({ kind: 'todo', todo })
  }
}
