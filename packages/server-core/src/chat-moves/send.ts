/**
 * The side that a chat leaves (CLI-5): what goes along and what stays (`lookAtMove`), and the one file that carries it
 * (`packMove`). The look and the file are made from the same reading rules, and the file is made anew: what was changed
 * after the person looked is read again, and a key that came in meanwhile stops the move until they decide.
 */
import { realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse, relative, resolve, sep } from 'node:path'
import {
  CHAT_MOVE_MAX_BYTES, CHAT_MOVE_VERSION,
  type ChatMovePack, type KeyDecision, type MoveFolderStays, type MoveKeyFinding, type MoveLook, type PackedFolder,
} from '@nexgile/shared/chat-moves/types'
import type { ChatToMove } from '../sessions/session-manager/moves'
export type { ChatToMove }
import { lookAtChat, packChat } from './chat'
import { closeFolders, commitsToAskFor, lookAtFolder, openFolders, packFolder, type FolderLook, type OpenFolder } from './folders'
import { remotesOf } from './git-look'
import { PackWriter } from './pack-file'

/** A folder without Git that is larger than this is no project somebody works on, but a place where things lie. */
const PLAIN_FILES = 5_000
const PLAIN_BYTES = 200 * 1024 * 1024

interface Place { folder: number; path: string }

interface ChatFolders {
  opened: OpenFolder[]
  /** Another way that leads to the folder, as the chat names it. */
  aliases: Map<number, string>
  works: Place | null
  alsoWorks: Place[]
  stays: MoveFolderStays[]
}

/** Whether a folder is the person's own place and no project: the home folder, what is above it, and what every computer has in it. */
async function isNoProject(folder: string, home: string): Promise<'home' | 'root' | null> {
  if (parse(folder).root === folder) return 'root'
  const inside = relative(folder, home)
  if (inside === '' || (!inside.startsWith('..') && !parse(inside).root)) return 'home'
  return ['Desktop', 'Documents', 'Downloads', 'Library', 'AppData', 'Pictures', 'Music', 'Movies', 'Videos'].some(name => resolve(home, name) === folder) ? 'home' : null
}

async function foldersOf(chat: ChatToMove, home: string): Promise<ChatFolders> {
  const found: ChatFolders = { opened: [], aliases: new Map(), works: null, alsoWorks: [], stays: [] }
  const placeOf = async (named: string): Promise<Place | null> => {
    const folder = await realpath(named).catch(() => null)
    if (folder === null || !(await stat(folder)).isDirectory()) {
      found.stays.push({ folder: named, why: 'missing' })
      return null
    }
    // A chat without a project works in its own folder, which goes along as the chat
    if (isInside(await realpath(chat.folder).catch(() => chat.folder), folder)) return null
    let at = found.opened.findIndex(one => one.at === undefined && isInside(one.folder, folder))
    if (at === -1) {
      const why = await isNoProject(folder, await realpath(home).catch(() => home))
      if (why) {
        found.stays.push({ folder: named, why })
        return null
      }
      const opened = await openFolders(folder, found.opened.length)
      if (opened[0]!.plain) {
        const files = opened[0]!.state.changed.length
        const bytes = files > PLAIN_FILES ? 0 : (await lookAtFolder(opened[0]!, 0)).look.bytes
        if (files > PLAIN_FILES || bytes > PLAIN_BYTES) {
          await closeFolders(opened)
          found.stays.push({ folder: named, why: files > PLAIN_FILES ? 'too_many_files' : 'too_large' })
          return null
        }
      }
      at = found.opened.length
      found.opened.push(...opened)
    }
    const path = relative(found.opened[at]!.folder, folder).split(sep).join('/')
    const named_ = resolve(named)
    if (named_ !== folder && (path === '' || named_.split(sep).join('/').endsWith(`/${path}`))) found.aliases.set(at, path === '' ? named_ : named_.slice(0, -path.length - 1))
    return { folder: at, path }
  }
  try {
    if (chat.workingDirectory) found.works = await placeOf(chat.workingDirectory)
    for (const folder of chat.additionalDirectories) {
      const place = await placeOf(folder)
      if (place) found.alsoWorks.push(place)
    }
    return found
  } catch (error) {
    await closeFolders(found.opened)
    throw error
  }
}

function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !parse(way).root)
}

/** What the person looks at before sending. Nothing leaves this computer. */
export const lookAtMove = async (chat: ChatToMove, home?: string): Promise<MoveLook> => (await lookAndAsk(chat, home)).look

