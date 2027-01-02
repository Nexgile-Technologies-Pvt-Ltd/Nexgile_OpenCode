/**
 * SHW-4: the copy of a chat that people outside of the workspace read (docs/cloud/share-a-chat.md), made of the chat's messages where they are.
 *
 * Everything is decided here, before anything is sent: keys, passwords and the workspace's secrets are masked; what may hold personal data is
 * left out until whoever shares the chat lets it through, and for good when a rule of the organisation holds it back; what they chose to leave out
 * is left out. In the place of each stands that something was left out, so that the copy has as many places as the chat.
 *
 * It says what is, and keeps nothing but what it has looked at already: a message that did not change is not looked at again.
 */
import { createHash } from 'node:crypto'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { type Message, senderNoticeText, type StoredAttachment } from '@nexgile/core/types'
import { noBidiControls, withoutBidiControls } from '@nexgile/platform-client/schemas/common'
import {
  SHARED_CHAT_LIMITS as L, type SharedChatAsk, SharedChatEntry, type SharedChatFile, type SharedChatFound, type SharedChatHides, type SharedChatLook, type SharedChatLookItem,
  SharedChatNow,
} from '@nexgile/platform-client/schemas/shared-chats'
import type { MessageRulesInForce } from '@nexgile/shared/message-rules'
import { type OutsideFile, outsideFilesOf } from '@nexgile/shared/threads/outside-files'
import { isFromSharedChat } from '@nexgile/shared/threads/shared-chat'
import { type FileNamed, fileIn, type FileOfChat, filesOfChat, filesShownIn, pathsToWrite, typeByBytes, writtenBy } from './files.ts'
import { type KnownSecrets, Masker, personalDataIn, textsIn } from './looks.ts'

/** A chat as it is now (`session-manager/shared-chats.ts`). */
export interface ChatToShare {
  id: string
  workspaceRoot: string
  title: string | null
  isWorking: boolean
  doing: string | null
  ask: SharedChatAsk | null
  /** The step that asks: what it asks is left out with it. */
  askedBy: string | null
  repository: string | null
  branch: string | null
  pullRequest: SharedChatNow['pullRequest']
  messages: readonly Message[]
  /** Where it works. */
  folder: string | null
  /** The chat's own folder: what was attached, and the screens and films of its steps. */
  ownFolder: string
  /** Where the files lie that came to a thread from outside. Only the ones that its messages name are its own. */
  outsideFolder?: string | null
}

/** A file of the copy where it lies now. */
export interface FileToSend {
  key: string
  path: string
  size: number
}

export interface MadeEntry {
  entry: SharedChatEntry
  digest: string
  files: readonly FileToSend[]
}

export interface MadeCopy {
  title: string
  now: SharedChatNow
  entries: MadeEntry[]
}

/** A creation drawn as one page. `coming`: it is being drawn, and somebody is told when it is there. */
export type DrawnCreation = 'coming' | 'gone' | 'held' | 'too_large' | (FileToSend & { found: string[] })

export interface CopierOptions {
  /** Masks the values of the workspace's secrets. */
  known: KnownSecrets
  /** Another number when there are more of them. */
  knownNow: () => number
  /** The rules of the organisation for what may leave, for a chat; null: there are none. */
  rules?: (chatId: string) => Pick<MessageRulesInForce, 'look' | 'stamp'> | null
  creation: (chat: Pick<ChatToShare, 'id' | 'workspaceRoot'>, id: string, version: number) => DrawnCreation
}

/** The rules of the organisation are not known yet, or nobody can look: nothing is said of the chat until then. */
export class NotLookedAt extends Error {
  override name = 'NotLookedAt'
}

