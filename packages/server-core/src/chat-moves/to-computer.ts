/**
 * The desktop app's side of a chat that comes from the cloud to this computer (CLI-6, docs/cloud/move-a-chat.md): it asks the workspace what
 * the chat holds, shows in which folders it can go on, has the workspace make the file, reads it in parts, and makes the chat here.
 *
 * Everything here is asked by the person in this app: a link only opens the question. What it does is written down before it is done, so that
 * a move goes on after the app was closed or the line was gone, with only the parts that are missing. Until the chat is here with everything, the cloud has
 * all of it, and it stays there also after that.
 */
import type { ChatMoveMark } from '@nexgile/core/types'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { CHAT_MOVE_LIMITS, chatMoveParts, type ChatMoveOutAnswer, type ChatMoveOutLook } from '@nexgile/platform-client/schemas/chat-moves'
import { isSameRepository } from '@nexgile/shared/chat-moves/addresses'
import type { PackedChat, TakenChat } from '@nexgile/shared/chat-moves/types'
import type {
  BringRequest, CloudChat, ComesAs, ComingChat, ComingStep, FolderAnswer, ToComputerAnswer, ToComputerOverview,
} from '@nexgile/shared/chat-moves/to-computer'
import { randomUUID } from 'node:crypto'
import { mkdir, open, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { CloudNotSignedInError } from '../cloud/cloud-account'
import { chatAddress, eachPart, FAILURES, isAgainLater, MoveStopped, partLength, stoppedBy, systemHere } from './cloud-line'
import { commitsHere } from './commits-here'
import { CannotTakeError } from './git-apply'
import { BeginAgain, isGone, MovesUnderWay, type KeptMove, type MovesOptions } from './moves-under-way'
import type { MoveOffer } from './offer'
import { PackFileError } from './pack-file'
import { checkoutsHere, codeFolderOf, isInside, placesFor, placesIn, type CheckoutHere, type FolderThere } from './places-here'
import { dropMove, takeChat, type MoreOfChat, type NewChat, type Partner, type TakeHost } from './take'

type ChatMoves = NonNullable<PackedChat['moves']>

/** A workspace of this computer. `folder`: where its files are kept; `codeFolder`: the one in which its chats begin. */
export interface SpaceHere { id: string; name: string; folder: string; codeFolder?: string }

export interface ToComputerChats {
  waitForInit(): Promise<void>
  /** The workspaces of this computer, the one used last first. */
  spaces(): SpaceHere[]
  /** The folders in which the chats of this computer work, those used last first. */
  foldersOfChats(): string[]
  foldersOfChat(sessionId: string, spaceId: string): string[] | null
  nameOf(sessionId: string): string
  newId(spaceId: string): string
  /** Sources that are connected in the workspace, by their short names. */
  sources(spaceId: string): string[]
  hasMovedChat(sessionId: string, moveId: string): boolean
  makeMovedChat(spaceId: string, chat: NewChat): Promise<void>
  deleteSession(sessionId: string): Promise<void>
  partnerOfMoves(spaceId: string, moves: ChatMoves): Promise<Partner | null>
  joinMovedChat(spaceId: string, chat: MoreOfChat): Promise<void>
  forgetMove(sessionId: string, moveId: string): Promise<void>
  tellBeside(sessionId: string, mark: ChatMoveMark): Promise<void>
}

export interface ToComputerOptions extends MovesOptions {
  chats: ToComputerChats
  offer: Pick<MoveOffer, 'by' | 'ask' | 'onChanged' | 'targets'>
  /** Something changed that a window shows. */
  changed(overview: ToComputerOverview): void
}

/** What is written down. `ask`: the workspace makes the file; `load`: it is read; `place`: the chat is made here; `tell`: the workspace hears of it. */
interface Kept extends KeptMove {
  request: BringRequest
  orgId: string
  orgSlug: string
  names: Pick<ComingChat, 'name' | 'workspace' | 'organisation'>
  phase: 'ask' | 'load' | 'place' | 'tell'
  step: ComingStep
  stop: 'after_step' | 'now'
  /** Of each folder over there: its checkout here. The first is the one that the person chose a place for. */
  folders: Array<{ from: string; checkout: string | null }>
  /** Where folders go that are not here. */
  parent: string
  bytes: number
  /** The parts that are here. */
  parts: number[]
  here: ComingChat['here']
}

/** A chat of the cloud, found by what a link or a window says of it. */
interface Found { address: string; orgId: string; orgSlug: string; organisation: string; workspace: string }

/** A workspace wakes up: every 3 seconds, for 15 minutes. */
const WAKING_TURNS = 300
/** How long it is told to the workspace that its chat arrived, with longer and longer pauses: for about two days. */
const TELL_TURNS = 600
const TELL_PAUSE_MS = 5 * 60_000
/** Folders of chats of this computer in which it looks for the repository. */
const RECENT_FOLDERS = 60

export class ChatsToComputer extends MovesUnderWay<Kept> {
  private readonly asked = new Map<string, Promise<ComingChat>>()

  constructor(private readonly o: ToComputerOptions) {
    super(o, 'desktop-chat-moves')
    o.offer.onChanged(() => this.announce())
  }

  async overview(): Promise<ToComputerOverview> {
    await this.start()
    void this.o.offer.ask()
    return this.say()
  }

  // ── before it comes ───────────────────────────────────────────────────────

  /** What would come, and where it can go on. A workspace that sleeps wakes up for this. */
  async look(chat: CloudChat): Promise<ToComputerAnswer> {
    const here = this.o.account.address()
    if (here && originOf(here) !== originOf(chat.address)) return { state: 'other_address', here: originOf(here) }
    try {
      const found = await this.find(chat)
      const answer = await this.lookThere(found, chat)
      if (!answer) return { state: 'starting' }
      const { there, spaces, partner, folders } = await this.compare(answer)
      return {
        state: 'ready',
        look: {
          chat: { name: answer.chat.name, steps: answer.chat.steps, pictures: answer.chat.pictures },
          workspace: found.workspace, organisation: found.organisation, comesAs: comesAs(partner, id => this.o.chats.nameOf(id)),
          spaces: spaces.map(({ id, name }) => ({ id, name })), folders: answer.folders, stays: answer.stays, bytes: answer.bytes, isWorking: answer.isWorking,
          places: there ? await placesFor(there, folders) : [],
        },
      }
    } catch (error) {
      return { state: 'problem', problem: stoppedBy(error).problem }
    }
  }

  /** What another folder of this computer is to this chat. */
  async folder(chat: CloudChat, folder: string): Promise<FolderAnswer> {
    const look = await this.lookThere(await this.find(chat), chat)
    const there = look && folderThere(look)
    return there ? placesIn(there, folder, this.home) : { places: [] }
  }

  /** Brings the chat. One that comes already stays the one that it is, also when it is asked twice at once. */
  bring(request: BringRequest): Promise<ComingChat> {
    const key = keyOf(request.chat)
    const asked = this.asked.get(key) ?? this.bringOnce(request).finally(() => this.asked.delete(key))
    this.asked.set(key, asked)
    return asked
  }

  private async bringOnce(request: BringRequest): Promise<ComingChat> {
    await this.start()
    const isSame = (move: Kept) => keyOf(move.request.chat) === keyOf(request.chat)
    const before = [...this.moves.values()].find(move => isSame(move) && move.step !== 'done' && move.step !== 'stopped')
    if (before && before.step !== 'failed') return this.sayOf(before)
    if (before) {
      // It may have come all the same: never two of it
      const there = await this.stop(before.id)
      if (there) return there
    }
    for (const move of this.moves.values()) if (move.step === 'done' && isSame(move)) this.moves.delete(move.id)
    const found = await this.find(request.chat)
    const move: Kept = {
      version: 1, id: randomUUID(), cloudId: randomUUID(), request, address: found.address, orgId: found.orgId, orgSlug: found.orgSlug,
      names: { name: '', workspace: found.workspace, organisation: found.organisation },
      phase: 'ask', step: 'waking', stop: 'after_step', folders: [], parent: '', bytes: 0, parts: [], problem: null, canGoOn: false, here: null,
    }
    await this.keep(move)
    this.run(move)
    return this.sayOf(move)
  }

  /** Tries again where it stopped. */
  async goOn(id: string): Promise<ComingChat | null> {
    await this.start()
    const move = this.moves.get(id)
    if (!move) return null
    await this.runAgain(move, move.phase === 'ask' ? 'waking' : move.phase === 'load' ? 'loading' : 'placing')
    return this.sayOf(move)
  }

  /** The person does not wait for the end of the step: the agent stops now. */
  async stopStep(id: string): Promise<ComingChat | null> {
    await this.start()
    const move = this.moves.get(id)
    if (move && move.step !== 'done' && move.stop !== 'now') await this.keep(move, { stop: 'now' })
    return move ? this.sayOf(move) : null
  }

  /** Stops it, without a rest here and there. Null: it is gone. Otherwise the chat is here already. */
  async stop(id: string): Promise<ComingChat | null> {
    await this.start()
    const move = this.moves.get(id)
    if (!move) return null
    if (move.step === 'done' || !(await this.end(move, () => move.phase !== 'tell'))) return this.sayOf(move)
    if (move.phase === 'place') await dropMove(this.host(move), move.cloudId)
    return null
  }

  // ── what a window shows ───────────────────────────────────────────────────

  private say(): ToComputerOverview {
    return { offeredBy: [...this.o.offer.by], coming: [...this.moves.values()].filter(move => move.step !== 'stopped').map(move => this.sayOf(move)) }
  }

  private sayOf(move: Kept): ComingChat {
    const parts = chatMoveParts(move.bytes)
    return {
      id: move.id, chat: move.request.chat, ...move.names, step: move.step, bytes: move.bytes, loadedBytes: move.parts.reduce((sum, part) => sum + partLength(move.bytes, part, parts), 0),
      isCutOff: this.isCutOff(move.id), problem: move.problem, canGoOn: move.canGoOn, here: move.here,
    }
  }

  protected announce(): void {
    this.o.changed(this.say())
  }

  protected placeOf(move: Kept): { orgId: string; workspaceId: string } {
    return { orgId: move.orgId, workspaceId: move.request.chat.workspaceId }
  }

  protected asThere(): Partial<Kept> {
    return { phase: 'tell', step: 'done' }
  }

  // ── the cloud and this computer, before anything moves ────────────────────

  private get home(): string {
    return this.o.home ?? homedir()
  }

  /** Whether the person may work with this chat, and what its workspace is called. A link says neither. */
  private async find(chat: CloudChat): Promise<Found> {
    const address = this.o.account.address()
    if (!address || originOf(address) !== originOf(chat.address)) throw new CloudNotSignedInError()
    const targets = await this.o.offer.targets([])
    if (targets.state === 'needs_sign_in') throw new CloudNotSignedInError()
    if (targets.state !== 'ok') throw new MoveStopped(targets.state, true)
    const organisation = targets.organisations.find(one => one.id === chat.organisation || one.slug === chat.organisation)
    const workspace = organisation?.workspaces.find(one => one.id === chat.workspaceId)
    if (!organisation || !workspace) throw new MoveStopped('no_workspace', false)
    return { address, orgId: organisation.id, orgSlug: organisation.slug, organisation: organisation.name, workspace: workspace.name }
  }

  /** Null while the workspace wakes up. */
  private async lookThere({ address, orgId }: Pick<Found, 'address' | 'orgId'>, { workspaceId, chatId }: CloudChat): Promise<ChatMoveOutLook | null> {
    const answer = await (await this.line.client(address)).call('chatMoves.look', { params: { orgId, workspaceId }, body: { chatId } }, { retry: false })
    return answer.state === 'ready' ? answer.look : null
  }

  /** What this computer has of the chat: the first one that went out, its folder, and the repository. */
  private async compare(look: ChatMoveOutLook) {
    const { chats } = this.o
    await chats.waitForInit()
    const all = chats.spaces()
    if (all.length === 0) throw new MoveStopped('no_space', true)
    let partner: Partner | null = null
    let spaces = all
    for (const space of all) {
      partner = look.moves.length ? await chats.partnerOfMoves(space.id, look.moves) : null
      if (!partner) continue
      spaces = [space]
      break
    }
    const [was = null] = partner && !partner.wentOn ? chats.foldersOfChat(partner.chatId, spaces[0]!.id) ?? [] : []
    const recent = [...new Set([...(was ? [was] : []), ...chats.foldersOfChats()])].slice(0, RECENT_FOLDERS)
    const checkouts = await checkoutsHere({ recent, codeFolders: all.flatMap(space => space.codeFolder ?? []), skip: all.map(space => space.folder) })
    const isOfApp = (folder: string) => all.some(space => isInside(space.folder, folder))
    const parent = codeFolderOf(checkouts) ?? (was && !isOfApp(was) ? dirname(was) : this.home)
    return { there: folderThere(look), spaces, partner, checkouts, folders: { checkouts, firstChats: was, parent, home: this.home } }
  }

  // ── the way ───────────────────────────────────────────────────────────────

  protected async work(move: Kept, signal: AbortSignal): Promise<void> {
    for (let again = 0; move.phase !== 'tell'; again++) {
      try {
        if (move.phase === 'ask') await this.askForFile(move, signal)
        if (move.phase === 'load') await this.load(move, signal)
        if (move.phase === 'place') await this.place(move, signal)
      } catch (error) {
        const begin = error instanceof BeginAgain ? error : move.phase !== 'ask' && isGone(error) ? new BeginAgain() : null
        if (!begin) throw error
        if (again > 0) throw new MoveStopped(begin.problem, true)
        await this.isThrownAway(move, signal)
        // The same chat, as it is now
        await this.keep(move, { cloudId: randomUUID(), phase: 'ask', step: 'waking', bytes: 0, parts: [] })
      }
    }
    await this.tellThere(move, signal)
  }

  /** Has the workspace make the file, without the commits that are here. */
  private async askForFile(move: Kept, signal: AbortSignal): Promise<void> {
    const { chat, place } = move.request
    const params = this.placeOf(move)
    const waitAwake = async (turn: number) => {
      if (turn > WAKING_TURNS) throw new MoveStopped('workspace_failed', true)
      await this.setStep(move, 'waking')
      await this.line.pause(3_000, signal)
    }
    let look: ChatMoveOutLook | null = null
    for (let turn = 0; !look; turn++) {
      const answer = await this.line.call(move, signal, client => client.call('chatMoves.look', { params, body: { chatId: chat.chatId } }, { signal, retry: false }))
      if (answer.state === 'ready') look = answer.look
      else await waitAwake(turn)
    }
    const { checkouts, folders: { parent } } = await this.compare(look)
    const folders = await Promise.all(look.asks.map(async (asked, i) => ({
      from: look.folders[i]!.folder,
      checkout: asked.inside !== undefined ? null : i === 0 ? (place && place.kind !== 'new' ? place.at : null) : checkoutOf(checkouts, asked.remotes.map(remote => remote.url)),
    })))
    const has = await commitsHere(look.asks, folders.map(folder => folder.checkout))
    await this.keep(move, { folders, parent: place?.kind === 'new' ? place.at : parent, names: { ...move.names, name: look.chat.name } })

    let there: ChatMoveOutAnswer
    for (let turn = 0, waking = 0; ; turn++) {
      there = await this.line.call(move, signal, client => client.call('chatMoves.out', { params, body: { id: move.cloudId, chatId: chat.chatId, has, stop: move.stop } }, { signal, retry: false }))
      if (there.move.state !== 'packing') break
      if (there.doing === 'starting') await waitAwake(waking++)
      else {
        await this.setStep(move, there.doing === 'ending_step' ? 'ending_step' : 'packing')
        await this.line.pause(Math.min(500 * 1.4 ** Math.min(turn, 10), 3_000), signal)
      }
    }
    if (there.move.state === 'failed') throw new MoveStopped(FAILURES[there.move.failure ?? 'failed'], true)
    if (there.move.state !== 'ready') throw new BeginAgain()
    await this.keep(move, { phase: 'load', step: 'loading', bytes: there.move.sizeBytes, parts: [] })
  }

  /** Reads what is not here yet of the file. */
  private async load(move: Kept, signal: AbortSignal): Promise<void> {
    const params = this.paramsOf(move)
    const parts = chatMoveParts(move.bytes)
    const path = this.files.pathOf(move.id, 'move')
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    // Somebody cleaned up meanwhile: then no part is here
    const file = await open(path, 'r+', 0o600).catch(async () => {
      move.parts = []
      return open(path, 'w+', 0o600)
    })
    try {
      const missing = Array.from({ length: parts }, (_, i) => i + 1).filter(part => !move.parts.includes(part))
      await eachPart(missing, signal, async (part, both) => {
        const offset = (part - 1) * CHAT_MOVE_LIMITS.partBytes
        const bytes = await this.line.call(move, both, async client => {
          const response = await client.download('chatMoves.content', { params, query: { offset } }, { signal: both })
          const read = new Uint8Array(await response.arrayBuffer().catch(lineBroke))
          if (read.length !== partLength(move.bytes, part, parts)) lineBroke()
          return read
        })
        await file.write(bytes, 0, bytes.length, offset)
        move.parts = [...move.parts, part]
        await this.files.write(move)
        this.announce()
      })
      await file.sync()
    } finally {
      await file.close()
    }
    await this.keep(move, { phase: 'place', step: 'placing' })
  }

  /** Makes the chat here. It can not be stopped in the middle: it is there with everything, or not at all. */
  private async place(move: Kept, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    await this.o.chats.waitForInit()
    const path = this.files.pathOf(move.id, 'move')
    let taken: TakenChat
    try {
      taken = await takeChat(this.host(move), move.cloudId, path)
    } catch (error) {
      const isDamaged = error instanceof PackFileError || (error instanceof CannotTakeError && (error.code === 'damaged' || error.code === 'commits_missing')) || (error as { code?: string }).code === 'ENOENT'
      if (!isDamaged) throw error
      await rm(path, { force: true })
      throw new BeginAgain('failed')
    }
    await rm(path, { force: true })
    this.o.log.info(`[chat-move] ${move.id} is here: ${move.bytes} bytes${taken.differs.length ? `, ${taken.differs.length} files differ` : ''}`)
    await this.keep(move, {
      phase: 'tell', step: 'done', problem: null, canGoOn: false,
      here: { spaceId: move.request.spaceId, sessionId: taken.chatId, folder: taken.folder, branch: taken.branch, comesAs: taken.isJoined ? 'first' : taken.beside ? 'beside' : 'new', differs: taken.differs.length },
    })
  }

  private host(move: Kept): TakeHost {
    const { chats } = this.o
    const { request: { chat, place, spaceId }, names } = move
    return {
      journal: join(this.o.folder, 'taking'), parent: move.parent || this.home, system: systemHere(), side: 'computer', now: () => this.now(),
      other: { side: 'cloud', name: names.workspace, organization: names.organisation, address: chatAddress(move.address, move.orgSlug, chat.workspaceId, chat.chatId), workspaceId: chat.workspaceId, orgSlug: move.orgSlug },
      checkoutOf: async folder => move.folders.find(one => one.from === folder.from)?.checkout ?? null,
      goOnIn: async folder => (place?.kind === 'in' && folder.from === move.folders[0]?.from ? { folder: place.at, orBeside: false } : null),
      sources: async () => new Set(chats.sources(spaceId)),
      chats: {
        newId: () => chats.newId(spaceId),
        has: (id, moveId) => chats.hasMovedChat(id, moveId),
        make: made => chats.makeMovedChat(spaceId, made),
        remove: id => chats.deleteSession(id),
        partnerOf: moves => chats.partnerOfMoves(spaceId, moves),
        join: more => chats.joinMovedChat(spaceId, more),
        forget: (id, moveId) => chats.forgetMove(id, moveId),
        tellBeside: (id, mark) => chats.tellBeside(id, mark),
      },
    }
  }

  /** The chat over there says where it went on. Should it never hear of it, the chat says it itself when it goes there again. */
  private async tellThere(move: Kept, signal: AbortSignal): Promise<void> {
    for (let turn = 0; turn < TELL_TURNS; turn++) {
      try {
        const client = await this.line.client(move.address)
        if ((await client.call('chatMoves.arrived', { params: this.paramsOf(move), body: { chatId: move.here!.sessionId } }, { signal, retry: false })).isTold) break
      } catch (error) {
        signal.throwIfAborted()
        if (!isAgainLater(error) && !(error instanceof CloudNotSignedInError)) break
      }
      await this.line.pause(Math.min(2_000 * 2 ** Math.min(turn, 10), TELL_PAUSE_MS), signal)
    }
    await rm(join(this.o.folder, 'taking', `${move.cloudId}.json`), { force: true })
    // In memory until the next one, so that a window that was closed hears of it too
    await this.files.remove(move)
  }
}

const originOf = (address: string): string => {
  try {
    return new URL(address).origin
  } catch {
    return address
  }
}

const keyOf = ({ address, workspaceId, chatId }: CloudChat): string => [originOf(address), workspaceId, chatId].join(' ')

/** What came is not whole: asked again. */
function lineBroke(): never {
  throw new PlatformApiError({ status: 0, code: 'network', message: 'chatMoves.content: the piece did not come whole', routeId: 'chatMoves.content' })
}

const checkoutOf = (checkouts: readonly CheckoutHere[], urls: readonly string[]): string | null =>
  checkouts.find(checkout => checkout.remotes.some(own => urls.some(url => isSameRepository(own, url))))?.folder ?? null

/** The folder in which the chat works, or the first of the others. */
function folderThere(look: ChatMoveOutLook): FolderThere | null {
  const [folder, asked] = [look.folders[0], look.asks[0]]
  if (!folder || !asked) return null
  return {
    name: folder.name, isRepository: folder.kind === 'repository', remotes: asked.remotes.map(remote => remote.url), commits: asked.commits, branch: folder.branch,
    head: (folder.commit && asked.commits.find(sha => sha.startsWith(folder.commit!))) ?? null,
  }
}

const comesAs = (partner: Partner | null, nameOf: (id: string) => string): ComesAs => (partner ? { kind: partner.wentOn ? 'beside' : 'first', name: nameOf(partner.chatId) } : { kind: 'new' })

