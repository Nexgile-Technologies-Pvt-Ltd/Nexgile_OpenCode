/** The MCP servers that a person entered in their editor. They go to the engine with the chat, which holds the rules for them; here nothing of them is kept or logged. */
import type { EditorServer } from '@nexgile/shared/agent/editor'
import { clean } from '../screen/text'
import { RPC_ERROR, RpcError } from './json-rpc'

const wrong = (message: string): RpcError => new RpcError(RPC_ERROR.invalidParams, message)
const isWord = (value: unknown): value is string => typeof value === 'string'

/** `[{ name, value }]`, as the protocol writes an environment and headers. */
function pairs(value: unknown, where: string): Record<string, string> {
  if (value === undefined || value === null) return {}
  if (!Array.isArray(value)) throw wrong(`"${where}" is a list.`)
  return Object.fromEntries(value.map((one: { name?: unknown; value?: unknown } | null) => {
    if (!isWord(one?.name) || !isWord(one.value)) throw wrong(`An entry of "${where}" has a name and a value.`)
    return [one.name, one.value]
  }))
}

export interface Brought {
  servers: EditorServer[]
  /** What the person should know about those that cannot be used */
  remarks: string[]
}

export function serversOf(value: unknown): Brought {
  if (value === undefined || value === null) return { servers: [], remarks: [] }
  if (!Array.isArray(value)) throw wrong('"mcpServers" is a list.')
  const servers: EditorServer[] = []
  const remarks: string[] = []
  for (const one of value as Array<Record<string, unknown> | null>) {
    const name = isWord(one?.name) ? clean(one.name).trim().slice(0, 200) : ''
    if (!one || !name) throw wrong('A server of "mcpServers" has a name.')
    if (isWord(one.command) && one.command) {
      const args = one.args ?? []
      if (!Array.isArray(args) || !args.every(isWord)) throw wrong(`The "args" of the server "${name}" are a list of words.`)
      servers.push({ name, command: one.command, args, env: pairs(one.env, 'env') })
    } else if (isWord(one.url) && one.type !== 'sse') {
      if (!/^https?:$/.test(URL.parse(one.url)?.protocol ?? '')) throw wrong(`The server "${name}" has no address of the web.`)
      servers.push({ name, url: one.url, headers: pairs(one.headers, 'headers') })
      // The agent says that it does not speak this way. An editor that sends one all the same gets its chat, and its person a word about it
    } else if (one.type === 'sse') remarks.push(`The server "${name}" of your editor is not used here: it speaks the older way of MCP (SSE). Ask its maker for the address for "streamable HTTP".`)
    else throw wrong(`The server "${name}" has neither a command nor an address.`)
  }
  return { servers, remarks }
}
