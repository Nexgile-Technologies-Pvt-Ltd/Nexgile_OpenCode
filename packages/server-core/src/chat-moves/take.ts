/**
 * Takes a chat that moved (CLI-5): makes its folders, then the chat in them. Once: whoever asks again for the same move gets
 * the chat that is there. And whole: a move that was stopped in between, also by a machine that went away, leaves nothing
 * behind. For that everything that is going to be made is written into a journal first, and the chat comes last.
 *
 * A chat that was here before (CLI-6) goes on in its first one, with what was said on the other side behind it, as long as
 * nobody went on here meanwhile. When somebody did, both stay: what comes is a chat of its own beside the first one.
 */
import { mkdir, open, readFile, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ChatMoveMark } from '@nexgile/core/types'
import { moveNote } from '@nexgile/shared/chat-moves/note'
import { pathTurner, type PathMove } from '@nexgile/shared/chat-moves/record'
import type { ChatMovePack, MoveSystem, PackedFolder, TakenChat } from '@nexgile/shared/chat-moves/types'
import { placeChat, type PlacedChat } from './chat'
import { CannotTakeError, choosePlace, differences, isSafePath, makeFolder, makeSubmodule, removePlace, type ChosenPlace } from './git-apply'
import { inFolder } from './git-look'
import { changeInPlace, chooseInPlace, leaveInPlace } from './in-place'
import { readManifest } from './manifest'
import { PackReader } from './pack-file'

export interface NewChat {
  id: string
  name: string
  folder: string | null
  alsoFolders: string[]
  settings: ChatMovePack['chat']['settings']
  mark: ChatMoveMark
  /** Fills the chat's own folder, once it is there, and answers what was said. `into`: where its files wait until then. */
  fill(folder: string, into?: string): Promise<PlacedChat>
}

/** What came for a chat that is here already: everything behind the message `after` is new to it. */
export interface MoreOfChat extends NewChat {
  after: string
}

/** The chat of this side that has a move in common with the one that comes. */
export interface Partner {
  chatId: string
  /** The last message that both have; null when nothing was said yet. */
  after: string | null
  /** Somebody wrote here since, or it works at this moment. */
  wentOn: boolean
}

/** The chat here went on in the moment in which the other half of it arrived. */
export class CannotJoinError extends Error {
  constructor() {
    super('The chat went on here meanwhile.')
    this.name = 'CannotJoinError'
  }
}

export interface TakeHost {
  /** A folder that commands of an agent can not write to. */
  journal: string
  /** Where folders of repositories that nobody knows here go. */
  parent: string
  /** Where the worktree of a repository goes that is known here; without one next to its checkout. */
  worktrees?: string
  system: MoveSystem
  side: 'computer' | 'cloud'
  /** The workspace as a person reads it. */
  name?: string
  other: ChatMoveMark['other']
  now(): number
  /** The checkout of this repository here, by the addresses of its Git hosts; null when there is none. */
  checkoutOf(folder: PackedFolder): Promise<string | null>
  /**
   * CLI-6: the folder that is here already and in which the chat goes on, instead of one of its own; null for one of its own.
   * `orBeside`: nobody chose it, so that a folder of its own does as well when this one can not be taken.
   */
  goOnIn?(folder: PackedFolder, partner: Partner | null): Promise<{ folder: string; orBeside: boolean } | null>
  /** Sources that are connected here, by their short names. */
  sources(): Promise<ReadonlySet<string>>
  /** Prepares a new folder for its chat, so that nobody is asked whether to trust it. */
  folderMade?(folder: string): Promise<void>
  chats: {
    newId(): string
    /** Whether the chat is there with everything that this move brought. */
    has(id: string, moveId: string): boolean
    /** Makes the chat so that it is there with everything, or not at all. */
    make(chat: NewChat): Promise<void>
    remove(id: string): Promise<void>
    /** CLI-6: the chat here that has one of these moves too, the last one that both have. */
    partnerOf(moves: NonNullable<ChatMovePack['chat']['moves']>): Promise<Partner | null>
    /** Puts what came to the chat that is here, with everything or not at all. Throws `CannotJoinError` when it went on meanwhile. */
    join(chat: MoreOfChat): Promise<void>
    /** Takes away what a `join` that did not end left waiting. */
    forget(id: string, moveId: string): Promise<void>
    /** Says in the chat that went on here that the other half of it is a chat of its own. */
    tellBeside(id: string, mark: ChatMoveMark): Promise<void>
  }
}

