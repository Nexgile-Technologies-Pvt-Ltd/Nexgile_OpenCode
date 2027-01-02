/**
 * The chat itself on its way (CLI-5): its messages, its files and what the agent's engine wrote down. Keys are left out here,
 * where the chat comes from; paths are turned where it arrives, since only that side knows its folders.
 */
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ChatMoveMark, StoredMessage } from '@nexgile/core/types'
import { isKeyFileName, keyLines, looksLikeText } from '@nexgile/shared/chat-moves/keys'
import { engineRecordOf, turnEngineRecord, turnMessages, withoutKeys } from '@nexgile/shared/chat-moves/record'
import type { KeyDecision, MoveKeyFinding, PackedChat } from '@nexgile/shared/chat-moves/types'
import { assertSafePath } from './git-apply'
import { inFolder } from './git-look'
import type { PackReader, PackWriter } from './pack-file'
import { isCardOnItsWay, takenOver, vouchedFor } from '../sessions/own-answers'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** What a chat's folder holds that belongs to the chat. Restore points, caches and logs are of this computer and stay. */
const FOLDERS = ['attachments', 'plans', 'data', 'downloads', 'long_responses', 'shots'] as const
/** In these the person put something, or a program answered: a file is a file, and a key in it is the person's to decide. */
const OF_THE_PERSON = new Set<string>(['attachments', 'downloads'])
const ANCHORS = 'pi-turn-anchors.json'
/** The other files are written by the agent: keys go out of them like out of the messages, up to this size. */
const TEXT_BYTES = 8 * 1024 * 1024
const ENGINE_FOLDER = '.pi-sessions'
/** The other side knows the last one; older ones are for a chat that was brought back from another place. */
const MOVES_NAMED = 1_000

export interface ChatSource {
  id: string
  name: string
  /** Its folder on this side. */
  folder: string
  messages: readonly StoredMessage[]
  /** When it began. */
  createdAt?: number
  /** What the other side takes over of its settings. */
  settings: PackedChat['settings']
  /** Its moves before this one. */
  moves?: readonly ChatMoveMark[]
}

interface ChatFile { path: string; bytes: number; ofPerson: boolean }

export async function filesOfChat(folder: string): Promise<ChatFile[]> {
  const files: ChatFile[] = []
  const walk = async (at: string, ofPerson: boolean): Promise<void> => {
    for (const entry of await readdir(inFolder(folder, at), { withFileTypes: true }).catch(() => [])) {
      const path = `${at}/${entry.name}`
      // Links are left out: they lead to a file of this computer
      if (entry.isDirectory()) await walk(path, ofPerson)
      else if (entry.isFile()) files.push({ path, bytes: (await lstat(inFolder(folder, path))).size, ofPerson })
    }
  }
  for (const name of FOLDERS) await walk(name, OF_THE_PERSON.has(name))
  const anchors = await lstat(join(folder, ANCHORS)).catch(() => null)
  if (anchors?.isFile()) files.push({ path: ANCHORS, bytes: anchors.size, ofPerson: false })
  return files.sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** The engine reads the file that was written last. */
async function engineFile(folder: string): Promise<string | null> {
  let newest: { path: string; at: number } | null = null
  for (const name of await readdir(join(folder, ENGINE_FOLDER)).catch(() => [])) {
    if (!name.endsWith('.jsonl')) continue
    const path = join(folder, ENGINE_FOLDER, name)
    const stat = await lstat(path)
    if (stat.isFile() && (!newest || stat.mtimeMs > newest.at)) newest = { path, at: stat.mtimeMs }
  }
  return newest?.path ?? null
}

export interface ChatLook {
  steps: number
  pictures: number
  files: number
  bytes: number
  keys: MoveKeyFinding[]
  hidden: number
}

/** `chat:<name>`: an attachment is named by its name, not by the number in front of it. */
const chatKeyId = (path: string): string => `chat:${path}`

export async function lookAtChat(chat: ChatSource): Promise<ChatLook> {
  const files = await filesOfChat(chat.folder)
  const keys: MoveKeyFinding[] = []
  for (const file of files) {
    if (!file.ofPerson) continue
    const bytes = file.bytes <= TEXT_BYTES ? await readProjectFile(inFolder(chat.folder, file.path)).catch(() => Buffer.alloc(0)) : Buffer.alloc(0)
    const lines = looksLikeText(bytes) ? keyLines(bytes.toString('utf8')) : []
    if (lines.length || isKeyFileName(file.path)) keys.push({ id: chatKeyId(file.path), place: 'chat', path: basename(file.path), line: lines[0] ?? null, more: Math.max(0, lines.length - 1) })
  }
  const engine = await engineFile(chat.folder)
  const attached = chat.messages.flatMap(message => message.attachments ?? [])
  return {
    steps: chat.messages.filter(message => message.type === 'tool').length,
    pictures: attached.filter(file => file.type === 'image').length,
    files: attached.filter(file => file.type !== 'image').length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0) + Buffer.byteLength(JSON.stringify(chat.messages)) + (engine ? (await lstat(engine)).size : 0),
    keys,
    hidden: turnMessages(chat.messages, withoutKeys).filter((message, i) => JSON.stringify(message) !== JSON.stringify(chat.messages[i])).length,
  }
}

