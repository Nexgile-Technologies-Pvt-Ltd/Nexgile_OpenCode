/**
 * The connector for tools of MCP servers (GTW-6), over Streamable HTTP and in both versions of the protocol.
 *
 * A package names one tool and the digest of what was approved: its name, its description and both schemas. Before a call the server's list
 * is looked at, and a tool that is not the approved one any more is refused. (docs/agents/mcp.md)
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { sizeOf } from '@nexgile/agent-spec/expr'
import type { ReadTool } from '@nexgile/agent-spec/mcp'
import { KeySentAsSchema, ToolCallSchema } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import type { JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { LARGE_BYTES, roomForLarge } from '../../engine/large.ts'
import type { Fetch } from '../../http/index.ts'
import { cleanedValue, secretCleaner, withoutSecrets } from '../../secrets/without.ts'
import { checkWay, cleaned, readable } from '../access.ts'
import { Deadline } from '../deadline.ts'
import { CallFailure, mayWriteAgain, outcomeOf } from '../failure.ts'
import { numbersFor } from '../numbers.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { McpClient } from './client.ts'
import { valueOf } from './result.ts'
import { mcpSettingsProblem, McpSettingsSchema } from './settings.ts'

export interface McpConnection {
  /** `McpSettingsSchema`. */
  settings: JsonObject
  /** What the server signs in with; null when it needs nothing. For a person, this person's own access token. */
  secret: string | null
  /** For a person: another token, after the server did not accept this one. */
  renew?(): Promise<string>
}

export interface McpConnectorOptions {
  /**
   * The settings and the secret of a connection of an area, or null when there is none. With a person, the secret is this person's own. It is
   * asked at each call, so a changed secret or address works at once.
   */
  connectionOf(areaId: string, connection: string, forPerson: string | null): Promise<McpConnection | null>
  /** The digests that owners have confirmed in place of a pinned one (`confirmedToolDigests` of the store). */
  confirmed?(about: { areaId: string; connection: string; tool: string; digest: string }): Promise<readonly string[]>
  /** A tool is not the approved one: what the server offers under its name now (`ToolWatch.sawAtCall`). The call is refused, whatever becomes of this. */
  changed?(about: { areaId: string; connection: string; tool: string; seen: ReadTool[] }): Promise<void>
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch?: Fetch
  now?: () => Date
}

export type McpLook = { ok: true; at: string; tools: ReadTool[] } | { ok: false; kind: 'refused' | 'not_sent' | 'not_known'; code: string; message: string }

export interface McpConnector extends ToolConnector {
  /** All tools of a server as they are now, for the page of a person who chooses or confirms one. */
  look(areaId: string, connection: string, signal?: AbortSignal): Promise<McpLook>
  /** Ends the sessions with the servers. */
  close(): Promise<void>
}

/** The first try and two more. */
const TRIES = 3
const WAIT_MS = 150
/** Longer than this nobody waits for a server that asks to come back later. */
const MOST_WAIT_MS = 5_000
/** Before a read, a look at the tools is good for this long. Before a write there is always a new one. */
const LOOK_HOLDS_MS = 60_000
const LOOK_WITHIN_MS = 60_000
/** A server that nobody has called for this long is forgotten, and its session ended. */
const IDLE_MS = 10 * 60_000

/** An action also says where the server gets the key. */
const OperationSchema = z.strictObject({ ...ToolCallSchema.shape, key_sent_as: KeySentAsSchema.optional() })
type Operation = z.infer<typeof OperationSchema>