export class NoRoomError extends Error {
  constructor(readonly needed: number, readonly free: number) {
    super('There is not enough room left on the disk of this workspace.')
    this.name = 'NoRoomError'
  }
}

interface Journal {
  id: string
  places: Array<{ place: ChosenPlace; head: string | null }>
  chatId: string
  /** The chat was here before, and is never taken away. */
  isJoined?: true
  /** What the answer will be once the chat is there. */
  next?: TakenChat
  taken?: TakenChat
}

const running = new Map<string, Promise<TakenChat>>()

const journalOf = (host: Pick<TakeHost, 'journal'>, id: string): string => {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error('A move needs a number.')
  return join(host.journal, `${id}.json`)
}

async function readJournal(host: Pick<TakeHost, 'journal'>, id: string): Promise<Journal | null> {
  try {
    return JSON.parse(await readFile(journalOf(host, id), 'utf8')) as Journal
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function writeJournal(host: Pick<TakeHost, 'journal'>, journal: Journal): Promise<void> {
  const path = journalOf(host, journal.id)
  await mkdir(dirname(path), { recursive: true })
  const file = await open(`${path}.tmp`, 'w', 0o600)
  try {
    await file.writeFile(JSON.stringify(journal))
    await file.sync()
  } finally {
    await file.close()
  }
  await rename(`${path}.tmp`, path)
}

/** What became of a move here: the chat, or null while there is none. */
export async function takenChat(host: Pick<TakeHost, 'journal' | 'chats'>, id: string): Promise<TakenChat | null> {
  const journal = await readJournal(host, id)
  return journal?.taken ?? (journal?.next && host.chats.has(journal.chatId, id) ? journal.next : null)
}

/** Takes the chat that lies in the file at `path`. */
export function takeChat(host: TakeHost, id: string, path: string): Promise<TakenChat> {
  const before = running.get(id)
  if (before) return before
  const work = take(host, id, path).finally(() => running.delete(id))
  running.set(id, work)
  return work
}

/** Throws away what a move that did not end has made. False when its chat is there: then it is a chat like every other one. */
export async function dropMove(host: Pick<TakeHost, 'journal' | 'chats'>, id: string): Promise<boolean> {
  await running.get(id)?.catch(() => {})
  if (await takenChat(host, id)) return false
  const journal = await readJournal(host, id)
  if (journal) await undo(host, journal)
  return true
}

/** After a start: takes away what moves left that were cut off. Moves that come again start from the beginning. */
export async function tidyMoves(host: Pick<TakeHost, 'journal' | 'chats'>, ids: readonly string[]): Promise<void> {
  for (const id of ids) if (!running.has(id)) await dropMove(host, id)
}

async function undo(host: Pick<TakeHost, 'journal' | 'chats'>, journal: Journal): Promise<void> {
  await (journal.isJoined ? host.chats.forget(journal.chatId, journal.id) : host.chats.remove(journal.chatId))
  for (const { place, head } of [...journal.places].reverse()) await (place.inPlace ? leaveInPlace(place, head, () => writeJournal(host, journal)) : removePlace(place, head))
  await rm(journalOf(host, journal.id), { force: true })
}

/** What can come out otherwise than it looked before the first folder was made: then the chat gets one of its own. */
interface Ways { mayJoin: boolean; mayGoOnIn: boolean }

async function take(host: TakeHost, id: string, path: string): Promise<TakenChat> {
  const there = await takenChat(host, id)
  if (there) return there
  const cut = await readJournal(host, id)
  if (cut) await undo(host, cut)
  const ways: Ways = { mayJoin: true, mayGoOnIn: true }
  for (;;) {
    try {
      return await takeOnce(host, id, path, ways)
    } catch (error) {
      if (error instanceof CannotJoinError && ways.mayJoin) ways.mayJoin = false
      else if (error instanceof OtherWayError && ways.mayGoOnIn) ways.mayGoOnIn = false
      else throw error
    }
  }
}

/** The folder that nobody asked for can not be taken. */
class OtherWayError extends Error {}

async function takeOnce(host: TakeHost, id: string, path: string, { mayJoin, mayGoOnIn }: Ways): Promise<TakenChat> {
  const reader = await PackReader.open(path)
  const pack = readManifest(reader)
  await assertRoom(host.parent, (await stat(path)).size)

  const partner = pack.chat.moves?.length ? await host.chats.partnerOf(pack.chat.moves) : null
  const after = mayJoin && partner && !partner.wentOn && partner.after !== null && await saysIt(reader, partner.after) ? partner.after : null
  const journal: Journal = { id, places: [], ...(after !== null ? { chatId: partner!.chatId, isJoined: true } : { chatId: host.chats.newId() }) }
  const outer = pack.folders.map((folder, i) => ({ folder, i })).filter(({ folder }) => folder.at === undefined)
  const checkouts = new Map<number, string | null>()
  const chosen = new Map<number, ChosenPlace>()
  /** A folder that the host proposed by itself, and that turns out to be no place for this chat. */
  const orBeside = (error: unknown, isProposed: boolean): never => {
    throw isProposed && error instanceof CannotTakeError && (error.code === 'not_clean' || error.code === 'in_the_way') ? new OtherWayError() : error
  }
  const proposed = new Set<number>()
  for (const { folder, i } of outer) {
    checkouts.set(i, folder.git ? await host.checkoutOf(folder) : null)
    // Submodules have branches of their own: with them the chat gets a folder of its own
    const hasInner = pack.folders.some(one => one.inside === i)
    const own = mayGoOnIn && folder.git && !hasInner ? await host.goOnIn?.(folder, partner) ?? null : null
    if (own?.orBeside) proposed.add(i)
    const place = own ? await chooseInPlace(reader, own.folder, folder).catch(error => orBeside(error, own.orBeside))
      : await choosePlace(folder, { checkout: checkouts.get(i)!, parent: host.parent, worktrees: host.worktrees, taken: [...chosen.values()].map(one => one.folder) })
    chosen.set(i, place)
    journal.places.push({ place, head: folder.git?.head ?? null })
  }
  await writeJournal(host, journal)
  try {
    const made: string[] = []
    for (const [i, folder] of pack.folders.entries()) {
      if (folder.at === undefined) {
        const place = chosen.get(i)!
        await (place.inPlace ? changeInPlace(reader, folder, place, () => writeJournal(host, journal)).catch(error => orBeside(error, proposed.has(i))) : makeFolder(reader, folder, place))
        made[i] = chosen.get(i)!.folder
      } else {
        const known = knownPlace(pack.folders, checkouts, i)
        made[i] = await makeSubmodule(reader, folder, made[folder.inside!]!, known)
      }
    }
    for (const { i } of outer) if (!chosen.get(i)!.inPlace) await host.folderMade?.(made[i]!)
    const differs: string[] = []
    for (const [i, folder] of pack.folders.entries()) differs.push(...(await differences(folder, made[i]!)).map(name => (folder.at ? `${folder.at}/${name}` : name)))

    const placeOf = async ({ folder, path: inside }: { folder: number; path: string }): Promise<string> => {
      const at = isSafePath(inside) ? inFolder(made[folder]!, inside) : made[folder]!
      // A folder in which only ignored files lay did not come along
      return (await stat(at).catch(() => null))?.isDirectory() ? at : made[folder]!
    }
    const main = pack.works ? chosen.get(outerOf(pack.folders, pack.works.folder)) : undefined
    const branch = pack.works ? main?.branch ?? null : null
    const taken: TakenChat = {
      chatId: journal.chatId, folder: pack.works ? await placeOf(pack.works) : null, branch,
      isRenamed: branch !== null && branch !== pack.folders[outerOf(pack.folders, pack.works!.folder)]?.git?.branch, differs,
      ...(after !== null ? { isJoined: true } : partner ? { beside: partner.chatId } : {}), ...(main?.inPlace ? { inPlace: true } : {}),
    }
    const sources = await host.sources()
    const { sources: wanted } = pack.chat.settings
    const now = host.now()
    const mark: ChatMoveMark = {
      id, way: 'in', at: now, other: { ...host.other, chatId: pack.chat.id }, lastMessageId: pack.chat.lastMessageId,
      ...(taken.folder ? { folder: taken.folder } : {}), ...(branch ? { branch } : {}), ...(taken.inPlace ? { inPlace: true } : {}), ...(taken.beside ? { beside: taken.beside } : {}),
      note: moveNote(pack, taken, { side: host.side, name: host.name, missingSources: wanted.filter(source => !sources.has(source.slug)).map(source => source.name) }),
    }
    journal.next = taken
    await writeJournal(host, journal)
    const chat: NewChat = {
      id: journal.chatId, name: pack.chat.name, folder: taken.folder, alsoFolders: await Promise.all(pack.alsoWorks.map(placeOf)),
      settings: { ...pack.chat.settings, sources: wanted.filter(source => sources.has(source.slug)) }, mark,
      fill: (folder, into = folder) => placeChat(reader, pack.chat, {
        folder: into, cwd: taken.folder ?? folder, now,
        turn: pathTurner({
          from: pack.from.system, to: host.system, home: pack.from.home,
          moves: [
            { from: pack.chat.folder, to: folder },
            ...pack.folders.flatMap((one, i) => [one.from, ...(one.alias ? [one.alias] : [])].map(from => ({ from, to: made[i]! }))),
            ...spaceMove(pack.chat.folder, folder),
          ],
        }),
      }),
    }
    await (after !== null ? host.chats.join({ ...chat, after }) : host.chats.make(chat))
    if (taken.beside) await host.chats.tellBeside(taken.beside, { id, way: 'in', at: now, other: { ...host.other, chatId: pack.chat.id }, lastMessageId: null, cameAs: taken.chatId }).catch(() => {})
    await writeJournal(host, { ...journal, taken })
    return taken
  } catch (error) {
    // The chat may be there although the journal does not say so yet: then nothing is taken away
    if (!host.chats.has(journal.chatId, id)) await undo(host, journal).catch(() => {})
    throw error
  }
}

/** Whether the chat still holds this message: over there it may have been taken back to an earlier one. */
async function saysIt(reader: PackReader, messageId: string): Promise<boolean> {
  return (await reader.text('chat/messages')).split('\n').some(line => line.includes(messageId) && (JSON.parse(line) as { id?: unknown }).id === messageId)
}

/** The workspace's own folder, around those of its chats: the engine's record names the guides of its sources. */
function spaceMove(chatThere: string, chatHere: string): PathMove[] {
  const [from, to] = [chatThere, chatHere].map(folder => /^(.+)[\\/]sessions[\\/][^\\/]+$/.exec(folder)?.[1])
  return from && to ? [{ from, to }] : []
}

function outerOf(folders: readonly PackedFolder[], at: number): number {
  let i = at
  while (folders[i]!.inside !== undefined) i = folders[i]!.inside!
  return i
}

/** Where a submodule lies in the checkout that this machine has of its repository. */
function knownPlace(folders: readonly PackedFolder[], checkouts: ReadonlyMap<number, string | null>, at: number): string | null {
  const names: string[] = []
  let i = at
  while (folders[i]!.inside !== undefined) {
    names.unshift(folders[i]!.at!)
    i = folders[i]!.inside!
  }
  const checkout = checkouts.get(i)
  return checkout ? inFolder(checkout, names.join('/')) : null
}

/** The file lies here already; what it holds needs about as much again, and a disk that is full stops the whole workspace. */
async function assertRoom(folder: string, bytes: number): Promise<void> {
  await mkdir(folder, { recursive: true })
  const disk = await statfs(folder).catch(() => null)
  if (!disk) return
  const free = disk.bavail * disk.bsize
  const needed = bytes * 2 + Math.min(disk.blocks * disk.bsize * 0.05, 1024 * 1024 * 1024)
  if (free < needed) throw new NoRoomError(needed, free)
}
