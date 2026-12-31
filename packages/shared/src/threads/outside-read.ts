/**
 * DOR-2 (#2307): what somebody outside the app reads of a thread that was started from there: its chat, and the files that it changed.
 * platform-api's `cowork-doors` service asks the runner for it with `threads:readOutsideThread`; docs/cloud/api-threads.md says who may.
 *
 * - `outsideThreadMessages`: the chat as a caller reads it. The words of people come without what the app wrote around them for the agent,
 *   what the app itself told the agent is left out, and so are the steps (commands, files): they stay in the app. A button of a pull request says what
 *   was asked for with it.
 *   Whoever watches it work asks for the steps too (`steps`, CLI-2): one line for each, without what came out of it.
 * - `patch` (CLI-2): what it changed, as a patch that Git applies, and apart from it what its person had sent along with the start.
 * - `outsideReport`: its last report, whole (DOR-4); `outside-asks.ts` has what it asks to approve.
 * - `outsideMessagePage`: a page of it, the oldest message first, no larger than one answer of a runner may be.
 *
 * Pure and browser-safe.
 */
import { z } from 'zod'
import { redactSecretsInText } from '../utils/redaction.ts'
import type { OutsideAsk } from './outside-asks.ts'
import { FROM_OUTSIDE_TAG, OUTSIDE_NOTE_START, outsideWordsBack, type OutsideThreadRefusal } from './outside.ts'
import { askedOfTool, isPersonsWords } from './pane.ts'
import { pressedInstruction } from './pull-requests.ts'
import { REVIEW_MAX_FILES, type ThreadChangedFileStatus } from './review.ts'
import type { ThreadRecord } from './types.ts'

/** The longest text of one message, and of all of a page together. */
export const OUTSIDE_READ_TEXT_MAX = 20_000
export const OUTSIDE_READ_PAGE_CHARS = 400_000
export const OUTSIDE_READ_PAGE_MAX = 100
/** The longest report of a thread. */
export const OUTSIDE_READ_REPORT_MAX = 40_000
/** The longest line of a step. */
export const OUTSIDE_READ_STEP_MAX = 300
/** The two patches of an answer together. */
export const OUTSIDE_READ_PATCH_MAX_BYTES = 8 * 1024 * 1024
/** Changed files that an answer lists. */
export const OUTSIDE_READ_FILES_MAX = REVIEW_MAX_FILES

export interface OutsideThreadMessage {
  id: string
  /** `step`: what the agent did between its words. */
  from: 'person' | 'agent' | 'step'
  /** The person who wrote it, where the chat knows it. */
  name?: string
  /** The door it came through; absent: it was written in the app. */
  door?: string
  text: string
  /** The text was longer. */
  cut?: true
  /** The agent said it between two steps, and goes on. */
  interim?: true
  /** Of a step: its tool, and how it went. */
  tool?: string
  step?: 'running' | 'done' | 'failed'
  at: string
}

export interface OutsideChangedFile {
  path: string
  status: ThreadChangedFileStatus
  added: number
  removed: number
  binary?: true
}

export type ReadOutsideThreadRequest = { id: string } & ({ what: 'messages'; after?: string; limit: number; steps?: boolean } | { what: 'changes' } | { what: 'patch' } | { what: 'now'; edits?: boolean })
export type ReadOutsideThreadResult =
  | { ok: true; what: 'messages'; messages: OutsideThreadMessage[]; more: boolean }
  /** `base`: what the files are compared with. `gone`: its branch is no longer in the workspace. */
  | { ok: true; what: 'changes'; files: OutsideChangedFile[]; more: boolean; base?: string; gone?: true }
  /**
   * Base64. `sent`: from `baseCommit` to what the thread began with, when changes came along. `patch`: from there to what it has now, saved
   * or not. `base`: the branch that it goes into. `tooLarge`: they are more than one answer holds.
   */
  | { ok: true; what: 'patch'; base?: string; baseCommit?: string; sent?: string; patch?: string; tooLarge?: true; gone?: true }
  /** DOR-4: its last report, whole, and what it asks a person to approve now. */
  | { ok: true; what: 'now'; report: { text: string; cut?: true } | null; asks: OutsideAsk[] }
  | { ok: false; code: OutsideThreadRefusal | 'unknown_message'; message: string }

const readRequest = z.discriminatedUnion('what', [
  z.object({ id: z.string().min(1).max(200), what: z.literal('messages'), after: z.string().min(1).max(300).optional(), limit: z.number().int().min(1).max(OUTSIDE_READ_PAGE_MAX), steps: z.boolean().optional() }),
  z.object({ id: z.string().min(1).max(200), what: z.literal('changes') }),
  z.object({ id: z.string().min(1).max(200), what: z.literal('patch') }),
  z.object({ id: z.string().min(1).max(200), what: z.literal('now'), edits: z.boolean().optional() }),
])
export function readReadOutside(raw: unknown): { request: ReadOutsideThreadRequest } | { problem: string } {
  const { success, data, error } = readRequest.safeParse(raw)
  if (success) return { request: data }
  const [issue] = error.issues
  return { problem: `${issue?.path.join('.') || 'The request'}: ${issue?.message ?? 'cannot be read'}` }
}

/** What is read of a message of the chat. */
export interface ChatMessage {
  id: string
  role: string
  content: string
  timestamp: number
  isIntermediate?: boolean
  /** An agent that the thread's agent asked said it. */
  parentToolUseId?: string
  hidden?: boolean
  sender?: string
  author?: { name?: string }
  outside?: { door: string }
  toolName?: string
  toolDisplayName?: string
  toolIntent?: string
  toolInput?: Record<string, unknown>
  toolStatus?: string
  isError?: boolean
}