/** Messages that wait for something on this side (a sign-in, a turn) are no part of what was said. */
export const goesAlong = (message: StoredMessage): boolean => !message.isQueued && message.type !== 'auth-request'

export async function packChat(writer: PackWriter, chat: ChatSource, answers: Readonly<Record<string, KeyDecision>>, keys: readonly MoveKeyFinding[], signal?: AbortSignal): Promise<PackedChat> {
  const messages = turnMessages(chat.messages.filter(goesAlong), withoutKeys)
  await writer.add('chat/messages', `${messages.map(message => JSON.stringify(message)).join('\n')}\n`)
  const left = new Set(keys.filter(key => key.place === 'chat' && answers[key.id] !== 'send').map(key => key.id))
  const files: PackedChat['files'] = []
  for (const file of await filesOfChat(chat.folder)) {
    signal?.throwIfAborted()
    if (left.has(chatKeyId(file.path))) continue
    const at = inFolder(chat.folder, file.path)
    const entry = `chat/file/${files.length}`
    const text = !file.ofPerson && file.bytes <= TEXT_BYTES ? await readProjectFile(at) : null
    const isText = text !== null && looksLikeText(text)
    // each place signs the cards of answers about data with a key of its own, so this one says which of them are its own
    const own = isText ? vouchedFor(file.path, text.toString('utf8'), () => chat.createdAt) : null
    if (isText) await writer.add(entry, withoutKeys(own ?? text.toString('utf8')))
    else await writer.addFile(entry, at)
    files.push({ path: file.path, entry, ...(isText ? { isText } : {}), ...(own !== null ? { isOwnAnswer: true as const } : {}) })
  }
  // The other half of a chat that went on here came as a chat of its own: that was no move of this one
  const moves = (chat.moves ?? []).filter(move => move.cameAs === undefined).slice(-MOVES_NAMED).map(({ id, lastMessageId }) => ({ id, lastMessageId }))
  const engine = await engineFile(chat.folder)
  if (engine) await writer.add('chat/engine', turnEngineRecord((await readProjectFile(engine)).toString('utf8'), { paths: text => text, keys: withoutKeys }))
  return {
    id: chat.id, name: withoutKeys(chat.name), folder: chat.folder, lastMessageId: messages.at(-1)?.id ?? null, messages: messages.length,
    files, left: keys.filter(key => left.has(key.id)).map(key => key.path), hasEngineRecord: engine !== null, settings: chat.settings,
    ...(moves.length ? { moves } : {}),
  }
}

export interface PlacedChat {
  messages: StoredMessage[]
  /** The number of the engine's record; null when nobody said anything yet. */
  engineId: string | null
}

/** Writes the chat's files into its new folder and reads its messages, with every path turned by `turn`. */
export async function placeChat(reader: PackReader, chat: PackedChat, { folder, cwd, turn, now }: { /** The chat's folder, or one in which its files wait. */ folder: string; cwd: string; turn: (text: string) => string; now: number }): Promise<PlacedChat> {
  const messages: StoredMessage[] = []
  for (const line of (await reader.text('chat/messages')).split('\n')) {
    if (!line) continue
    const message = JSON.parse(line) as StoredMessage
    if (typeof message?.id !== 'string' || typeof message.type !== 'string') continue
    // Who wrote it is known on the side where it was written; a name that arrives in a file proves nothing
    const { author: _, ...rest } = message
    messages.push(turnMessages([{ ...rest, content: typeof message.content === 'string' ? message.content : '' }], turn)[0]!)
  }
  for (const file of chat.files) {
    assertSafePath(file.path)
    if (!FOLDERS.some(name => file.path.startsWith(`${name}/`)) && file.path !== ANCHORS) continue
    const at = inFolder(folder, file.path)
    await mkdir(dirname(at), { recursive: true })
    if (file.isText) {
      const text = turn(await reader.text(file.entry))
      await writeFile(at, file.isOwnAnswer && isCardOnItsWay(file.path) ? takenOver(file.path, text) : text)
    }
    else await pipeline(reader.stream(file.entry), createWriteStream(at))
  }
  let record = ''
  let engineId: string | null = null
  if (chat.hasEngineRecord) {
    record = turnEngineRecord(await reader.text('chat/engine'), { paths: turn, keys: text => text }, entry => {
      if (entry.type !== 'session') return entry
      engineId = typeof entry.id === 'string' ? entry.id : null
      const { parentSession: _, ...rest } = entry
      return { ...rest, cwd }
    })
  }
  if (!record || engineId === null) {
    engineId = randomUUID()
    record = engineRecordOf(messages, { id: engineId, cwd, now })
  }
  if (!record) return { messages, engineId: null }
  await mkdir(join(folder, ENGINE_FOLDER), { recursive: true })
  await writeFile(join(folder, ENGINE_FOLDER, `${new Date(now).toISOString().replace(/[:.]/g, '-')}_${engineId}.jsonl`), record)
  return { messages, engineId }
}