function operationOf(operation: JsonObject): Operation {
  const result = OperationSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no call of a tool: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

interface Server {
  client: McpClient
  secret: string | null
  renew: (() => Promise<string>) | null
  system: string
  usedAt: number
  /** The approved tools that the last looks have found, and when. */
  seen: Map<string, { tool: ReadTool; at: number }>
}

/** What a server says about its tools is kept for people to read. The digest stays that of what it sent; without one, nothing of it is kept. */
function withoutSecretIn(tools: ReadTool[], secret: string | null): ReadTool[] {
  if (secret === null) return tools
  const words = secretCleaner([secret])
  return tools.map((tool) => (tool.digest === null ? tool : { ...tool, definition: cleanedValue({ ...tool.definition }, words) as unknown as ReadTool['definition'] }))
}

export function createMcpConnector({ connectionOf, confirmed, changed, fetch = globalThis.fetch, now = () => new Date() }: McpConnectorOptions): McpConnector {
  const servers = new Map<string, Server>()

  async function serverOf(areaId: string, name: string, forPerson: string | null): Promise<Server> {
    const connection = await readable(name, connectionOf(areaId, name, forPerson))
    if (!connection) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    const problem = mcpSettingsProblem(connection.settings)
    if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    const settings = McpSettingsSchema.parse(connection.settings)
    checkWay(typeof settings.sign_in === 'object' && 'person' in settings.sign_in, forPerson, `the server "${name}"`)
    const at = performance.now()
    forgetIdle(at)
    // Two persons never share a session. With another secret or address it is another server, and the one before ends when it is idle: a
    // call that is on its way there must not lose its session.
    const key = createHash('sha256').update(JSON.stringify([areaId, name, forPerson, settings, connection.secret])).digest('hex')
    const known = servers.get(key)
    if (known) {
      known.usedAt = at
      known.renew = connection.renew ?? null
      return known
    }
    const system = `the server "${name}"`
    const server: Server = { client: new McpClient({ fetch, settings, secret: connection.secret, system }), secret: connection.secret, renew: connection.renew ?? null, system, usedAt: at, seen: new Map() }
    servers.set(key, server)
    return server
  }

  function forgetIdle(at: number): void {
    for (const [key, server] of servers) {
      if (at - server.usedAt < IDLE_MS) continue
      servers.delete(key)
      void server.client.end()
    }
  }

  /** The tool as it was approved, or a refusal. */
  async function approved({ client, seen, system, secret }: Server, { areaId, connection }: Pick<ToolCall, 'areaId' | 'connection'>, { tool: name, digest }: Operation, signal: AbortSignal, { isNew }: { isNew: boolean }): Promise<ReadTool> {
    // another package can pin another version of the same tool
    const key = JSON.stringify([name, digest])
    const last = seen.get(key)
    if (!isNew && last && performance.now() - last.at < LOOK_HOLDS_MS) return last.tool
    seen.delete(key)
    const at = performance.now()
    const found = (await client.list(signal, { until: name })).filter(({ definition }) => definition.name === name)
    const { tool, refusal } = await chosen(found, name, digest, system, async () => (confirmed ? readable(connection, confirmed({ areaId, connection, tool: name, digest })) : []))
    if (refusal) {
      await changed?.({ areaId, connection, tool: name, seen: withoutSecretIn(found, secret) }).catch(() => {})
      throw refusal
    }
    seen.set(key, { tool, at })
    return tool
  }

  async function run(way: 'read' | 'write', call: ToolCall, outer?: AbortSignal): Promise<ToolOutcome> {
    const operation = operationOf(call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const deadline = new Deadline(call.timeoutMs, outer)
    const { signal } = deadline
    let server: Server | null = null
    /** Whether a call of the tool has left. A look at the list of tools is none. */
    let hasLeft = false
    const system = `The server "${call.connection}"`
    const secrets: string[] = []
    const signedIn = async (): Promise<Server> => {
      const found = await deadline.within(serverOf(call.areaId, call.connection, call.forPerson))
      if (found.secret !== null) secrets.push(found.secret)
      return found
    }
    let isRenewed = false
    const clean = (outcome: ToolOutcome): Promise<ToolOutcome> => cleaned(outcome, secrets)
    try {
      signal.throwIfAborted()
      server = await signedIn()
      const { input, headers } = sentWith(operation, call)
      for (let attempt = 1; ; attempt++) {
        const at = now()
        try {
          const tool = await approved(server, call, operation, signal, { isNew: way === 'write' || attempt > 1 })
          const result = await server.client.call(tool, input, { signal, extra: headers, hasLeft: () => { hasLeft = true } })
          if (result.isError === true) throw new CallFailure('unusable', 'tool_error', `The tool "${operation.tool}" answered that it could not do this.`)
          const given = valueOf(result)
          if (sizeOf(given.value, LARGE_BYTES) >= LARGE_BYTES) roomForLarge()
          const turns = new Turns()
          const { value, notes } = numbersFor(schema, given.value)
          await turns.rest()
          return await clean({ kind: 'done', output: fitted(schema, value, server.system), at: at.toISOString(), version: null, more: false, notes: [...given.notes, ...notes] })
        } catch (error) {
          // what goes wrong before the tool is called says only that it was not called
          const failure = error instanceof CallFailure && !hasLeft && error.kind !== 'refused' ? new CallFailure('not_sent', error.code, error.message, error.mayPass, error.waitMs) : error
          if (server.renew && !isRenewed && failure instanceof CallFailure && failure.code === 'sign_in_needed') {
            // the server took nothing: a token that ended comes back as a new one, once
            isRenewed = true
            await deadline.within(readable(call.connection, server.renew()))
            server = await signedIn()
            hasLeft = false
            continue
          }
          const mayTryAgain = failure instanceof CallFailure && failure.mayPass && attempt < TRIES && (way === 'read' || !hasLeft || mayWriteAgain(failure, call.key !== null))
          if (!mayTryAgain) throw failure
          const wait = Math.max(WAIT_MS * attempt ** 2, failure.waitMs ?? 0)
          // when a write would come back too late, what is known of it now says more: nothing happened
          if (wait > MOST_WAIT_MS || (way === 'write' && wait > deadline.mayWaitMs)) throw failure
          // what goes wrong from now on, while the tools are looked at once more, does not make this open again
          if (failure.kind === 'refused') hasLeft = false
          await deadline.pause(wait)
        }
      }
    } catch (error) {
      if (error instanceof CallFailure) return await clean(outcomeOf(error, way))
      const over = deadline.outcomeOf(error, system, { hasLeft, call: way })
      if (over) return over
      throw error
    } finally {
      deadline.done()
    }
  }

  return {
    kind: 'mcp',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),
    async look(areaId, connection, outer) {
      const deadline = new Deadline(LOOK_WITHIN_MS, outer)
      let secret: string | null = null
      try {
        const server = await deadline.within(serverOf(areaId, connection, null))
        ;({ secret } = server)
        const at = now()
        return { ok: true, at: at.toISOString(), tools: withoutSecretIn(await server.client.list(deadline.signal), secret) }
      } catch (error) {
        const outcome = error instanceof CallFailure ? outcomeOf(error, 'read') : deadline.outcomeOf(error, `The server "${connection}"`, { hasLeft: true, call: 'read' })
        if (!outcome || outcome.kind === 'done') throw error
        return { ok: false, ...outcome, message: withoutSecrets(outcome.message, secret === null ? [] : [secret]) }
      } finally {
        deadline.done()
      }
    },
    async close() {
      const open = [...servers.values()]
      servers.clear()
      await Promise.all(open.map(({ client }) => client.end()))
    },
  }
}

/** The one of these tools that may be called, or why none of them may. */
async function chosen(found: readonly ReadTool[], name: string, digest: string, system: string, confirmed: () => Promise<readonly string[]>): Promise<{ tool: ReadTool; refusal: null } | { tool: null; refusal: CallFailure }> {
  const refused = (code: string, message: string) => ({ tool: null, refusal: new CallFailure('refused', code, message) })
  const [tool] = found
  if (!tool) return refused('no_tool', `The server does not offer the tool "${name}" any more.`)
  if (found.some((other) => other.digest !== tool.digest)) return refused('tool_twice', `The server offers two different tools with the name "${name}", so it is not clear which one would be called.`)
  const isApproved = tool.digest === digest || (tool.digest !== null && (await confirmed()).includes(tool.digest))
  if (!isApproved) return refused('tool_changed', `The tool "${name}" is not the one that was approved: ${system} has changed its description or what it takes and gives. Its owner has to confirm the new one.`)
  if (tool.problem !== null) return refused('tool_unusable', `The tool "${name}" cannot be used. ${tool.problem}`)
  return { tool, refusal: null }
}

/** The input with the key at the place that the package names. */
function sentWith({ key_sent_as: place }: Operation, { input, key }: Pick<ToolCall, 'input' | 'key'>): { input: JsonObject; headers: Record<string, string> } {
  if (key === null || place === undefined || place === 'none') return { input, headers: {} }
  return 'header' in place ? { input, headers: { [place.header.toLowerCase()]: key } } : { input: { ...input, [place.field]: key }, headers: {} }
}
