/**
 * Emoji reactions on chat messages, as a messaging app has them.
 *
 * - The person reacts to any message with any emoji (the picker under a message): a click on an
 *   emoji they already gave takes it back.
 * - The agent reacts to the person's message with one emoji its utility model picks from the
 *   message and the reply before it (`buildAgentReactionPrompt`), or none. As in Claude's chats,
 *   most messages get none: only a go-ahead, thanks, good news, something light or a greeting
 *   gets one, never a task, a question or bad news. The model judges which, in any language:
 *   nothing here lists emoji or keywords.
 * - The person's reactions to the agent's messages reach the agent with their next message, as
 *   turn context (`reactionsTurnNote`), never as a turn of their own.
 * - Where several people share a workspace each one has their own (`MessageReaction.person`): nobody
 *   takes back another's, and each sees who gave which.
 *
 * Chats keep them on the message (`Message.reactions`); a Workstream chat keeps them as `reaction`
 * lines of its log (`threads/types.ts`). Pure and browser-safe.
 */

import type { MessageAuthor, MessageReaction } from '@nexgile/core/types'

/** Most different emoji one message carries. */
export const MAX_REACTIONS_PER_MESSAGE = 20

/** Longest emoji string accepted (a family or a flag with modifiers stays well under). */
const MAX_EMOJI_LENGTH = 32

/** One RGI emoji (Unicode's list of recommended emoji, sequences and skin tones included). */
const RGI_EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v')

/** A part that only builds other emoji (a skin tone, a hair style): never a reaction on its own. */
const EMOJI_COMPONENT = /^\p{Emoji_Component}$/u

/** Variation selector 16: asks for the emoji (colour) form of a character. */
const VS16 = '️'

/**
 * The emoji to store for `raw`, or null when it is not exactly one emoji. A character the model
 * writes without its variation selector ("❤" for "❤️") gets it.
 */
export function normalizeReactionEmoji(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > MAX_EMOJI_LENGTH) return null
  if (EMOJI_COMPONENT.test(text)) return null
  if (RGI_EMOJI.test(text)) return text
  if (!text.includes(VS16) && RGI_EMOJI.test(text + VS16)) return text + VS16
  return null
}

/** The result of a toggle: the new list, and whether the emoji was added or taken back. */
export interface ReactionToggle {
  reactions: MessageReaction[]
  added: boolean
}

/**
 * Whether the person with `memberId` gave this reaction. One without a name on it (the desktop, or
 * from before the name was kept) is anybody's own, as a message without an author is.
 */
function gaveIt(reaction: MessageReaction, memberId: string | undefined): boolean {
  return reaction.by === 'person' && (!reaction.person || reaction.person.id === memberId)
}

/** Whether this person already gave `emoji`. `memberId` is undefined on the desktop. */
export function personGave(reactions: readonly MessageReaction[] | undefined, emoji: string, memberId: string | undefined): boolean {
  return !!reactions?.some(r => r.emoji === emoji && gaveIt(r, memberId))
}

/**
 * Add a person's `emoji`, or take it back when that person already gave it. Null when it would be
 * one different emoji too many, or `emoji` is not one emoji.
 *
 * @param person - Who it is, where several people share the workspace; undefined on the desktop
 */
export function togglePersonReaction(
  reactions: readonly MessageReaction[] | undefined,
  rawEmoji: string,
  person: MessageAuthor | undefined,
  now: number,
): ReactionToggle | null {
  const emoji = normalizeReactionEmoji(rawEmoji)
  if (!emoji) return null
  const list = reactions ?? []
  if (personGave(list, emoji, person?.id)) {
    return { reactions: list.filter(r => !(r.emoji === emoji && gaveIt(r, person?.id))), added: false }
  }
  const distinct = new Set(list.map(r => r.emoji))
  if (!distinct.has(emoji) && distinct.size >= MAX_REACTIONS_PER_MESSAGE) return null
  return { reactions: [...list, { emoji, by: 'person', ...(person ? { person } : {}), at: now }], added: true }
}

/** Why `togglePersonReaction` refused a person's emoji: not one emoji, or one different emoji too many. */
export function reactionRefusalText(reactions: readonly MessageReaction[] | undefined, rawEmoji: string): string {
  return normalizeReactionEmoji(rawEmoji)
    ? `A message takes at most ${MAX_REACTIONS_PER_MESSAGE} different emoji.`
    : 'A reaction must be exactly one emoji.'
}

/**
 * The agent's reaction set to `emoji` (it has at most one per message), or taken off with null.
 * Returns the list unchanged when `emoji` is not one emoji or the message is full.
 */
export function setAgentReaction(
  reactions: readonly MessageReaction[] | undefined,
  rawEmoji: string | null,
  now: number,
): MessageReaction[] {
  const others = (reactions ?? []).filter(r => r.by !== 'agent')
  if (rawEmoji === null) return others
  const emoji = normalizeReactionEmoji(rawEmoji)
  if (!emoji) return [...(reactions ?? [])]
  const distinct = new Set(others.map(r => r.emoji))
  if (!distinct.has(emoji) && distinct.size >= MAX_REACTIONS_PER_MESSAGE) return [...(reactions ?? [])]
  return [...others, { emoji, by: 'agent', at: now }]
}

/** One emoji under a message: how many gave it, and who. */
export interface ReactionSummary {
  emoji: string
  count: number
  /** The person who looks gave it. */
  byPerson: boolean
  byAgent: boolean
  /** The names of the other people who gave it, in the order they did. */
  others: string[]
}