/** Longer chats lose their first messages, so many at once: the copy is not made anew with each new one. */
const CUT_AT_ONCE = 1_000
/** A text file that is longer is one that nobody could look into. */
const MOST_OF_A_FILE = 2 * 1024 * 1024
/** Other work of the workspace goes on after so many milliseconds. */
const PAUSE_AFTER_MS = 15
const DIGEST = 32

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)
const oneLine = (text: string, max: number): string => cut(withoutBidiControls(text).replace(/\s+/g, ' ').trim(), max)
/** Of a file's name the end says what it is. */
const fileName = (name: string): string => {
  const clean = withoutBidiControls(name).replace(/\p{Cc}/gu, '')
  return clean.length <= L.fileName ? clean : `…${clean.slice(1 - L.fileName)}`
}
const leftOut = (id: string, why: 'author' | 'personal_data'): SharedChatEntry => ({ id, type: 'left_out', at: 0, content: '', why })
const digestOf = (entry: SharedChatEntry): string => createHash('sha256').update(JSON.stringify(entry)).digest('hex').slice(0, DIGEST)

const TYPES: Partial<Record<Message['role'], Exclude<SharedChatEntry['type'], 'left_out'>>> = { user: 'user', assistant: 'assistant', tool: 'tool', error: 'error', plan: 'plan' }
/** The end of a budget is the one notice of the app that a reader gets too: else a message of theirs would stand there without an answer and without a reason. */
const typeOf = (message: Message): Exclude<SharedChatEntry['type'], 'left_out'> | undefined => (message.role === 'info' && message.budgetEnd ? 'error' : TYPES[message.role])
const KINDS = { user: 'message', assistant: 'answer', error: 'answer', tool: 'step', plan: 'plan' } as const

/** What of a message can change while the chat goes on. */
const CHANGES = [
  'content', 'shownAs', 'hidden', 'turnId', 'isIntermediate', 'toolName', 'toolInput', 'toolResult', 'toolStatus', 'toolDuration', 'toolIntent', 'toolDisplayName', 'toolDiffStats', 'isError', 'errorTitle',
  'artifact', 'attachments', 'author',
] as const satisfies ReadonlyArray<keyof Message>

/** What a reader could see of a message, before anything is left out. */
interface Looked {
  of: unknown[]
  entry: SharedChatEntry
  digest: string
  files: FileToSend[]
  label: string
  secrets: number
  found: SharedChatFound | null
  /** It is the tool that writes files. */
  isWrite: boolean
  /** The same without what it wrote; made when somebody asks for it. */
  withoutWritten?: MadeEntry
}

const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim()
/** Whether the name of a chat is made of these words. It may have been cut. */
function holdsWords(text: string, name: string): boolean {
  const words = plain(name.replace(/(?:…|\.\.\.)\s*$/, ''))
  return words !== '' && plain(text).includes(words)
}

/** What a chat says to a reader: not what the app tells whoever works there, and not what another agent writes to this one. */
function isForReaders(message: Message): boolean {
  if (!typeOf(message) || message.id.length > 200) return false
  if (message.hidden && !message.shownAs) return false
  if (message.sender && message.sender !== 'github') return false
  return message.role === 'tool' || !!(message.shownAs ?? message.content).trim() || !!message.attachments?.length
}

export class SharedChatCopier {
  private readonly chats = new Map<string, { stamp: string; looked: Map<string, Looked>; title: { text: string; isHeld: boolean } }>()

  constructor(private readonly o: CopierOptions) {}

  forget(chatId: string): void {
    this.chats.delete(chatId)
  }