const BLOCK = new RegExp(`<${FROM_OUTSIDE_TAG} door="([^"]*)"[^>\\n]*>\\n([\\s\\S]*?)\\n</${FROM_OUTSIDE_TAG}>`, 'g')
/** The app wrote it for the agent. */
const isFromApp = (text: string): boolean => !isPersonsWords({ role: 'user', content: text })

const cut = (text: string, max = OUTSIDE_READ_TEXT_MAX): { text: string; cut?: true } => (text.length <= max ? { text } : { text: text.slice(0, max).toWellFormed(), cut: true })
const readable = (text: string) => cut(redactSecretsInText(text.trim()))

/** What a thread said last about its work, whole. */
export function outsideReport(thread: Pick<ThreadRecord, 'lastReport'>): { text: string; cut?: true } | null {
  const text = thread.lastReport?.report.summary.trim()
  return text ? cut(redactSecretsInText(text), OUTSIDE_READ_REPORT_MAX) : null
}

interface Words {
  text: string
  door?: string
}

/** The words from outside in the task of a thread: those that started it, and what was added before it did. */
const taskWords = (task: string): Words[] => [...task.matchAll(BLOCK)].map(([, door, text]) => ({ text: outsideWordsBack(text!), door: door! }))

/** What people wrote in a message of the role `user`. Words that waited for the thread's next turn come together, each after its note, with what the app had to say besides. */
function peoplesWords({ content, outside }: ChatMessage): Words[] {
  const door = outside ? { door: outside.door } : {}
  if (!content.includes(OUTSIDE_NOTE_START)) return isFromApp(content) ? [] : [{ text: outside ? outsideWordsBack(content) : pressedInstruction(content) ?? content, ...door }]
  return content.split(OUTSIDE_NOTE_START).slice(1).flatMap((part) => {
    const words = part.slice(part.indexOf('\n') + 1).trim().split('\n\n')
    const app = words.findIndex(isFromApp)
    const text = (app < 0 ? words : words.slice(0, app)).join('\n\n').trim()
    return text ? [{ text: outsideWordsBack(text), ...door }] : []
  })
}

/** The thread's record, as far as its first words need it. */
export type ReadThread = Pick<ThreadRecord, 'task' | 'createdAt' | 'outside'>

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A step in one line: the tool, and the command, the file or the words it was given. What came out of it stays in the app. */
function stepLine(message: ChatMessage, folder: string | undefined, at: string): OutsideThreadMessage {
  const { command, about } = askedOfTool(message.toolInput)
  const name = message.toolDisplayName || message.toolName?.replace(/^mcp__/, '').replaceAll('__', ' ') || 'Step'
  const words = command.split('\n', 1)[0]! || (folder ? about.replaceAll(`${folder}/`, '') : about) || message.toolIntent || ''
  const isOver = message.toolStatus === undefined || message.toolStatus === 'completed' || message.toolStatus === 'backgrounded' || message.toolStatus === 'error'
  return {
    id: message.id, from: 'step', tool: cut(oneLine(name), 100).text, ...cut(redactSecretsInText(oneLine(words)), OUTSIDE_READ_STEP_MAX),
    step: message.isError || message.toolStatus === 'error' ? 'failed' : isOver ? 'done' : 'running', at,
  }
}

/** The chat as a caller outside reads it, the oldest message first. Secrets are masked in all of it. `steps`: with what the agent did, in the folder `folder`. */
export function outsideThreadMessages(thread: ReadThread, chat: readonly ChatMessage[], { steps = false, folder }: { steps?: boolean; folder?: string } = {}): OutsideThreadMessage[] {
  const person = (words: readonly Words[], id: string, name: string | undefined, at: string) =>
    words.map(({ text, door }, i): OutsideThreadMessage => ({ id: i === 0 ? id : `${id}.${i + 1}`, from: 'person', ...(name?.trim() ? { name: name.trim() } : {}), ...(door ? { door } : {}), ...readable(text), at }))
  return [
    ...person(taskWords(thread.task), 'task', thread.outside?.person.name, thread.createdAt),
    ...chat.flatMap((message): OutsideThreadMessage[] => {
      if (message.parentToolUseId) return []
      const at = new Date(message.timestamp).toISOString()
      if (message.role === 'tool') return steps ? [stepLine(message, folder, at)] : []
      if (!message.content?.trim()) return []
      if (message.role === 'assistant') return [{ id: message.id, from: 'agent', ...readable(message.content), ...(message.isIntermediate ? { interim: true as const } : {}), at }]
      // the first message of the chat, with the task and its rules, is hidden: its words stand above
      if (message.role !== 'user' || message.sender || (message.hidden && !message.content.includes(OUTSIDE_NOTE_START))) return []
      return person(peoplesWords(message), message.id, message.author?.name, at)
    }),
  ]
}

/** At most `limit` messages after the one with the id `after`; null: there is no such message (any more). */
export function outsideMessagePage(all: readonly OutsideThreadMessage[], after: string | undefined, limit: number): { messages: OutsideThreadMessage[]; more: boolean } | null {
  const from = after === undefined ? 0 : all.findIndex((message) => message.id === after) + 1
  if (after !== undefined && from === 0) return null
  const messages: OutsideThreadMessage[] = []
  let chars = 0
  for (const message of all.slice(from, from + limit)) {
    chars += message.text.length
    if (messages.length > 0 && chars > OUTSIDE_READ_PAGE_CHARS) break
    messages.push(message)
  }
  return { messages, more: from + messages.length < all.length }
}
