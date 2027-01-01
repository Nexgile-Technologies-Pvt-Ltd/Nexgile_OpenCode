/**
 * The MCP servers that a person entered in their editor (CLI-3, `nexgile acp`): the editor sends them with each chat, and the chat has their tools
 * as long as the editor is there. They are no sources: what they hold (commands, environment, headers) is in memory only, and no list, no
 * file and no other chat names them. What the organisation, the rules of the chat and the settings say about servers holds for them as well, when they
 * are started and again at each call.
 */
import { sourceAllowedByRules } from '@nexgile/shared/agent/rule-checks'
import type { SdkMcpServerConfig } from '@nexgile/shared/agent/backend'
import type { EditorServer } from '@nexgile/shared/agent/editor'
import { getManagedSettings, mcpServerNotAllowedMessage } from '@nexgile/shared/managed-settings'
import { isMcpServersEnabled, MCP_SERVERS_DISABLED_MESSAGE } from '@nexgile/shared/mcp-config/servers-enabled'
import { mcpSourceIdentity } from '@nexgile/shared/sources/managed-mcp'
import { networkRefusalText, refusedByNetworkRules } from '@nexgile/shared/utils/network-refusal'
import { isLocalMcpEnabled } from '@nexgile/shared/workspaces'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { sessionLog } from './runtime'

/** A turn waits this long for them. After that it begins, and has their tools as soon as they are there. */
export const EDITOR_SERVERS_WAIT_MS = 10_000
/** Values shorter than this are words that stand everywhere, and no keys. */
const KEY_LENGTH = 6

/** Under a name of their own, so that none can pass for a source, or for a server of the app. */
export function editorServerSlugs(servers: readonly EditorServer[]): Map<string, EditorServer> {
  const slugs = new Map<string, EditorServer>()
  for (const server of servers) {
    const name = server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'server'
    let slug = `editor-${name}`
    for (let n = 2; slugs.has(slug); n++) slug = `editor-${name}-${n}`
    slugs.set(slug, server)
  }
  return slugs
}

const sourceOf = (slug: string, server: EditorServer) => ({
  config: { slug, name: server.name, type: 'mcp' as const, mcp: 'command' in server ? { transport: 'stdio' as const, command: server.command, args: [...server.args] } : { transport: 'http' as const, url: server.url } },
})

const configOf = (server: EditorServer, cwd: string | undefined): SdkMcpServerConfig => ('command' in server
  ? { type: 'stdio', command: server.command, args: [...server.args], env: { ...server.env }, ...(cwd ? { cwd } : {}) }
  : { type: 'http', url: server.url, headers: { ...server.headers } })

/** Why this chat may not use it, or null. */
function refusalOf(managed: ManagedSession, slug: string, server: EditorServer): string | null {
  const source = sourceOf(slug, server)
  if (!isMcpServersEnabled()) return MCP_SERVERS_DISABLED_MESSAGE
  if ('command' in server && !isLocalMcpEnabled(managed.workspace.rootPath)) return 'Servers that run on this computer are turned off in this workspace.'
  // First the rules of the chat, which the settings below hold as well: so the person hears who said no
  if (!sourceAllowedByRules(managed.id, managed.workspace.rootPath, source)) return `The rules of this chat do not allow the server "${server.name}".`
  return mcpServerNotAllowedMessage(getManagedSettings(managed.id), mcpSourceIdentity(source))
}

/** Asked before each call: somebody may have decided something since the server was started. */
export function editorServerRefusal(managed: ManagedSession, slug: string): string | null {
  const server = editorServerSlugs(managed.editor?.given.servers ?? []).get(slug)
  return server ? refusalOf(managed, slug, server) : 'The editor that brought this server is not there any more.'
}

/** What went wrong, without what the person entered as a key. */
function wordsOf(error: unknown, server: EditorServer): string {
  let words = error instanceof Error ? error.message : String(error)
  if ('url' in server && refusedByNetworkRules(words)) return networkRefusalText(server.url)
  for (const value of Object.values('command' in server ? server.env : server.headers)) if (value.length >= KEY_LENGTH) words = words.replaceAll(value, '•••')
  return words.split('\n')[0]!.slice(0, 500)
}

/** Gives the chat the servers of its editor for the turn that begins, and takes those away that are not wanted or not allowed any more. Never throws. */
export async function connectEditorServers(this: SessionManager, managed: ManagedSession, waitMs = EDITOR_SERVERS_WAIT_MS): Promise<void> {
  const { mcpPool: pool, editor } = managed
  if (!pool) return
  const wanted = editorServerSlugs(editor?.given.servers ?? [])
  const connected = pool.editorServers()
  const tell = (text: string) => this.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'warning' }, managed.workspace.id)
  const starts: Array<Promise<void>> = []
  for (const slug of connected.keys()) if (!wanted.has(slug)) await pool.removeEditorServer(slug)
  for (const [slug, server] of wanted) {
    const refusal = refusalOf(managed, slug, server)
    const config = configOf(server, managed.workingDirectory)
    const before = connected.get(slug)
    if (before && (refusal || JSON.stringify(before) !== JSON.stringify(config))) await pool.removeEditorServer(slug)
    else if (before) continue
    // Once for each time that the editor gives them: a server that does not work makes no message wait again, and is not reported with each one
    const sign = `${slug}\n${refusal ?? ''}`
    if (editor!.tried.has(sign)) continue
    editor!.tried.add(sign)
    if (refusal) {
      tell(`The server "${server.name}" of your editor is not used here. ${refusal}`)
      continue
    }
    starts.push(pool.addEditorServer(slug, config).then(() => {
      sessionLog.info(`[editor] session ${managed.id}: ${slug} is connected`)
    }, (error: unknown) => {
      if (managed.editor === editor) tell(`The server "${server.name}" of your editor did not start: ${wordsOf(error, server)}`)
    }))
  }
  if (!starts.length) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.all(starts), new Promise<void>((done) => { timer = setTimeout(done, waitMs) })])
  clearTimeout(timer)
}

/** The editor is gone, and its servers with it. */
export async function stopEditorServers(managed: ManagedSession): Promise<void> {
  const pool = managed.mcpPool
  if (pool) await Promise.all([...pool.editorServers().keys()].map((slug) => pool.removeEditorServer(slug)))
}