  /** The whole copy as it should be now. */
  async copy(chat: ChatToShare, hides: SharedChatHides): Promise<MadeCopy> {
    const { shown, isCutAtStart, title } = await this.look(chat, hides)
    const entries: MadeEntry[] = []
    let files = 0
    const known = new Set<string>()
    for (const { looked, why } of shown) {
      if (why) {
        const entry = leftOut(looked.entry.id, why)
        entries.push({ entry, digest: digestOf(entry), files: [] })
        continue
      }
      const made = this.asShown(looked, hides)
      const more = new Set(made.files.map(({ key }) => key).filter(key => !known.has(key)))
      if (files + more.size > L.files) entries.push(withoutFiles(made, 'too_many', key => known.has(key)))
      else {
        files += more.size
        for (const key of more) known.add(key)
        entries.push(made)
      }
    }
    const asking = chat.askedBy === null ? undefined : shown.find(({ looked }) => looked.entry.id === chat.askedBy)
    // What it does now is a step too: one that is left out is not named
    const running = shown.findLast(({ looked: { entry } }) => entry.toolStatus === 'executing' || entry.toolStatus === 'pending')
    return { title, now: this.now(running?.why ? { ...chat, doing: null } : chat, isCutAtStart, !!asking?.why), entries }
  }

  /** What would leave the workspace, for whoever shares it. */
  async preview(chat: ChatToShare, hides: SharedChatHides): Promise<SharedChatLook> {
    const { shown, title } = await this.look(chat, hides)
    const files = new Set<string>()
    const seen = { picture: new Set<string>(), film: new Set<string>(), creation: new Set<string>() }
    let secrets = 0
    const items = shown.map(({ looked, why }): SharedChatLookItem => {
      const { entry } = looked
      const isStripped = hides.files && looked.isWrite
      if (!why) {
        if (!isStripped) secrets += looked.secrets
        for (const path of entry.wrote ?? []) files.add(path)
        for (const { kind, key, why, path } of isStripped ? [] : entry.files ?? []) if (kind !== 'file' && (key || why === 'coming')) seen[kind].add(key ?? path ?? '')
      }
      const type = entry.type as keyof typeof KINDS
      return { id: entry.id, kind: KINDS[type], label: looked.label, files: entry.wrote ?? [], secrets: looked.secrets, found: isStripped ? null : looked.found, isShown: !why }
    })
    return { title, items, files: [...files].slice(0, 500), pictures: seen.picture.size, films: seen.film.size, creations: seen.creation.size, secrets }
  }

  private async look(chat: ChatToShare, hides: SharedChatHides): Promise<{ title: string; isCutAtStart: boolean; shown: Array<{ looked: Looked; why: 'author' | 'personal_data' | null }> }> {
    const known = new Set<string>()
    const all = chat.messages.filter(message => isForReaders(message) && !known.has(message.id) && known.add(message.id))
    const from = all.length <= L.entries ? 0 : Math.ceil((all.length - L.entries) / CUT_AT_ONCE) * CUT_AT_ONCE
    const until = placeOf(all, hides.until)

    const rules = this.o.rules?.(chat.id) ?? null
    const stamp = `${this.o.knownNow()}/${rules ? rules.stamp?.(chat.id) ?? 'on' : 'none'}`
    let before = this.chats.get(chat.id)
    if (before?.stamp !== stamp) before = undefined
    const now = { stamp, looked: new Map<string, Looked>(), title: await this.titleOf(chat, rules, before?.title) }

    const lastOfCreation = new Map<string, string>()
    for (const { id, artifact } of all) if (artifact && artifact.action !== 'deleted') lastOfCreation.set(artifact.id, id)
    const byReaders = turnsOfReaders(all)
    /** The files that the chat had changed until here. */
    const changed = new Set<string>()
    const [steps, shown] = [new Set(hides.steps), new Set(hides.shown)]
    /** Steps that somebody left out: what was done inside of them goes with them. */
    const without = new Set<string>()
    const found: Array<{ looked: Looked; why: 'author' | 'personal_data' | null }> = []
    let since = performance.now()

    for (const [place, message] of all.entries()) {
      for (const path of filesOfChat([message], chat.folder)) changed.add(path)
      if (place < from) continue
      const isOfReader = byReaders.has(message.id)
      const drawn = lastOfCreation.get(message.artifact?.id ?? '') === message.id ? this.o.creation(chat, message.artifact!.id, message.artifact!.version) : null
      const of = [...CHANGES.map(field => message[field]), isOfReader, typeof drawn === 'object' ? drawn?.key : drawn]
      const last = before?.looked.get(message.id)
      const looked = last && last.of.every((value, i) => value === of[i]) ? last : { of, ...(await this.lookAt(chat, message, { isOfReader, changed, drawn, rules })) }
      now.looked.set(message.id, looked)
      if (performance.now() - since > PAUSE_AFTER_MS) {
        await new Promise<void>(resolve => { setImmediate(resolve) })
        since = performance.now()
      }
      const isChosen = place <= until || steps.has(message.id) || (!!message.parentToolUseId && without.has(message.parentToolUseId))
      if (isChosen && message.toolUseId) without.add(message.toolUseId)
      const isFound = looked.found && !(hides.files && looked.isWrite) && (looked.found.isLocked || !shown.has(message.id))
      found.push({ looked, why: isChosen ? 'author' : isFound ? 'personal_data' : null })
    }
    this.chats.set(chat.id, now)
    // A chat is often called by the words of its first message: without that message it has no name
    const isNamed = !now.title.isHeld && !found.some(({ looked, why }) => why && holdsWords(looked.entry.content, now.title.text))
    return { title: isNamed ? now.title.text : '', isCutAtStart: from > 0, shown: found }
  }