/** The reactions as `memberId` sees them (undefined on the desktop), grouped by emoji, in the order each emoji was first given. */
export function summarizeReactions(reactions: readonly MessageReaction[] | undefined, memberId?: string): ReactionSummary[] {
  const byEmoji = new Map<string, ReactionSummary & { first: number }>()
  for (const r of reactions ?? []) {
    const entry = byEmoji.get(r.emoji) ?? { emoji: r.emoji, count: 0, byPerson: false, byAgent: false, others: [], first: r.at }
    entry.count++
    if (r.by === 'agent') entry.byAgent = true
    else if (gaveIt(r, memberId)) entry.byPerson = true
    else entry.others.push(r.person!.name)
    entry.first = Math.min(entry.first, r.at)
    byEmoji.set(r.emoji, entry)
  }
  return [...byEmoji.values()]
    .sort((a, b) => a.first - b.first)
    .map(({ first: _first, ...summary }) => summary)
}

/** Keep only well-formed reactions (a list read from disk or sent by a page). */
export function sanitizeReactions(raw: unknown): MessageReaction[] {
  if (!Array.isArray(raw)) return []
  const out: MessageReaction[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { emoji, by, person, at } = item as Record<string, unknown>
    const clean = normalizeReactionEmoji(emoji)
    if (!clean || (by !== 'person' && by !== 'agent') || typeof at !== 'number' || !Number.isFinite(at)) continue
    const { id, name } = (by === 'person' && person && typeof person === 'object' ? person : {}) as Record<string, unknown>
    const author = typeof id === 'string' && id && typeof name === 'string' ? { id, name } : undefined
    const key = `${by}\u0000${author?.id ?? ''}\u0000${clean}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ emoji: clean, by, ...(author ? { person: author } : {}), at })
  }
  return out
}

// ─── The agent's reaction to the person's message ──────────────────────────

/** How much of the person's message and of the reply before it the prompt carries. */
const PERSON_MESSAGE_CHARS = 800
const PREVIOUS_REPLY_CHARS = 600

function clip(text: string, max: number, fromEnd = false): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (clean.length <= max) return clean
  return fromEnd ? `…${clean.slice(-max)}` : `${clean.slice(0, max)}…`
}

/**
 * The prompt that asks the utility model for the agent's reaction to the person's message: one
 * emoji that fits what they wrote and the situation, or NONE.
 *
 * @param personMessage - What the person just sent
 * @param previousReply - The agent's reply before it, if any (the situation the message answers)
 */
export function buildAgentReactionPrompt(personMessage: string, previousReply?: string): string {
  const lines = [
    'You are an AI agent in a chat app. Before you answer, you may react to the user\'s new message with one emoji, the way a colleague reacts in a team chat.',
    'Most messages get no reaction: your reply is the answer, and a reaction on every message is noise.',
    'React only when the message is mainly one of these, in any language:',
    '- a go-ahead or approval of what you proposed or are doing (continue, yes, do it, looks good)',
    '- thanks or praise for your work',
    '- good news or a win they share',
    '- a joke or something light said for fun',
    '- a greeting',
    'Reply NONE for everything else: a new task or request, a question, a bug report, code or logs, a correction or change of plan, and anything frustrated, sensitive or sad.',
    'When you react, pick the emoji that fits what they said and how it feels.',
    'Reply with ONLY the single emoji, or NONE. No words, no punctuation.',
    '',
  ]
  if (previousReply?.trim()) {
    lines.push('Your previous reply (its end):', clip(previousReply, PREVIOUS_REPLY_CHARS, true), '')
  }
  lines.push('The user\'s new message:', clip(personMessage, PERSON_MESSAGE_CHARS), '', 'Your reaction:')
  return lines.join('\n')
}

/** The emoji in the utility model's answer, or null for NONE, nothing or anything but one emoji. */
export function parseAgentReaction(raw: string | null | undefined): string | null {
  if (!raw) return null
  const text = raw.trim().replace(/^["'`]+|["'`.!]+$/g, '').trim()
  if (!text || /^none\b/i.test(text)) return null
  return normalizeReactionEmoji(text)
}

/** Whether a message the person sent is worth an agent reaction at all (not a command, not empty). */
export function wantsAgentReaction(personMessage: string): boolean {
  const text = personMessage.trim()
  return text.length > 0 && !text.startsWith('/')
}

// ─── The person's reactions, told to the agent ─────────────────────────────

/** A message the person reacted to, as the turn note quotes it. */
export interface ReactedMessage {
  /** The message's words (only its start is quoted). */
  content: string
  /** Whose message it was. */
  author: 'agent' | 'person'
  reactions: readonly MessageReaction[] | undefined
}

/** How many reacted messages and how much of each the note names. */
const NOTE_MAX_MESSAGES = 5
const NOTE_QUOTE_CHARS = 80

/**
 * Turn context for the agent's next turn: the reactions the person gave since `since` (ms), on
 * whose message, quoting its start. Null when there are none. The agent reads them as feedback
 * and need not answer them.
 */
export function reactionsTurnNote(messages: readonly ReactedMessage[], since: number): string | null {
  const lines: string[] = []
  for (const message of messages) {
    const fresh = (message.reactions ?? []).filter(r => r.by === 'person' && r.at > since)
    if (fresh.length === 0) continue
    const quote = clip(message.content, NOTE_QUOTE_CHARS)
    const emoji = [...new Set(fresh.map(r => r.emoji))].join(' ')
    lines.push(`- ${emoji} on ${message.author === 'agent' ? 'your message' : 'their own message'}${quote ? ` "${quote}"` : ''}`)
  }
  if (lines.length === 0) return null
  const shown = lines.slice(-NOTE_MAX_MESSAGES)
  return [
    '<system-reminder>Since your last turn the user reacted with emoji in the chat. Take them as feedback; they need no reply of their own.',
    ...shown,
    '</system-reminder>',
  ].join('\n')
}
