/**
 * CTL-13: the organisation's rules for what goes to a model, for the messages of a chat (`@nexgile/shared/message-rules`, docs/cloud/message-rules.md).
 *
 * - A message is looked at before anything keeps it: what the chat, its title, a notification and the model get has signs in the place of what a rule hides.
 * - Where a rule refuses, no model gets the message, and the chat says which rule and whom to ask.
 * - Where a rule asks, the message waits with signs until its turn begins. Then somebody is asked, on a card like that of a permission. What was typed is held in
 *   memory only: after a restart it stays hidden.
 */
import { closeSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { ContentBadge, Message, MessageUnderRules, StoredAttachment } from '@nexgile/core/types'
import { getThreadApprovals, isThreadSession, threadAutoModeRefusal } from '@nexgile/shared/agent'
import { isClosedInCloud } from '@nexgile/shared/agent/cloud-path-guard'
import { type AskAboutText, ASKED_FOR_MS, type LookedAt, type MessageRulesInForce, messageRulesOf, type RuleThatHolds, sayRules, whomToAsk } from '@nexgile/shared/message-rules'
import { generateMessageId, type SendMessageOptions } from '@nexgile/shared/protocol'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import type { FileAttachment } from '@nexgile/shared/utils/files'
import { readTextBytes } from '@nexgile/shared/utils/text-file'
import { isRefused, namesOf, refusalOf, underRules } from '../../message-rules/words'
import type { SessionManager } from '../SessionManager'
import { isBackgroundSubtask } from './delegation'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { readProjectText, writeProjectFile } from '@nexgile/shared/agent/project-files'

// ── somebody is asked ───────────────────────────────────────────────────────

const ID_PREFIX = 'message-rule-'
export const MESSAGE_RULE_PERMISSION_TYPE = 'message_rule'

/** False: they said no, nobody is there to say, or nobody said anything for ten minutes. */
export function askAboutText(this: SessionManager, sessionId: string, ask: AskAboutText, signal?: AbortSignal): Promise<boolean> {
  const managed = this.sessions.get(sessionId)
  if (!managed || signal?.aborted || isBackgroundSubtask(sessionId)) return Promise.resolve(false)
  const isThread = isThreadSession(sessionId)
  if (!isThread && !isAttendedSession(managed)) return Promise.resolve(false)
  if (threadAutoModeRefusal(getThreadApprovals(sessionId), managed.permissionMode ?? 'ask', 'a rule asks')) return Promise.resolve(false)

  const requestId = `${ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const description = `The rule${ask.rules.length > 1 ? 's' : ''} ${ask.rules.map((name) => `“${name}”`).join(', ')} of this organisation ask${ask.rules.length > 1 ? '' : 's'} before this goes to a model${ask.about ? `: ${ask.about}` : ''}`
  const request = {
    requestId, sessionId, toolName: MESSAGE_RULE_PERMISSION_TYPE, type: MESSAGE_RULE_PERMISSION_TYPE, description, canRemember: false,
    messageRules: { names: ask.rules, place: ask.place, ...(ask.about && { about: ask.about }) },
  } as const
  return new Promise<boolean>((resolve) => {
    const close = (isYes: boolean): void => {
      if (!this.textAsks.delete(requestId)) return
      clearTimeout(timer)
      signal?.removeEventListener('abort', aborted)
      this.pendingPermissionRequests.delete(requestId)
      this.sendEvent({ type: 'permission_answered', sessionId, requestId }, managed.workspace.id)
      this.notifySessionActivity(sessionId)
      sessionLog.info(`[message-rules] ${requestId}: ${isYes ? 'goes on' : 'stays hidden'}`)
      resolve(isYes)
    }
    const aborted = () => close(false)
    const timer = setTimeout(aborted, ASKED_FOR_MS)
    timer.unref?.()
    signal?.addEventListener('abort', aborted, { once: true })
    this.textAsks.set(requestId, { sessionId, close })
    this.pendingPermissionRequests.set(requestId, { sessionId, type: request.type, toolName: request.toolName, description, at: new Date().toISOString(), request })
    this.sendEvent({ type: 'permission_request', sessionId, request }, managed.workspace.id)
    this.notifySessionActivity(sessionId)
  })
}

/** False: this is another kind of card. */
export function answerTextAsk(this: SessionManager, requestId: string, isAllowed: boolean): boolean {
  if (!requestId.startsWith(ID_PREFIX)) return false
  this.textAsks.get(requestId)?.close(isAllowed)
  return true
}

/** The chat was stopped, or it goes away. */
export function closeTextAsks(this: SessionManager, sessionId: string): void {
  for (const ask of [...this.textAsks.values()]) if (ask.sessionId === sessionId) ask.close(false)
}

// ── a message ───────────────────────────────────────────────────────────────

/** Everything of a message that holds words. */
export interface MessageWords {
  message: string
  attachments?: FileAttachment[]
  storedAttachments?: StoredAttachment[]
  options?: SendMessageOptions
}
/** A message that waits for an answer: as it was given. In memory only. */
export interface HeldMessage {
  given: MessageWords
  /** As the chat has it until then. */
  shown: string
  asked: string[]
  rules: string[]
  isGiven: boolean
}
export interface LookedAtMessage extends MessageWords {
  /** What its bubble says of the rules; null: they had nothing to say. */
  underRules: MessageUnderRules | null
  /** Why no model gets it, as a sentence. */
  refusal: string | null
  held: HeldMessage | null
}

const NOT_KEPT = '[left out: this message was not looked at, so it was not kept.]'
/** Of a longer file only the beginning is looked at here. What an agent reads of it later is looked at then, all of it. */
const MOST_OF_A_FILE = 2 * 1024 * 1024
/** A text up to this size is looked at whole. */
const MOST_OF_A_TEXT = 32 * 1024 * 1024

/**
 * The message as the chat may keep it; null: there are no rules for it. `id`: the one that it gets. `isGiven`: a person or something outside of the workspace wrote
 * it, not an agent or the app, so every kind of rule counts.
 */
export async function lookAtMessage(this: SessionManager, managed: ManagedSession, id: string, given: MessageWords, isGiven: boolean): Promise<LookedAtMessage | null> {
  const rules = messageRulesOf(managed.id)
  if (!rules) return null
  const { message, options } = given
  // what the model reads beside it, and what the chat shows in its place, are the same words
  const texts = [message, options?.turnNote ?? '', options?.shownAs ?? '', options?.replyTo?.text ?? '']
  const looked = await rules.look(managed.id, texts, { place: 'message', of: id, isGiven })
  const files = await lookAtFiles(rules, managed, id, given, isGiven)
  const all = [...looked, ...files.looked]

  const refusing = all.filter(isRefused)
  const problem = refusing.find((one) => one.problem !== undefined)?.problem
  const [text, turnNote, shownAs, quote] = looked.map((one) => (one.problem === undefined ? one.text : NOT_KEPT)) as [string, string, string, string]
  const badges = options?.badges && badgesIn(options.badges, message, text)
  const asked = refusing.length > 0 ? [] : [...all.flatMap((one) => one.asked), ...files.asked]
  const askedBy = namesOf([...all, { rules: files.rules }].flatMap((one) => one.rules.filter(({ then }) => then === 'ask')))
  return {
    message: text,
    ...(files.attachments && { attachments: files.attachments }),
    ...(files.storedAttachments && { storedAttachments: files.storedAttachments }),
    options: options && { ...options, ...(badges && { badges }), ...(options.turnNote !== undefined && { turnNote }), ...(options.shownAs !== undefined && { shownAs }), ...(options.replyTo && { replyTo: { ...options.replyTo, text: quote } }) },
    refusal: refusing.length === 0 ? null : problem ?? refusalOf(refusing.flatMap((one) => one.rules).filter(({ then }) => then === 'refuse'), rules.contact(managed.id)),
    held: asked.length === 0 ? null : { given, shown: text, asked, rules: askedBy, isGiven },
    underRules: underRules(refusing.length > 0 ? 'refused' : asked.length > 0 ? 'asks' : 'hid', [...all, { rules: files.rules }].flatMap((one) => one.rules), rules.contact(managed.id)),
  }
}

/** The badges of a text at their places in the same text with signs; those whose words are hidden go. */
export function badgesIn(badges: readonly ContentBadge[], given: string, text: string): ContentBadge[] {
  if (given === text) return [...badges]
  let from = 0
  return badges.toSorted((a, b) => a.start - b.start).flatMap((badge) => {
    const start = text.indexOf(given.slice(badge.start, badge.end), from)
    if (start < 0) return []
    from = start + badge.end - badge.start
    return [{ ...badge, start, end: from }]
  })
}

interface LookedAtFiles {
  attachments?: FileAttachment[]
  storedAttachments?: StoredAttachment[]
  looked: LookedAt[]
  asked: string[]
  /** Those for files by their names. */
  rules: RuleThatHolds[]
}

/** What a message brings along: its names, the texts in it, and the rule for a file of that name. A picture and a PDF are not looked at here. */
async function lookAtFiles(rules: MessageRulesInForce, managed: ManagedSession, id: string, { attachments, storedAttachments }: MessageWords, isGiven: boolean): Promise<LookedAtFiles> {
  const out: LookedAtFiles = { ...(attachments && { attachments }), ...(storedAttachments && { storedAttachments }), looked: [], asked: [], rules: [] }
  const files = [...new Map([...(storedAttachments ?? []), ...(attachments ?? [])].map((one) => [one.storedPath ?? one.name, one])).entries()]
  if (files.length === 0) return out
  const texts = files.map(([, one]) => textOf(one))
  const from = { place: 'attachment', of: `${id} files` } as const
  // a name is no text that a model or a service is asked about
  const names = await rules.look(managed.id, files.map(([, { name }]) => name), from)
  const looked = await rules.look(managed.id, texts, { ...from, isGiven })
  for (const [i, [key, { name }]] of files.entries()) {
    const [ofName, ofText] = [names[i]!, looked[i]!]
    const rule = await rules.file(managed.id, name, `${id} ${i}`)
    if (rule) {
      out.rules.push({ name: rule.name, then: rule.then })
      if (rule.then === 'ask') out.asked.push(rule.asked)
      if (rule.then === 'refuse') out.looked.push({ then: 'refuse', text: '', rules: [rule], asked: [] })
    }
    // what stands for the file where nobody may read it, or where a service changed it
    const instead = rule && rule.then !== 'note' ? `[left out: ${sayRules([rule]).replace(/^The/, 'the')} does not let this file go to a model.${whomToAsk(rules.contact(managed.id))}]` : ofText.isWhole ? ofText.problem ?? ofText.text : null
    const change = <T extends FileAttachment | StoredAttachment>(one: T): T => {
      if ((one.storedPath ?? one.name) !== key) return one
      const next = { ...one, name: ofName.text }
      if (instead === null) return 'text' in next && next.text ? { ...next, text: ofText.text } : next
      const { markdownPath: _, base64: __, thumbnailBase64: ___, thumbnailPath: ____, resizedBase64: _____, originalPath: ______, inside: _______, ...rest } = next as T & StoredAttachment & FileAttachment
      const storedPath = one.storedPath ? putBeside(managed, one.storedPath, instead) : undefined
      return { ...rest, type: 'text', mimeType: 'text/plain', size: Buffer.byteLength(instead), ...(storedPath && { storedPath, path: storedPath }), ...('text' in next && { text: instead }) } as unknown as T
    }
    if (out.attachments) out.attachments = out.attachments.map(change)
    if (out.storedAttachments) out.storedAttachments = out.storedAttachments.map(change)
    out.looked.push(ofName, ofText)
  }
  return out
}

function textOf({ type, text, storedPath, markdownPath }: { type: string; text?: string; storedPath?: string; markdownPath?: string }): string {
  if (text) return text
  const path = markdownPath ?? (type === 'text' || type === 'unknown' ? storedPath : undefined)
  if (!path || isClosedInCloud(path)) return ''
  try {
    // A text that somebody gave is looked at whole: what a service changes in it takes its place
    const { size } = statSync(path)
    const bytes = Buffer.alloc(type === 'text' && size <= MOST_OF_A_TEXT ? size : Math.min(size, MOST_OF_A_FILE))
    const file = openSync(path, 'r')
    try {
      readSync(file, bytes, 0, bytes.length, 0)
    } finally {
      closeSync(file)
    }
    // also one that a spreadsheet saved in UTF-16, or an older program in the letters of its country
    return readTextBytes(bytes.length < size ? wholeLines(bytes) : bytes)?.text ?? ''
  } catch {
    return ''
  }
}

/** Half a letter at the end would say that it is in another character set. */
function wholeLines(bytes: Buffer): Buffer {
  const end = bytes.lastIndexOf(0x0a)
  return end < 0 ? bytes : bytes.subarray(0, bytes.subarray(0, 8_000).includes(0) ? end - (end % 2) : end)
}

const insteadOf = (path: string): string => `${path}.looked-at.txt`
/** Only in the folder of the chat: a file that somebody has elsewhere is theirs. */
const isOfChat = (managed: ManagedSession, path: string): boolean => resolve(path).startsWith(resolve(getSessionStoragePath(managed.workspace.rootPath, managed.id)) + sep)
function putBeside(managed: ManagedSession, path: string, text: string): string {
  const next = isOfChat(managed, path) ? insteadOf(path) : join(getSessionStoragePath(managed.workspace.rootPath, managed.id), `${path.split(/[\\/]/).at(-1)}.looked-at.txt`)
  if (!statSync(next, { throwIfNoEntry: false }) || readProjectText(next) !== text) writeProjectFile(next, text)
  return next
}

/** The copy that the chat had of a file which it may not keep goes. */
export function dropGivenFiles(managed: ManagedSession, given: MessageWords, kept: MessageWords): void {
  const stay = new Set([...(kept.attachments ?? []), ...(kept.storedAttachments ?? [])].flatMap(({ storedPath, markdownPath, originalPath, inside = [] }) => [storedPath, markdownPath, originalPath, ...inside]))
  for (const { storedPath, markdownPath, originalPath, inside = [], ...one } of [...(given.attachments ?? []), ...(given.storedAttachments ?? [])]) {
    const { thumbnailPath } = one as { thumbnailPath?: string }
    for (const path of [storedPath, markdownPath, originalPath, ...inside, ...(storedPath && !stay.has(storedPath) ? [thumbnailPath] : [])]) if (path && !stay.has(path) && isOfChat(managed, path)) rmSync(path, { force: true })
  }
}

/**
 * The turn of these messages begins: whoever is there is asked about all that they hold, once. The words as they go on: as they were given after a yes, but for what
 * another rule hides. The bubbles say the same.
 */
export async function askAboutMessages(this: SessionManager, managed: ManagedSession, ids: readonly string[], words: MessageWords, isStopped: () => boolean): Promise<MessageWords> {
  const waiting = ids.flatMap((id) => { const held = managed.heldMessages?.get(id); return held ? [{ id, held }] : [] })
  if (waiting.length === 0) return words
  for (const { id } of waiting) managed.heldMessages!.delete(id)
  const isYes = !isStopped() && (await this.askAboutText(managed.id, { rules: [...new Set(waiting.flatMap(({ held }) => held.rules))], place: 'message' }))
  const rules = messageRulesOf(managed.id)
  let next = words
  for (const { id, held } of waiting) {
    const bubble = managed.messages.find((one) => one.id === id)
    if (isYes) {
      for (const of of [id, `${id} files`, ...(held.given.attachments ?? held.given.storedAttachments ?? []).map((_, i) => `${id} ${i}`)]) rules?.letThrough(managed.id, of, held.asked)
      const looked = await lookAtMessage.call(this, managed, id, held.given, held.isGiven)
      const now = looked && looked.refusal === null ? looked : held.given
      next = {
        message: next.message.includes(held.shown) ? next.message.replace(held.shown, () => now.message) : next.message,
        attachments: sameFiles(next.attachments, held.given.attachments, now.attachments),
        storedAttachments: sameFiles(next.storedAttachments, held.given.storedAttachments, now.storedAttachments),
        options: next.options && { ...next.options, ...(next.options.turnNote !== undefined && { turnNote: now.options?.turnNote }), ...(next.options.shownAs !== undefined && { shownAs: now.options?.shownAs }), ...(next.options.replyTo && now.options?.replyTo && { replyTo: now.options.replyTo }) },
      }
      if (bubble) {
        bubble.content = now.message
        if (now.options?.badges) bubble.badges = now.options.badges
        if (now.options?.shownAs) bubble.shownAs = now.options.shownAs
        if (bubble.replyTo && now.options?.replyTo) bubble.replyTo = { ...bubble.replyTo, text: now.options.replyTo.text }
        if (now.storedAttachments) bubble.attachments = now.storedAttachments
      }
      dropGivenFiles(managed, words, next)
    } else dropGivenFiles(managed, held.given, words)
    if (bubble?.underRules) {
      bubble.underRules = { ...bubble.underRules, did: isYes ? 'let_through' : 'hid' }
      this.sendEvent({ type: 'user_message', sessionId: managed.id, message: bubble, status: 'processing' }, managed.workspace.id)
    }
  }
  this.persistSession(managed)
  return next
}

/** `all` with the files of one message as they are now. */
function sameFiles<T extends { storedPath?: string; name: string }>(all: T[] | undefined, given: readonly T[] | undefined, now: readonly T[] | undefined): T[] | undefined {
  if (!all || !given || !now) return all
  const keys = given.map((one) => one.storedPath ?? one.name)
  return all.map((one) => {
    const i = keys.findIndex((key) => key === (one.storedPath ?? one.name) || insteadOf(key) === one.storedPath)
    return i < 0 ? one : now[i]!
  })
}

/** A person wrote it, or something outside of the workspace did: not an agent, and not the app. */
export const isGivenTo = (options: SendMessageOptions | undefined): boolean => options?.outside !== undefined || (!options?.sender && (!options?.hidden || options.shownAs !== undefined))

/** Never sent, while the chat works on something else: the chat says why, and its turn goes on. */
export function sayRefused(this: SessionManager, managed: ManagedSession, refusal: string): void {
  const notice: Message = { id: generateMessageId(), role: 'info', content: refusal, timestamp: this.monotonic(), infoLevel: 'warning' }
  managed.messages.push(notice)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: refusal, level: 'warning', timestamp: notice.timestamp }, managed.workspace.id)
}

/** What a bubble and a call say of the rules, for whoever reads the chat. */
export const saysUnderRules = (looked: LookedAtMessage | null): Pick<Message, 'underRules'> => (looked?.underRules ? { underRules: looked.underRules } : {})