  /** The name of the chat; `isHeld`: it holds personal data, or a rule of the organisation keeps it back. */
  private async titleOf(chat: ChatToShare, rules: ReturnType<NonNullable<CopierOptions['rules']>>, before: { text: string; isHeld: boolean } | undefined): Promise<{ text: string; isHeld: boolean }> {
    const text = oneLine(new Masker(this.o.known).all(chat.title ?? ''), L.title)
    if (before?.text === text) return before
    return { text, isHeld: personalDataIn([text]).length > 0 || (!!rules && await isHeldBack(rules, chat.id, { id: 'title', role: 'user' }, [text])) }
  }

  private async lookAt(chat: ChatToShare, message: Message, by: { isOfReader: boolean; changed: ReadonlySet<string>; drawn: DrawnCreation | null; rules: ReturnType<NonNullable<CopierOptions['rules']>> }): Promise<Omit<Looked, 'of'>> {
    const mask = new Masker(this.o.known)
    const short = (text: string | undefined, max: number): string | undefined => (text ? oneLine(mask.text(text, max * 2).text, max) || undefined : undefined)
    const { role, id } = message
    const type = typeOf(message)!
    const isGitHub = message.sender === 'github'
    const all = message.shownAs ?? message.content
    const { text: written, files: cameAlong } = message.outside ? outsideFilesOf(all) : { text: all, files: [] }
    const content = mask.text(isGitHub ? senderNoticeText(written) : written, L.text)
    const entry: SharedChatEntry = { id, type, at: Math.max(0, Math.round(message.timestamp) || 0), content: content.text }
    let isCut = content.isCut
    const isWrite = pathsToWrite(message).length > 0
    /** Every text as it would leave, for whoever looks for personal data in it. */
    const texts = [content.text]

    if (type === 'user') {
      const author = isGitHub ? { id: null, name: 'GitHub' } : message.author && { id: /^[0-9a-f-]{36}$/i.test(message.author.id) ? message.author.id : null, name: oneLine(message.author.name, 200) }
      if (author) entry.author = author
      if (isFromSharedChat(message) && message.outside?.id) entry.sentAs = message.outside.id
    }
    if (message.turnId && message.turnId.length <= 200) entry.turnId = message.turnId
    if (message.isIntermediate) entry.isIntermediate = true
    if (message.isError) entry.isError = true
    if (type === 'error') entry.errorTitle = short(message.errorTitle, 300)
    if (type === 'tool') isCut = this.step(chat, message, entry, mask, short, texts) || isCut
    if (isCut) entry.isCut = true

    const files = await this.filesOf(chat, message, by, mask, cameAlong)
    const found = new Set<string>([...files.found, ...personalDataIn(texts)])
    if (files.list.length > 0) entry.files = files.list
    const { artifact } = message
    if (artifact) entry.creation = { id: cut(artifact.id, 200), version: Math.max(0, Math.round(artifact.version) || 0), action: artifact.action, type: cut(artifact.type ?? '', 40), name: short(artifact.name, 300) ?? '' }

    const isLocked = by.rules ? await isHeldBack(by.rules, chat.id, message, [...texts, entry.creation?.name ?? '', ...(entry.files ?? []).map(({ name }) => name)]) : false
    const isLeftOut = isLocked || found.size > 0 || files.isUnread
    const parsed = SharedChatEntry.safeParse(entry)
    // One that no page could read keeps back none of the others
    const fit = parsed.success ? parsed.data : leftOut(id, 'author')
    return {
      entry: fit,
      digest: digestOf(fit),
      files: parsed.success ? files.send : [],
      label: this.label(chat.folder, message, entry, short),
      secrets: mask.count,
      found: isLeftOut ? { why: 'personal_data', kinds: [...found].slice(0, 30), isLocked } : null,
      isWrite,
    }
  }

