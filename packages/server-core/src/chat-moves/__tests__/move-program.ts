/**
 * One side of a move as a program of its own, with the real SessionManager and its own settings folder, so that a test can
 * kill it. `bun move-program.ts make|say|show|pack|send|bring|take|look|drop <settings of the program as JSON>`; the last line it prints is the
 * answer. `side`: whose side it plays (a workspace, unless it says `computer`). `send` and `bring` are the desktop app's
 * engines against a cloud that runs (`apps/web/e2e/chat-moves.e2e.ts`, `chat-to-computer.e2e.ts`); their access token is in `CHAT_MOVE_TOKEN`, so that no list of programs shows it.
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StoredMessage } from '@nexgile/core/types'
import { storedToMessage } from '@nexgile/core/types'
import { engineRecordOf } from '@nexgile/shared/chat-moves/record'
import type { KeyDecision } from '@nexgile/shared/chat-moves/types'
import type { MoveTarget } from '@nexgile/shared/chat-moves/to-cloud'
import { generateSessionId } from '@nexgile/shared/sessions'
import { getWorkspaces } from '@nexgile/shared/config'
import { createSource } from '@nexgile/shared/sources'
import { createWorkspaceAtPath } from '@nexgile/shared/workspaces'
import { SessionManager } from '../../sessions/SessionManager'
import { gitSays } from '../git-call'
import { packMove, lookAtMove } from '../send'
import { dropMove, takeChat, takenChat, type TakeHost } from '../take'
import { MoveOffer } from '../offer'
import { ChatsToCloud } from '../to-cloud'
import { ChatsToComputer } from '../to-computer'
import { chatsOfThisComputer } from '../../handlers/rpc/chat-to-computer'
import type { CloudChat, PlaceKind } from '@nexgile/shared/chat-moves/to-computer'

interface Settings {
  base: string
  folder?: string
  chatId?: string
  pack?: string
  answers?: Record<string, KeyDecision>
  checkout?: string | null
  move?: string
  messages?: StoredMessage[]
  sources?: string[]
  side?: 'computer' | 'cloud'
  /** The person's folder in which the chat is to go on, instead of one of its own */
  goOnIn?: string
  /** Nobody chose that folder: one of its own does as well */
  orBeside?: boolean
  /** What happens in the moment before what came is put to the chat: somebody goes on in it, or the program ends */
  meanwhile?: 'said' | 'end'
  /** `pack`: the chat is marked as gone, as it is once it arrived */
  isGone?: boolean
  /** `say`: what is said in the chat from now on, and files of the chat that change with it */
  files?: Record<string, string>
  /** A source of this computer that the chat works with, by its name */
  localSource?: string
  cloud?: { address: string; target: MoveTarget; keys: KeyDecision }
  /** `bring`: the chat of the cloud, the kind of place, and the folder that the person chose instead of the ones that were found */
  bring?: { chat: CloudChat; organisation: { id: string; name: string }; kind?: PlaceKind; choose?: string }
}

const [, , mode, json] = process.argv
const settings = JSON.parse(json!) as Settings
const root = join(settings.base, 'workspace')

const defaults = join(process.env.NEXGILE_CONFIG_DIR!, 'config-defaults.json')
if (!existsSync(defaults)) cpSync(join(import.meta.dir, '../../../../agent-resources/resources/config-defaults.json'), defaults, { recursive: true })
const config = join(process.env.NEXGILE_CONFIG_DIR!, 'config.json')
if (!existsSync(config)) {
  createWorkspaceAtPath(root, 'Test')
  writeFileSync(config, JSON.stringify({ workspaces: [{ id: 'ws', name: 'Test', rootPath: root, createdAt: 1 }], activeWorkspaceId: 'ws', activeSessionId: null }))
}
const workspace = getWorkspaces()[0]!
const manager = new SessionManager()
await manager.initialize()
await manager.sessionsGate.wait()

const side = settings.side ?? 'cloud'
const has = async (commits: string[], checkout: string | null | undefined) => {
  const found: string[] = []
  if (checkout) for (const sha of commits) if (await gitSays(checkout, ['cat-file', '-e', `${sha}^{commit}`])) found.push(sha)
  return found
}

