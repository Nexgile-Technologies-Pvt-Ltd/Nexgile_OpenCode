/** An editor and `nexgile acp` in one process, with a made-up engine behind them that answers as the real one does. */
import { AcpAgent } from '../../../src/acp/agent'
import { Peer } from '../../../src/acp/json-rpc'
import { Talk, type Wishes } from '../../../src/talk/talk'
import { MadeUpEngine } from '../engine'
import { MadeUpEditor, type EditorOptions } from './editor'

export interface Joined {
  engine: MadeUpEngine
  editor: MadeUpEditor
  agent: AcpAgent
  peer: Peer
  /** What went to the error output */
  log: string[]
}

export interface JoinOptions extends EditorOptions {
  engine?: MadeUpEngine
  wishes?: Wishes
  env?: Record<string, string>
  isTrusting?: boolean
  folderOf?: (path: string) => string
  openPage?: (url: string) => Promise<void>
  signIn?: (slug: string) => Promise<void>
}

/** What the real engine says when it gets a message, is stopped, or gets another mode. */
export function lively(engine: MadeUpEngine): MadeUpEngine {
  let n = 0
  engine.answers.sendMessage = async (id: string, text: string, _files: unknown, stored: unknown, options: { optimisticMessageId?: string; sentAs?: string }) => {
    engine.say({ type: 'user_message', message: { id: `said-${++n}`, role: 'user', content: text, timestamp: Date.now(), sentAs: options.sentAs, ...(stored ? { attachments: stored } : {}) }, status: 'processing', optimisticMessageId: options.optimisticMessageId }, id)
  }
  engine.answers.cancelProcessing = async (id: string) => { engine.say({ type: 'interrupted' }, id) }
  engine.answers.sessionCommand = async (id: string, command: { type: string; mode?: string; level?: string; name?: string }) => {
    if (command.type === 'setPermissionMode') engine.say({ type: 'permission_mode_changed', permissionMode: command.mode }, id)
    if (command.type === 'setThinkingLevel') engine.say({ type: 'session_thinking_level_changed', sessionId: id, thinkingLevel: command.level }, id)
    return command.type === 'editorCommand' ? [] : undefined
  }
  engine.answers.storeAttachment = async (_id: string, file: { name: string }) => ({ id: file.name, name: file.name, storedPath: `/kept/${file.name}` })
  engine.answers.getTurnReview = async () => ({ files: [] })
  return engine
}

export function join({ engine = lively(new MadeUpEngine()), wishes = {}, env = {}, isTrusting = false, folderOf = (path) => path, openPage = async () => {}, signIn = async () => {}, ...editing }: JoinOptions = {}): Joined {
  const editor = new MadeUpEditor(editing)
  const log: string[] = []
  // As over a pipe: each message is a line, and nobody has it in the same moment
  const peer = new Peer({ send: (message) => { const line = JSON.stringify(message); setTimeout(() => editor.receive(line), 0) }, onError: (message) => log.push(message) })
  editor.send = (line) => { setTimeout(() => peer.receive(line), 0) }
  const agent = new AcpAgent(peer, {
    engine: engine.connection, version: '1.0.0-test', folderOf,
    talk: (folder, options) => new Talk({
      engine: engine.connection, folder, ...options, workspaceId: async () => 'workspace', branch: () => 'main', env, wishes, isTrusting,
      history: { entries: [], add: () => {} }, openPage, signIn: (slug) => signIn(slug), signInCode: async () => true,
    }),
    doctor: async () => [[{ text: 'ok      nexgile' }]],
  })
  return { engine, editor, agent, peer, log }
}

/** Until it is so; the words of what was waited for stand in the failure. */
export async function until(what: string, isSo: () => unknown, ms = 15_000): Promise<void> {
  for (const end = Date.now() + ms; !isSo();) {
    if (Date.now() > end) throw new Error(`It did not come to this: ${what}`)
    await Bun.sleep(5)
  }
}