  /** The fields of a step. True: something of it was too long. */
  private step(chat: ChatToShare, message: Message, entry: SharedChatEntry, mask: Masker, short: (text: string | undefined, max: number) => string | undefined, texts: string[]): boolean {
    const { toolStatus, toolDuration, toolUseId, parentToolUseId, toolDiffStats: lines } = message
    let isCut = false
    entry.toolName = cut(message.toolName ?? '', 300)
    if (toolUseId && toolUseId.length <= 200) entry.toolUseId = toolUseId
    if (parentToolUseId && parentToolUseId.length <= 200) entry.parentToolUseId = parentToolUseId
    if (toolStatus) entry.toolStatus = toolStatus
    if (toolDuration !== undefined && toolDuration >= 0) entry.toolDuration = toolDuration
    entry.toolIntent = short(message.toolIntent, 1_000)
    entry.toolDisplayName = short(message.toolDisplayName ?? message.toolDisplayMeta?.displayName, 300)
    if (message.toolInput) {
      // What a file would have become if the step had worked is in no file: only which one it was
      const isDone = message.toolStatus === 'completed' && !message.isError
      const given = isDone ? message.toolInput : onlyPaths(message, message.toolInput)
      const input = mask.input(given, L.text, L.input)
      entry.toolInput = input.input
      isCut = input.isCut
      texts.push(...textsIn(input.input))
    }
    if (message.toolResult) {
      const result = mask.text(message.toolResult, L.text)
      entry.toolResult = result.text
      isCut ||= result.isCut
      texts.push(result.text)
    }
    const wrote = writtenBy(message)
    if (wrote.length > 0) entry.wrote = wrote.slice(0, 20).map(path => cut(withoutBidiControls(inFolder(chat.folder, path)), 1_000))
    if (lines) entry.toolDiffStats = { additions: Math.max(0, Math.round(lines.additions) || 0), deletions: Math.max(0, Math.round(lines.deletions) || 0) }
    texts.push(entry.toolIntent ?? '', entry.toolDisplayName ?? '')
    return isCut
  }

