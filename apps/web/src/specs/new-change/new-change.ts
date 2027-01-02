/**
 * HLP-2: the page "Say what you want to build", without React: what it shows of the chat behind it, what the agent is asked, and the
 * page that somebody writes themselves.
 *
 * - The chat is in the address, so a reload and a second tab show the same. Before the first question there is none.
 * - The words stay in this browser until the page is made, for this person and this project (`keptWords`).
 */
import { AGENT_CHAT_LIMITS, type AgentChatMessage, type CreateSpecRequest } from '@nexgile/platform-client'
import { changeKindOf, isNearlySameName, pageAbout } from '@nexgile/spec-model/new-change'
import { NEW_CHANGE_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage } from '../../shell/steady-storage'
import { streamingAnswer } from '../agent/chat/store'
import { cutAt } from '../components/piece-text'
import type { NewSpecValues } from '../new-spec-form'
import { specNameOf } from '../start/start-spec'
import { isChange, typeOfKind, type ChangeProposal } from './change-card'

/** 5,000 words and more. */
export const CHANGE_TEXT_MAX = 40_000

// ── the chat behind the page ────────────────────────────────────────────────

/** What the page shows. `said`: the agent answered, and proposed no page. */
export type ChangeView =
  | { at: 'write' }
  | { at: 'reading' }
  | { at: 'card' | 'made'; message: AgentChatMessage; proposal: ChangeProposal }
  | { at: 'said' | 'failed'; message: AgentChatMessage }

export function changeViewOf(messages: readonly AgentChatMessage[]): ChangeView {
  // the chat goes on beside the page that was made: this page is about that one from then on
  for (const message of messages) {
    const proposal = message.proposals.find(isChange)
    if (proposal?.applied) return { at: 'made', message, proposal }
  }
  if (streamingAnswer(messages)) return { at: 'reading' }
  const last = messages.findLast((one) => one.role === 'agent')
  if (!last) return { at: 'write' }
  const proposal = last.proposals.find(isChange)
  if (proposal) return { at: 'card', message: last, proposal }
  return { at: last.status === 'done' ? 'said' : 'failed', message: last }
}

/** What the person said last, as it was sent. */
export const saidLast = (messages: readonly AgentChatMessage[]): string => messages.findLast((one) => one.role === 'person')?.text ?? ''

/** Another one than before: something was said, answered or agreed to. */
export const stateKey = (messages: readonly AgentChatMessage[]): string => messages.map((one) => `${one.id}:${one.status}:${one.proposals.map((proposal) => (proposal.applied ? 1 : 0)).join('')}`).join()

// ── the question ────────────────────────────────────────────────────────────

const REST_NAME = 'what-i-want.txt'

/** The words as a question of a chat; what is longer than one may be goes with it as a file, whole. `cut` says so in the question. */
export function asQuestion(words: string, cut: (file: string) => string): { text: string; file: File | null } {
  const text = words.trim()
  const max = AGENT_CHAT_LIMITS.messageChars
  if ([...text].length <= max) return { text, file: null }
  const note = `\n\n${cut(REST_NAME)}`
  return { text: `${[...text].slice(0, max - [...note].length).join('')}${note}`, file: new File([text], REST_NAME, { type: 'text/plain' }) }
}

// ── written by the person ───────────────────────────────────────────────────

/** The page of the project that the words are about already. */
export function pageThere<T extends { title: string }>(words: string, pages: readonly T[]): T | null {
  if (!words.trim()) return null
  const name = specNameOf(words)
  // the page of exactly this name comes before one of nearly the same name
  const exact = pages.find((page) => page.title.trim().toLowerCase() === name.trim().toLowerCase())
  return exact ?? pageAbout(words, pages) ?? pages.find((page) => isNearlySameName(page.title, name)) ?? null
}

