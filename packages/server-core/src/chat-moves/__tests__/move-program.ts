/**
 * One side of a move as a program of its own, with the real SessionManager and its own settings folder, so that a test can
 * kill it. `bun move-program.ts make|pack|take|look <settings of the program as JSON>`; the last line it prints is the answer.
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StoredMessage } from '@nexgile/core/types'
import { storedToMessage } from '@nexgile/core/types'
import type { KeyDecision } from '@nexgile/shared/chat-moves/types'
import { generateSessionId } from '@nexgile/shared/sessions'
import { getWorkspaces } from '@nexgile/shared/config'
import { createWorkspaceAtPath } from '@nexgile/shared/workspaces'
import { SessionManager } from '../../sessions/SessionManager'
import { gitSays } from '../git-call'
import { packMove, lookAtMove } from '../send'
import { dropMove, takeChat, takenChat, type TakeHost } from '../take'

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

const has = async (commits: string[], checkout: string | null | undefined) => {
  const found: string[] = []
  if (checkout) for (const sha of commits) if (await gitSays(checkout, ['cat-file', '-e', `${sha}^{commit}`])) found.push(sha)
  return found
}

const host = (): TakeHost => ({
  journal: join(settings.base, 'journal'), parent: join(settings.base, 'folders'), system: 'linux', side: 'cloud', name: 'Shop', other: { side: 'computer' }, now: () => Date.now(),
  checkoutOf: async () => settings.checkout ?? null,
  sources: async () => new Set(settings.sources ?? []),
  chats: {
    newId: () => generateSessionId(workspace.rootPath),
    has: id => manager.hasMovedChat(id),
    make: chat => manager.makeMovedChat(workspace.id, chat, 'person-1'),
    remove: id => manager.deleteSession(id),
  },
})

async function run(): Promise<unknown> {
  if (mode === 'make') {
    const session = await manager.createSession(workspace.id, { name: 'Why is the total wrong?', workingDirectory: settings.folder })
    const managed = manager.sessions.get(session.id)!
    const folder = manager.getSessionPath(session.id)!
    mkdirSync(join(folder, 'attachments'), { recursive: true })
    for (let i = 0; i < 5; i++) writeFileSync(join(folder, 'attachments', `file ${i}.txt`), `attachment ${i}\n`)
    writeFileSync(join(folder, 'plans', 'plan.md'), `# Plan\nChange ${settings.folder}/src/total.ts\n`)
    managed.messages = JSON.parse(JSON.stringify(settings.messages ?? []).replaceAll('<folder>', settings.folder ?? '').replaceAll('<chat>', folder)).map(storedToMessage)
    manager.persistSession(managed)
    await manager.flushSession(session.id)
    return { chatId: session.id, folder }
  }
  if (mode === 'look') return lookAtMove((await manager.chatToMove(settings.chatId!, workspace.id))!)
  if (mode === 'pack') {
    const chat = (await manager.chatToMove(settings.chatId!, workspace.id))!
    const { bytes, pack } = await packMove(chat, {
      id: settings.move!, path: settings.pack!, from: { side: 'computer', system: 'linux' }, answers: settings.answers ?? {},
      ask: folders => Promise.all(folders.map(folder => has(folder.commits, settings.checkout))),
    })
    return { bytes, folders: pack.folders.length }
  }
  if (mode === 'drop') return { dropped: await dropMove(host(), settings.move!) }
  // The parent waits for this line and kills from here on
  console.log('ready')
  const before = await takenChat(host(), settings.move!)
  const taken = await takeChat(host(), settings.move!, settings.pack!)
  const managed = manager.sessions.get(taken.chatId)!
  await manager.ensureMessagesLoaded(managed)
  return { before: before !== null, taken, chats: manager.getSessions(workspace.id).map(session => session.id), messages: managed.messages, moves: managed.moves, startedBy: managed.startedBy, workingDirectory: managed.workingDirectory, folder: manager.getSessionPath(taken.chatId) }
}

console.log(JSON.stringify(await run()))
process.exit(0)