  private async filesOf(chat: ChatToShare, message: Message, { isOfReader, changed, drawn }: { isOfReader: boolean; changed: ReadonlySet<string>; drawn: DrawnCreation | null }, mask: Masker, cameAlong: readonly OutsideFile[]): Promise<{ list: SharedChatFile[]; send: FileToSend[]; found: string[]; isUnread: boolean }> {
    const list: SharedChatFile[] = []
    const send: FileToSend[] = []
    const found: string[] = []
    let isUnread = false
    const add = (file: SharedChatFile, here?: FileToSend): void => {
      if (list.length >= L.filesPerEntry) return
      list.push(file)
      if (here && file.key) send.push(here)
    }

    // What somebody attached is theirs to show; of what a reader wrote nothing is a file
    const outside = cameAlong.map(({ path, name, isPicture }) => ({ name, type: isPicture ? 'image' as const : 'unknown' as const, mimeType: '', storedPath: path }))
    for (const attached of isFromSharedChat(message) ? [] : [...message.attachments ?? [], ...outside]) {
      const { file, here, kinds, isRead } = await this.attachment(chat, attached, mask)
      add(file, here)
      found.push(...kinds)
      isUnread ||= !isRead
    }
    if (message.role === 'assistant' || message.role === 'plan' || message.role === 'tool') {
      const named = new Map(filesShownIn(message.role === 'tool' ? message.toolResult ?? '' : message.content).map(one => [one.path, one]))
      for (const one of named.values()) {
        const { file, here } = await this.shown(chat, one, isOfReader ? changed : null)
        add(file, here)
      }
    }
    if (drawn) {
      const { name = '', type = 'html' } = message.artifact ?? {}
      const file = { kind: 'creation' as const, name: fileName(mask.all(name) || type), type: 'text/html', path: cut(message.artifact!.id, 1_000) }
      if (typeof drawn === 'string') add({ ...file, key: null, why: drawn, size: 0 })
      else {
        add({ ...file, key: drawn.key, size: drawn.size }, drawn)
        found.push(...drawn.found)
      }
    }
    return { list, send, found, isUnread }
  }

  /** A picture or a film that a text shows. `only`: the files that may be shown at all. */
  private async shown(chat: ChatToShare, { path, kind }: FileNamed, only: ReadonlySet<string> | null): Promise<{ file: SharedChatFile; here?: FileToSend }> {
    const file: SharedChatFile = { key: null, why: 'gone', kind, name: fileName(basename(path)), type: kind === 'film' ? 'video/webm' : 'image/png', size: 0, ...(path.length <= 1_000 ? { path } : {}) }
    const at = await fileIn(path, [chat.ownFolder, ...(kind === 'picture' && chat.folder ? [chat.folder] : [])], chat.folder)
    if (!at) return { file }
    try {
      if (only && !only.has(at.path)) return { file }
      const bytes = await at.first(16).then(typeByBytes, () => null)
      if (!bytes) return { file }
      if (at.size > L.fileBytes) return { file: { ...file, ...bytes, why: 'too_large', size: at.size } }
      const key = await at.sha256().catch(() => null)
      if (!key) return { file }
      const { why: _, ...there } = file
      return { file: { ...there, ...bytes, key, size: at.size }, here: { key, path: at.path, size: at.size } }
    } finally {
      await at.close()
    }
  }

  /** What somebody attached. One with a key in it stays here; one that nobody can look into goes only when whoever shares the chat lets it through. */
  private async attachment(chat: ChatToShare, { name, type, mimeType, storedPath, markdownPath }: Pick<StoredAttachment, 'name' | 'type' | 'mimeType' | 'storedPath' | 'markdownPath'>, mask: Masker): Promise<{ file: SharedChatFile; here?: FileToSend; kinds: string[]; isRead: boolean }> {
    const file: SharedChatFile = { key: null, why: 'gone', kind: type === 'image' ? 'picture' : 'file', name: fileName(mask.all(name)), type: cut(mimeType || 'application/octet-stream', 100), size: 0 }
    const at = storedPath ? await fileIn(storedPath, [chat.ownFolder, ...(chat.outsideFolder ? [chat.outsideFolder] : [])]) : null
    if (!at) return { file, kinds: [], isRead: true }
    const markdown = markdownPath ? await fileIn(markdownPath, [chat.ownFolder]) : null
    try {
      return await this.attached(file, at, markdown ?? at, { name, isMarkdown: Boolean(markdownPath) })
    } finally {
      await Promise.all([at.close(), markdown?.close()])
    }
  }