/** The page of somebody who writes it alone: its kind by their words, which stand in it already. `number`: another one of a name that is there. */
export function ownPage(words: string, { untitled, number, folderId, repositoryId }: { untitled: string; number?: number | undefined; folderId?: string | null; repositoryId?: string | null }): CreateSpecRequest {
  const text = words.trim()
  const { type, flow } = typeOfKind(changeKindOf(text))
  // a text of signs alone gives no name
  const name = /[\p{L}\p{N}]/u.test(text) ? specNameOf(text, number) : number ? `${untitled} (${number})` : untitled
  return {
    name,
    type,
    ...(flow ? { flow, designLevel: 'high-level' as const } : {}),
    ...(text ? { description: text } : {}),
    ...(folderId ? { folderId } : {}),
    ...(repositoryId ? { repositoryId } : {}),
  }
}

/** The same words in the form with all choices: what it is called and what it is about stand there already. */
export function startOfForm(words: string): Pick<NewSpecValues, 'name' | 'type' | 'description'> & Partial<Pick<NewSpecValues, 'flow'>> {
  const { name, type, flow, description = '' } = ownPage(words, { untitled: '' })
  return { name, type, description, ...(flow && flow !== 'bugfix' ? { flow } : {}) }
}

// ── the words of the last visit ─────────────────────────────────────────────

const KEPT_DAYS = 60

/** A file of the project's Knowledge that goes with the words. */
export interface KeptFile {
  id: string
  name: string
}
export interface ChangeWords {
  text: string
  files: readonly KeptFile[]
}
export interface KeptWords extends ChangeWords {
  /** The chat in which the agent was asked, with its proposal, as long as nothing was made of it. */
  chatId: string | null
}

const NONE: KeptWords = { text: '', files: [], chatId: null }
const CHAT_ID = /^[0-9a-f-]{36}$/i
const keyOf = (userId: string, projectId: string): string => `${NEW_CHANGE_PREFIX}${userId}.${projectId}`
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function readKept(userId: string, projectId: string, storage: Store | null = steadyStorage('local'), now = Date.now()): KeptWords {
  try {
    const value = JSON.parse(storage?.getItem(keyOf(userId, projectId)) ?? 'null') as { text?: unknown; files?: unknown; chatId?: unknown; at?: unknown } | null
    if (!value || typeof value.text !== 'string' || typeof value.at !== 'number' || now - value.at > KEPT_DAYS * 86_400_000) return NONE
    const files = Array.isArray(value.files) ? value.files.filter((one): one is KeptFile => typeof one?.id === 'string' && typeof one?.name === 'string') : []
    return { text: value.text.slice(0, CHANGE_TEXT_MAX), files: files.map(({ id, name }) => ({ id, name })), chatId: typeof value.chatId === 'string' && CHAT_ID.test(value.chatId) ? value.chatId : null }
  } catch {
    return NONE
  }
}

/** Kept, or forgotten when there is nothing. `orgId`: with it the words go when the person leaves the organisation (`security/left-organisation.ts`). */
export function keepWords(userId: string, projectId: string, { text, files, chatId, orgId }: KeptWords & { orgId?: string }, storage: Store | null = steadyStorage('local'), now = Date.now()): void {
  try {
    if (!text.trim() && files.length === 0 && !chatId) storage?.removeItem(keyOf(userId, projectId))
    else storage?.setItem(keyOf(userId, projectId), JSON.stringify({ text, files, chatId, at: now, ...(orgId && { orgId }) }))
  } catch {
    // no room, or not allowed
  }
}

const BEGUN_CHARS = 100

/** A change that this person began in this browser and nothing was made of (QAL-1); `words`: how it begins, null for files alone. */
export function begunChange(userId: string, projectId: string, storage?: Store | null, now?: number): { words: string | null } | null {
  const { text, files, chatId } = readKept(userId, projectId, storage, now)
  if (!text.trim() && files.length === 0 && !chatId) return null
  return { words: cutAt(text, BEGUN_CHARS) || null }
}