const host = (): TakeHost => ({
  journal: join(settings.base, 'journal'), parent: join(settings.base, 'folders'), system: 'linux', side, now: () => Date.now(),
  ...(side === 'cloud' ? { name: 'Shop', other: { side: 'computer' } } : { other: { side: 'cloud', name: 'Shop' } }),
  goOnIn: async () => (settings.goOnIn ? { folder: settings.goOnIn, orBeside: settings.orBeside ?? false } : null),
  checkoutOf: async () => settings.checkout ?? null,
  sources: async () => new Set(settings.sources ?? []),
  chats: {
    newId: () => generateSessionId(workspace.rootPath),
    has: (id, moveId) => manager.hasMovedChat(id, moveId),
    make: chat => manager.makeMovedChat(workspace.id, chat, 'person-1'),
    remove: id => manager.deleteSession(id),
    partnerOf: moves => manager.partnerOfMoves(workspace.id, moves),
    join: async chat => {
      if (settings.meanwhile === 'end') process.exit(9)
      const managed = manager.sessions.get(chat.id)!
      if (settings.meanwhile === 'said') managed.messages.push({ id: 'meanwhile', role: 'user', content: 'one more', timestamp: 1 })
      await manager.joinMovedChat(workspace.id, chat)
    },
    forget: (id, moveId) => manager.forgetMove(id, moveId),
    tellBeside: (id, mark) => manager.tellBeside(id, mark),
  },
})

/** Looks, asks where it can go, sends, and waits until the chat is there or does not get there. */
async function send(sessionId: string, { address, target, keys }: NonNullable<Settings['cloud']>): Promise<unknown> {
  const engine = new ChatsToCloud({
    folder: join(settings.base, 'chat-moves'),
    account: { address: () => address, token: async () => process.env.CHAT_MOVE_TOKEN!, organisations: async () => [{ id: target.orgId, slug: target.orgSlug, name: target.organisation }] },
    chats: {
      chatToMove: (id, workspaceId) => manager.chatToMove(id, workspaceId),
      foldersOfChat: (id, workspaceId) => manager.foldersOfChat(id, workspaceId),
      markChatMoved: (id, moveId, mark) => manager.markChatMoved(id, moveId, mark),
    },
    changed: () => {},
    log: { info: line => console.error(line), warn: line => console.error(line) },
  })
  const look = await engine.look(workspace.id, sessionId)
  if ('problem' in look) return { look }
  const targets = await engine.targets(workspace.id, sessionId)
  const began = Date.now()
  const { id } = await engine.send({ workspaceId: workspace.id, sessionId, target, answers: Object.fromEntries(look.keys.map(key => [key.id, keys])) })
  for (;;) {
    const move = (await engine.overview()).moves.find(one => one.id === id)!
    if (move.step !== 'done' && move.step !== 'failed') {
      await Bun.sleep(50)
      continue
    }
    await engine.close()
    return { look, targets, move, ms: Date.now() - began, marks: manager.sessions.get(sessionId)!.moves }
  }
}

/** Looks, chooses the place, and waits until the chat is here or does not get here. */
async function bring({ chat, organisation: { id: orgId, name }, kind, choose }: NonNullable<Settings['bring']>): Promise<unknown> {
  const account = { address: () => chat.address, token: async () => process.env.CHAT_MOVE_TOKEN!, organisations: async () => [{ id: orgId, slug: chat.organisation, name }] }
  const engine = new ChatsToComputer({
    folder: join(settings.base, 'chats-from-cloud'), account, offer: new MoveOffer({ account, clientName: 'desktop-chat-moves', now: Date.now }), chats: chatsOfThisComputer(manager),
    changed: () => {},
    log: { info: line => console.error(line), warn: line => console.error(line) },
  })
  let answer = await engine.look(chat)
  while (answer.state === 'starting') {
    await Bun.sleep(1_000)
    answer = await engine.look(chat)
  }
  if (answer.state !== 'ready') return { answer }
  const { look } = answer
  const chosen = choose ? await engine.folder(chat, choose) : { places: look.places }
  if ('problem' in chosen) return { look, chosen }
  const place = chosen.places.find(one => !one.blocked && (!kind || one.kind === kind)) ?? null
  const began = Date.now()
  const { id } = await engine.bring({ chat, spaceId: look.spaces[0]!.id, place: place && { kind: place.kind, at: place.at } })
  for (;;) {
    const coming = (await engine.overview()).coming.find(one => one.id === id)!
    if (coming.step !== 'done' && coming.step !== 'failed') {
      await Bun.sleep(50)
      continue
    }
    const ms = Date.now() - began
    // The workspace hears of it
    for (let i = 0; coming.here && i < 100 && readdirSync(join(settings.base, 'chats-from-cloud')).some(one => one !== 'taking'); i++) await Bun.sleep(100)
    await engine.close()
    return { look, place, coming, ms, ...(coming.here ? { chat: await show(coming.here.sessionId) } : {}) }
  }
}