  private async attached(file: SharedChatFile, at: FileOfChat, text: FileOfChat, { name, isMarkdown }: { name: string; isMarkdown: boolean }): Promise<{ file: SharedChatFile; here?: FileToSend; kinds: string[]; isRead: boolean }> {
    const picture = await at.first(16).then(typeByBytes, () => null)
    const isPicture = picture?.kind === 'picture'
    const words = isPicture ? '' : await textOf(text)
    const kinds = words ? personalDataIn([words], !isMarkdown && /\.[ct]sv$/i.test(name)) : []
    const known = { kinds, isRead: words !== null }
    if (at.size > L.fileBytes) return { file: { ...file, why: 'too_large', size: at.size }, ...known }
    if (words && new Masker(this.o.known).all(words) !== words) return { file: { ...file, why: 'held', size: at.size }, ...known }
    const key = await at.sha256().catch(() => null)
    if (!key) return { file, ...known }
    const { why: _, ...there } = file
    return { file: { ...there, ...(isPicture ? { kind: 'picture', type: picture.type } : { kind: 'file' }), key, size: at.size }, here: { key, path: at.path, size: at.size }, ...known }
  }

  private label(folder: string | null, { role, toolInput, toolIntent }: Message, entry: SharedChatEntry, short: (text: string | undefined, max: number) => string | undefined): string {
    if (role !== 'tool') return short(entry.content, 300) ?? entry.files?.[0]?.name ?? ''
    const command = typeof toolInput?.command === 'string' ? toolInput.command.trim().split('\n', 1)[0] : undefined
    const known = short(command, 300) ?? entry.wrote?.[0] ?? short(toolIntent, 300)
    if (known) return known
    // "Read File customers.csv": which one it was says more than what was done
    const about = ['file_path', 'path', 'url', 'query', 'pattern'].map(key => toolInput?.[key]).find((value): value is string => typeof value === 'string' && value.trim() !== '')
    return short([entry.toolDisplayName ?? entry.toolName, about && inFolder(folder, about)].filter(Boolean).join(' '), 300) ?? ''
  }

  private asShown(looked: Looked, hides: SharedChatHides): MadeEntry {
    if (!hides.files || !looked.isWrite) return { entry: looked.entry, digest: looked.digest, files: looked.files }
    if (!looked.withoutWritten) {
      const { toolResult: _, files: __, isCut: ___, ...entry } = looked.entry
      const stripped: SharedChatEntry = { ...entry, content: '', isWroteHidden: true, ...(entry.toolInput ? { toolInput: onlyPaths({ role: 'tool', toolName: entry.toolName, toolInput: entry.toolInput }, entry.toolInput) } : {}) }
      looked.withoutWritten = { entry: stripped, digest: digestOf(stripped), files: [] }
    }
    return looked.withoutWritten
  }

  private now(chat: ChatToShare, isCutAtStart: boolean, isAskHidden: boolean): SharedChatNow {
    const mask = new Masker(this.o.known)
    const name = (text: string | null): string | null => (text ? oneLine(mask.all(text), 300) || null : null)
    const doing = name(chat.doing)
    const now: SharedChatNow = {
      isWorking: chat.isWorking,
      doing: doing && personalDataIn([doing]).length === 0 ? doing : null,
      ask: chat.ask && (isAskHidden ? { kind: 'member' } : askForReaders(chat.ask, mask)),
      repository: name(chat.repository),
      branch: name(chat.branch),
      pullRequest: chat.pullRequest,
      isCutAtStart,
    }
    const fit = SharedChatNow.safeParse(now)
    return fit.success ? fit.data : { ...now, ask: chat.ask && { kind: 'member' }, pullRequest: null }
  }
}