/** The same, with what the other side is asked about the folders (CLI-6: there the look goes to the side that will have the chat). */
export async function lookAndAsk(chat: ChatToMove, home: string = homedir(), options: { keys?: boolean } = {}): Promise<{ look: MoveLook; asks: AskedFolder[] }> {
  const folders = await foldersOf(chat, home)
  try {
    const [own, looks, asks] = await Promise.all([lookAtChat(chat), looksOf(folders.opened, options), asksOf(folders.opened)])
    const look: MoveLook = {
      chat: { id: chat.id, name: chat.name, steps: own.steps, pictures: own.pictures, files: own.files, bytes: own.bytes },
      folders: looks.map(one => one.look), stays: folders.stays,
      keys: [...looks.flatMap(one => one.keys), ...own.keys], hiddenInChat: own.hidden,
      notSearched: looks.flatMap(one => one.notSearched), lacks: chat.lacks,
      bytes: own.bytes + looks.reduce((sum, one) => sum + one.look.bytes, 0),
    }
    return { look, asks }
  } finally {
    await closeFolders(folders.opened)
  }
}

const looksOf = async (opened: readonly OpenFolder[], options: { keys?: boolean }): Promise<FolderLook[]> => {
  const looks: FolderLook[] = []
  for (const [number, folder] of opened.entries()) looks.push(await lookAtFolder(folder, number, options))
  return looks
}

/** What the other side is asked before the file is made: which commits it has. */
export interface AskedFolder {
  name: string
  at?: string
  inside?: number
  remotes: Array<{ name: string; url: string }>
  commits: string[]
}

const asksOf = (opened: readonly OpenFolder[]): Promise<AskedFolder[]> => Promise.all(opened.map(async folder => ({
  name: folder.name, ...(folder.at !== undefined ? { at: folder.at, inside: folder.inside } : {}),
  remotes: folder.plain ? [] : await remotesOf(folder.folder), commits: folder.plain ? [] : await commitsToAskFor(folder.state),
})))

export class OpenQuestionsError extends Error {
  constructor(readonly keys: MoveKeyFinding[]) {
    super('There is a key in what would go along, and nobody decided about it yet.')
    this.name = 'OpenQuestionsError'
  }
}

export class FolderBlockedError extends Error {
  constructor(readonly folder: string, readonly why: NonNullable<FolderLook['look']['blocked']>) {
    super(`The folder ${folder} can not go now: ${why}`)
    this.name = 'FolderBlockedError'
  }
}

export interface PackMoveOptions {
  id: string
  /** Where the file is written; it must not be there yet. */
  path: string
  from: ChatMovePack['from']
  /** `send`: every key goes along, since the person has all of it already where the chat comes from (CLI-6). */
  answers: Readonly<Record<string, KeyDecision>> | 'send'
  /** Files that the person left out for another reason, by folder (`0:big.bin`). */
  leave?: readonly string[]
  ask(folders: AskedFolder[]): Promise<string[][]>
  home?: string
  limit?: number
  signal?: AbortSignal
}

/** Makes the file. A folder that changes meanwhile is read again, three times at most. */
export async function packMove(chat: ChatToMove, options: PackMoveOptions): Promise<{ bytes: number; pack: ChatMovePack }> {
  const { leave = [], signal, home = homedir() } = options
  const folders = await foldersOf(chat, home)
  let writer: PackWriter | null = null
  try {
    const [own, looks] = [await lookAtChat(chat), await looksOf(folders.opened, {})]
    const blocked = looks.find(one => one.look.blocked && !(one.look.blocked === 'too_large' && leave.length))
    if (blocked) throw new FolderBlockedError(blocked.look.name, blocked.look.blocked!)
    const keys = [...looks.flatMap(one => one.keys), ...own.keys]
    const answers = options.answers === 'send' ? Object.fromEntries(keys.map(key => [key.id, 'send' as const])) : options.answers
    const open = keys.filter(key => answers[key.id] === undefined)
    if (open.length) throw new OpenQuestionsError(open)

    const has = await options.ask(await asksOf(folders.opened))
    signal?.throwIfAborted()
    writer = await PackWriter.create(options.path, options.limit ?? CHAT_MOVE_MAX_BYTES)
    const packedChat = await packChat(writer, chat, answers, keys, signal)
    const packed: PackedFolder[] = []
    for (const [number, folder] of folders.opened.entries()) {
      signal?.throwIfAborted()
      const own = await packFolder(writer, folder, {
        number, has: has[number] ?? [], answers, keys, signal,
        leave: leave.filter(id => id.startsWith(`${number}:`)).map(id => id.slice(`${number}:`.length)),
      })
      const alias = folders.aliases.get(number)
      packed.push(alias ? { ...own, alias } : own)
    }
    const pack: ChatMovePack = {
      version: CHAT_MOVE_VERSION, id: options.id, from: options.from, chat: packedChat, folders: packed,
      works: folders.works, alsoWorks: folders.alsoWorks, stays: folders.stays, lacks: chat.lacks,
    }
    const bytes = await writer.finish(pack)
    writer = null
    return { bytes, pack }
  } catch (error) {
    if (writer) {
      await writer.close()
      await rm(options.path, { force: true })
    }
    throw error
  } finally {
    await closeFolders(folders.opened)
  }
}

/** Where the file of a move lies while it is sent. */
export const packPath = (folder: string, id: string): string => join(folder, `${id}.move`)