/** The engine's records of a chat, the one that it reads first. */
function recordsOf(id: string): string[] {
  const folder = join(manager.getSessionPath(id)!, '.pi-sessions')
  return existsSync(folder) ? readdirSync(folder).map(name => join(folder, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs) : []
}

/** What stands in a chat, and what its engine reads when it goes on. */
async function show(id: string) {
  const managed = manager.sessions.get(id)!
  await manager.ensureMessagesLoaded(managed)
  const folder = manager.getSessionPath(id)!
  const records = recordsOf(id)
  return { messages: managed.messages, moves: managed.moves, workingDirectory: managed.workingDirectory, folder, waits: readdirSync(folder).filter(name => name.startsWith('.moved-')), record: records[0] ? readFileSync(records[0], 'utf8') : null }
}

async function run(): Promise<unknown> {
  if (mode === 'make') {
    const session = await manager.createSession(workspace.id, { name: 'Why is the total wrong?', workingDirectory: settings.folder })
    const managed = manager.sessions.get(session.id)!
    const folder = manager.getSessionPath(session.id)!
    mkdirSync(join(folder, 'attachments'), { recursive: true })
    for (let i = 0; i < 5; i++) writeFileSync(join(folder, 'attachments', `file ${i}.txt`), `attachment ${i}\n`)
    writeFileSync(join(folder, 'plans', 'plan.md'), `# Plan\nChange ${settings.folder}/src/total.ts\n`)
    if (settings.localSource) managed.enabledSourceSlugs = [(await createSource(root, { name: settings.localSource, provider: 'files', type: 'local', local: { path: settings.base } })).slug]
    managed.messages = JSON.parse(JSON.stringify(settings.messages ?? []).replaceAll('<folder>', settings.folder ?? '').replaceAll('<chat>', folder).replaceAll('<space>', join(folder, '../..'))).map(storedToMessage)
    manager.persistSession(managed)
    await manager.flushSession(session.id)
    return { chatId: session.id, folder }
  }
  if (mode === 'look') return lookAtMove((await manager.chatToMove(settings.chatId!, workspace.id))!)
  if (mode === 'pack') {
    const chat = (await manager.chatToMove(settings.chatId!, workspace.id))!
    const { bytes, pack } = await packMove(chat, {
      id: settings.move!, path: settings.pack!, from: { side, system: 'linux' }, answers: settings.answers ?? {},
      ask: folders => Promise.all(folders.map(folder => has(folder.commits, settings.checkout))),
    })
    // As the side does that it leaves, once it is there
    if (settings.isGone) await manager.markChatMoved(settings.chatId!, settings.move!, { id: settings.move!, way: 'out', at: Date.now(), other: { side: side === 'cloud' ? 'computer' : 'cloud' }, lastMessageId: pack.chat.lastMessageId })
    await manager.flushSession(settings.chatId!)
    return { bytes, folders: pack.folders.length }
  }
  if (mode === 'say') {
    const managed = manager.sessions.get(settings.chatId!)!
    await manager.ensureMessagesLoaded(managed)
    managed.messages.push(...(settings.messages ?? []).map(storedToMessage))
    for (const [path, content] of Object.entries(settings.files ?? {})) {
      mkdirSync(join(manager.getSessionPath(managed.id)!, path, '..'), { recursive: true })
      writeFileSync(join(manager.getSessionPath(managed.id)!, path), content)
    }
    manager.persistSession(managed)
    await manager.flushSession(managed.id)
    // As the engine does it: behind what it wrote before
    const [record] = recordsOf(managed.id)
    if (record) {
      const last = (JSON.parse(readFileSync(record, 'utf8').trimEnd().split('\n').at(-1)!) as { id: string }).id
      const entries = engineRecordOf(settings.messages ?? [], { id: 'more', cwd: '/', now: 0 }).trimEnd().split('\n').map(line => JSON.parse(line)).filter(entry => entry.type === 'message')
      const named = (id: string | null) => (id === null ? last : `${settings.messages![0]!.id}-${id}`)
      appendFileSync(record, entries.map(entry => `${JSON.stringify({ ...entry, id: named(entry.id), parentId: named(entry.parentId) })}\n`).join(''))
    }
    return {}
  }
  if (mode === 'show') return show(settings.chatId!)
  if (mode === 'send') return send(settings.chatId!, settings.cloud!)
  if (mode === 'bring') return bring(settings.bring!)
  if (mode === 'drop') return { dropped: await dropMove(host(), settings.move!) }
  // The parent waits for this line and kills from here on
  console.log('ready')
  const before = await takenChat(host(), settings.move!)
  const taken = await takeChat(host(), settings.move!, settings.pack!)
  const { startedBy } = manager.sessions.get(taken.chatId)!
  return { before: before !== null, taken, chats: manager.getSessions(workspace.id).map(session => session.id), startedBy, ...await show(taken.chatId) }
}

console.log(JSON.stringify(await run()))
process.exit(0)