/** A question that a reader sees whole; else one for whoever works in the workspace. */
function askForReaders(ask: SharedChatAsk, mask: Masker): SharedChatAsk {
  if (ask.kind === 'member') return ask
  const isAsItIs = (text: string): boolean => noBidiControls(text) && mask.all(text) === text
  const questions = ask.questions.map(({ header, text, ...rest }) => ({ ...rest, header: oneLine(mask.all(header), 200), text: mask.all(text) }))
  const answers = ask.questions.flatMap(({ choices }) => choices.flatMap(({ label, description }) => [label, description]))
  const isFit = questions.every(({ text, choices }) => text.length <= L.question && choices.length <= L.choices && choices.every(({ label, description }) => label.length <= L.choice && description.length <= L.choice))
  if (!isFit || questions.length > L.questions || !answers.every(isAsItIs) || personalDataIn([...questions.map(({ text }) => text), ...answers]).length > 0) return { kind: 'member' }
  return { ...ask, questions }
}

/** Where the chat begins for its readers: -1 for its beginning. A message that is not there any more (the chat was rewound) says when. */
function placeOf(all: readonly Message[], until: string | null): number {
  if (until === null) return -1
  const place = all.findIndex(({ id }) => id === until)
  if (place >= 0) return place
  const at = Number(/^msg-(\d{13})-/.exec(until)?.[1] ?? Infinity)
  return all.findLastIndex(({ timestamp }) => timestamp <= at)
}

/** What was written while the agent answered a reader: a file is shown there only when the chat changed it. */
function turnsOfReaders(all: readonly Message[]): Set<string> {
  const found = new Set<string>()
  let [isReader, isAsked] = [false, false]
  for (const message of all) {
    // Several messages that waited are one turn, and it may do what the least of them may
    if (message.role === 'user') isReader = isFromSharedChat(message) || (isAsked && isReader)
    isAsked = message.role === 'user'
    if (isReader) found.add(message.id)
  }
  return found
}

const PATH_FIELDS = ['file_path', 'notebook_path', 'path']
function onlyPaths(step: Pick<Message, 'role' | 'toolName' | 'toolInput'>, input: Record<string, unknown>): Record<string, unknown> {
  if (pathsToWrite(step).length === 0) return input
  return Object.fromEntries(Object.entries(input).filter(([key]) => PATH_FIELDS.includes(key)))
}

/** A path as somebody reads it who knows the folder of the chat, in the same form from every system. */
const inFolder = (folder: string | null, path: string): string => (isAbsolute(path) && folder && !relative(folder, path).startsWith('..') ? relative(folder, path).split(sep).join('/') || path : path)

function withoutFiles({ entry, files }: MadeEntry, why: NonNullable<SharedChatFile['why']>, isKept: (key: string) => boolean): MadeEntry {
  const next = { ...entry, files: entry.files?.map(file => (file.key && !isKept(file.key) ? { ...file, key: null, why } : file)) }
  return { entry: next, digest: digestOf(next), files: files.filter(({ key }) => isKept(key)) }
}

/** Null: it is no text, or too long to be looked at. */
async function textOf(file: FileOfChat): Promise<string | null> {
  try {
    const bytes = await file.first(MOST_OF_A_FILE + 1)
    return bytes.length > MOST_OF_A_FILE || bytes.subarray(0, 8_000).includes(0) ? null : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

const PLACES = { user: 'message', assistant: 'other', plan: 'other', error: 'other' } as const
/** A rule of the organisation for what goes to a model holds as well for what goes to a person: what it would hide, ask about or refuse stays here. */
async function isHeldBack(rules: Pick<MessageRulesInForce, 'look'>, chatId: string, { id, role, toolName }: Pick<Message, 'id' | 'role' | 'toolName'>, texts: readonly string[]): Promise<boolean> {
  const all = texts.filter(Boolean).join('\n')
  if (!all) return false
  const place = role === 'tool' ? (toolName === 'Bash' ? 'command' : toolName?.startsWith('mcp__') ? 'source' : 'file') : PLACES[role as keyof typeof PLACES] ?? 'other'
  const [looked] = await rules.look(chatId, [all], { place, of: `shared:${id}`, isGiven: true, isNoted: false })
  if (!looked || looked.problem) throw new NotLookedAt('Nobody could look at the chat by the rules of the organisation.')
  return looked.then !== 'pass'
}

