/**
 * The connector for MCP servers (GTW-6), over Streamable HTTP and in both versions of the protocol: their tools, texts and prompts.
 *
 * A package names one tool and the digest of what was approved: its name, its description and both schemas. Before a call the server's list
 * is looked at, and a tool that is not the approved one any more is refused. A prompt is held to its text in the same way, and a text is read
 * by its address. (docs/agents/mcp.md)
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { askedWith, type PromptAsk, promptKey, type ReadPrompt, type ReadResource, type ReadTool } from '@nexgile/agent-spec/mcp'
import { type DataSchema, KeyPlaceSchema, PromptReadCallSchema, ResourceReadCallSchema, ToolCallSchema } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import { type CameAlong, type FoundDocument, isHeaderValue, type Json, type JsonObject, type ToolCall, type ToolConnector, type ToolOutcome } from '../../contracts/index.ts'
import { roomFor } from '../../engine/large.ts'
import type { Fetch } from '../../http/index.ts'
import type { OldSecret } from '../../secrets/index.ts'
import { cleanedValue, secretCleaner, withoutSecrets } from '../../secrets/without.ts'
import { checkWay, cleaned, readable } from '../access.ts'
import { Deadline } from '../deadline.ts'
import { CallFailure, mayWriteAgain, outcomeOf, SIGN_IN_NEEDED } from '../failure.ts'
import { numbersFor } from '../numbers.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { Tokens } from '../http/tokens.ts'
import type { Signer } from '../token-service.ts'
import { WhichFirst } from '../which-first.ts'
import { type CallOptions, McpClient, type ServerAbout } from './client.ts'
import { AsksBack, SignInNeeded } from './failures.ts'
import { wantedFiles } from './files.ts'
import { valueOf } from './result.ts'
import { withNumber } from '../settings.ts'
import { type McpSettings, mcpSettingsProblem, McpSettingsSchema } from './settings.ts'
import type { Challenge } from './sign-in/challenge.ts'
import { testMcp } from './test.ts'
import { addressOf, askOf, filledPrompt, pinnedPrompt, type SeenPrompt, textOf } from './texts.ts'

export interface McpConnection {
  /** `McpSettingsSchema`. */
  settings: JsonObject
  /** What the server signs in with; null when it needs nothing. For a person, this person's own access token; for the program itself, the secret of its client. */
  secret: string | null
  /** For a person: another token, after the server did not accept this one. */
  renew?(): Promise<string>
  /** The one before `secret`, which an administrator lets go on for a while. It is tried when the server refuses the new one. */
  old?: OldSecret | null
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
  changed?(about: { areaId: string; connection: string; tool: string; seen: SeenTool[] }): Promise<void>
  /** Whether people of this area answer what a server asks back, and whether it takes texts and prompts. Off, a server is told that nobody answers. */
  isNew?(areaId: string): boolean
  /** With what the program shows that a client is its own. */
  sign?: Signer
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch?: Fetch
  now?: () => Date
}

/** A tool, or a prompt that stands beside the tools under a name of its own (`promptKey`). */
export interface SeenTool {
  definition: ReadTool['definition']
  digest: string | null
  problem: string | null
}
/** `challenge`: the server wants a sign-in, and this is what it says about it. */
type NoLook = { ok: false; kind: 'refused' | 'not_sent' | 'not_known'; code: string; message: string; challenge?: Challenge }
export type McpLook = { ok: true; at: string; tools: SeenTool[] } | NoLook

/** Everything that a server offers, for whoever adds it. */
export interface McpOffer {
  about: ServerAbout
  /** The program has signed in for itself, and so long the token holds, in seconds. Null: it has none. */
  tokenHoldsS: number | null
  tools: ReadTool[]
  texts: ReadResource[]
  prompts: ReadPrompt[]
}

export interface McpConnector extends ToolConnector {
  test: ToolConnector['test'] & {}
  /** All tools of a server as they are now, for the page of a person who chooses or confirms one, and those of its prompts that are asked for. */
  look(areaId: string, connection: string, signal?: AbortSignal, prompts?: readonly PromptAsk[]): Promise<McpLook>
  /** What a server offers with settings that nobody has saved yet. The session with it ends here. */
  survey(connection: Pick<McpConnection, 'settings' | 'secret'>, signal?: AbortSignal): Promise<({ ok: true } & McpOffer) | NoLook>
  /** One prompt as it is now, with the digest that a package pins. */
  prompt(connection: Pick<McpConnection, 'settings' | 'secret'>, ask: PromptAsk, signal?: AbortSignal): Promise<{ ok: true; prompt: SeenPrompt } | NoLook>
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
const ToolSchema = z.strictObject({ ...ToolCallSchema.shape, key_sent_as: KeyPlaceSchema.optional() })
type ToolOperation = z.infer<typeof ToolSchema>
type Operation = ToolOperation | z.infer<typeof ResourceReadCallSchema> | z.infer<typeof PromptReadCallSchema>

function operationOf(way: 'read' | 'write', operation: JsonObject): Operation {
  const result = (way === 'write' || 'tool' in operation ? ToolSchema : 'resource' in operation ? ResourceReadCallSchema : PromptReadCallSchema).safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no call of a tool: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

interface Server {
  client: McpClient
  settings: McpSettings
  /** What it signs in with, and what must not stand in an answer. */
  secrets: string[]
  renew: (() => Promise<string>) | null
  /** Where two secrets may hold: from now on the other one goes first. */
  turn: (() => void) | null
  system: string
  usedAt: number
  /** The approved tools that the last looks have found, and when. */
  seen: Map<string, { tool: ReadTool; at: number }>
  prompts: Map<string, { prompt: ReadPrompt; at: number }>
}

/** What a server says about its tools is kept for people to read. The digest stays that of what it sent; without one, nothing of it is kept. */
function withoutSecretIn<T extends SeenTool>(tools: T[], secrets: readonly string[]): T[] {
  if (secrets.length === 0) return tools
  const words = secretCleaner(secrets)
  return tools.map((tool) => (tool.digest === null ? tool : { ...tool, definition: cleanedValue({ ...tool.definition }, words) as unknown as ReadTool['definition'] }))
}

export function createMcpConnector(options: McpConnectorOptions): McpConnector {
  const { connectionOf, confirmed, changed, isNew: isNewIn = () => false, sign, fetch = globalThis.fetch, now = () => new Date() } = options
  const servers = new Map<string, Server>()
  const tokens = new Tokens(fetch, now, sign)
  const whichFirst = new WhichFirst(now)

  /** What the server gets, and how it gets another one. A program that signs in for itself has a token for its secret. */
  async function signedIn(settings: McpSettings, { secret, renew }: Pick<McpConnection, 'secret' | 'renew'>, system: string): Promise<Pick<Server, 'secrets' | 'renew'> & { secret: string | null; endsAt: number | null }> {
    if (typeof settings.sign_in !== 'object' || !('oauth' in settings.sign_in)) return { secret, renew: renew ?? null, secrets: secret === null ? [] : [secret], endsAt: null }
    const client = { settings: settings.sign_in.oauth, secret, system }
    const { access: token, endsAt } = await tokens.of(client)
    return { endsAt, secret: token, renew: async () => (await tokens.of(client, token)).access, secrets: secret === null ? [token] : [token, secret] }
  }

  /** The same where two secrets may hold. `turn`: the server did not take this one, so the other one goes first. */
  async function signedInWithOne(settings: McpSettings, connection: McpConnection, name: string, system: string): Promise<Awaited<ReturnType<typeof signedIn>> & Pick<Server, 'turn'>> {
    const { old } = connection
    if (!old) return { ...(await signedIn(settings, connection, system)), turn: null }
    const key = WhichFirst.keyOf(name, connection.secret, old)
    const withOne = async (isOld: boolean) => ({ ...(await signedIn(settings, isOld ? { secret: old.value } : connection, system)), turn: () => whichFirst.refused(key, isOld ? 'old' : 'new', old) })
    const isOldFirst = whichFirst.isOld(key)
    try {
      return await withOne(isOldFirst)
    } catch (error) {
      // the service that gives the tokens refuses a secret before the server is asked
      if (!(error instanceof CallFailure) || error.code !== SIGN_IN_NEEDED) throw error
      whichFirst.refused(key, isOldFirst ? 'old' : 'new', old)
      return withOne(!isOldFirst)
    }
  }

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
    const system = `the server "${name}"`
    const { secret, renew, secrets, turn } = await signedInWithOne(settings, connection, name, system)
    const mayAsk = isNewIn(areaId)
    const key = createHash('sha256').update(JSON.stringify([areaId, name, forPerson, settings, secret, mayAsk])).digest('hex')
    const known = servers.get(key)
    if (known) {
      known.usedAt = at
      known.renew = renew
      known.turn = turn
      return known
    }
    const server: Server = { client: new McpClient({ fetch, settings, secret, system, mayAsk }), settings, secrets, renew, turn, system, usedAt: at, seen: new Map(), prompts: new Map() }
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
  async function approved({ client, seen, system, secrets }: Server, { areaId, connection }: Pick<ToolCall, 'areaId' | 'connection'>, { tool: name, digest }: ToolOperation, signal: AbortSignal, { isNew }: { isNew: boolean }): Promise<ReadTool> {
    // another package can pin another version of the same tool
    const key = JSON.stringify([name, digest])
    const last = seen.get(key)
    if (!isNew && last && performance.now() - last.at < LOOK_HOLDS_MS) return last.tool
    seen.delete(key)
    const at = performance.now()
    const found = (await client.list(signal, { until: name })).filter(({ definition }) => definition.name === name)
    const { tool, refusal } = await chosen(found, name, digest, system, async () => (confirmed ? readable(connection, confirmed({ areaId, connection, tool: name, digest })) : []))
    if (refusal) {
      await changed?.({ areaId, connection, tool: name, seen: withoutSecretIn(found, secrets) }).catch(() => {})
      throw refusal
    }
    seen.set(key, { tool, at })
    return tool
  }

  /** The approved prompt with the values of this call. What the server sees of them is a sign for each. */
  async function promptOf({ client, prompts, system, secrets }: Server, { areaId, connection, input, person }: ToolCall, operation: z.infer<typeof PromptReadCallSchema>, options: CallOptions, { isNew }: { isNew: boolean }): Promise<string> {
    const { prompt: name, digest } = operation
    const { ask, key, asked } = askOf(operation, Object.keys(input))
    const last = prompts.get(name)
    let listed = !isNew && last && performance.now() - last.at < LOOK_HOLDS_MS ? last.prompt : undefined
    if (!listed) {
      const at = performance.now()
      listed = (await client.prompts(options.signal)).find((one) => one.name === name)
      if (listed) prompts.set(name, { prompt: listed, at })
    }
    const seen = listed && (await pinnedPrompt(listed, ask, await client.prompt(name, asked, options)))
    const isApproved = seen !== undefined && seen.digest !== null && (seen.digest === digest || (confirmed !== undefined && (await readable(connection, confirmed({ areaId, connection, tool: key, digest }))).includes(seen.digest)))
    if (isApproved) return filledPrompt(seen, operation, ask, { input, person })
    // the next call looks at everything again
    prompts.delete(name)
    await changed?.({ areaId, connection, tool: key, seen: seen ? withoutSecretIn([besideTools(key, seen)], secrets) : [] }).catch(() => {})
    if (!seen) throw new CallFailure('refused', 'no_tool', `The server does not offer the prompt "${name}" any more.`)
    if (seen.problem !== null) throw new CallFailure('refused', 'tool_unusable', `The prompt "${name}" cannot be used. ${seen.problem}`)
    throw new CallFailure('refused', 'tool_changed', `The prompt "${name}" is not the one that was approved: ${system} has changed its text or its values. Its owner has to confirm the new one.`)
  }

  /** Does it once, and gives what came back. */
  async function done(server: Server, call: ToolCall, operation: Operation, options: CallOptions & { signal: AbortSignal; hasLeft(): void }, again: { isNew: boolean }, schema: DataSchema | null): Promise<{ value: Json; notes: string[]; documents?: FoundDocument[]; files?: CameAlong[] }> {
    const { client, system } = server
    if ('resource' in operation) {
      const address = addressOf(operation.resource, call.input)
      return textOf(await client.resource(address, options), address, system, schema)
    }
    if ('prompt' in operation) return { value: { text: await promptOf(server, call, operation, options, again) }, notes: [] }
    const { input, headers } = sentWith(operation, call)
    const tool = await approved(server, call, operation, options.signal, again)
    const result = await client.call(tool, input, { ...options, extra: { ...options.extra, ...headers } })
    if (result.isError === true) throw new CallFailure('unusable', 'tool_error', `The tool "${operation.tool}" answered that it could not do this.`)
    return valueOf(result, schema, system)
  }

  async function run(way: 'read' | 'write', call: ToolCall, outer?: AbortSignal): Promise<ToolOutcome> {
    const operation = operationOf(way, call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const deadline = new Deadline(call.timeoutMs, outer, call.heldMs)
    const { signal } = deadline
    let server: Server | null = null
    /** Whether a call of the tool has left. A look at the list of tools is none. */
    let hasLeft = false
    const system = `The server "${call.connection}"`
    const secrets: string[] = []
    const opened = async (): Promise<Server> => {
      const found = await deadline.within(serverOf(call.areaId, call.connection, call.forPerson))
      secrets.push(...found.secrets)
      return found
    }
    let isRenewed = false
    let isOther = false
    const clean = (outcome: ToolOutcome): Promise<ToolOutcome> => cleaned(outcome, secrets)
    try {
      signal.throwIfAborted()
      server = await opened()
      for (let attempt = 1; ; attempt++) {
        const at = now()
        try {
          const given = await done(server, call, operation, { signal, extra: { ...Object.fromEntries(withNumber(new Headers(), server.settings.number_header, call)), ...passedOn(server.settings, call) }, rounds: call.answers, isAskedAnew: call.isAskedAnew, hasFiles: wantedFiles(schema) !== null, hasLeft: () => { hasLeft = true } }, { isNew: way === 'write' || attempt > 1 }, schema)
          roomFor(given.value)
          const turns = new Turns()
          const { value, notes } = numbersFor(schema, given.value)
          await turns.rest()
          return await clean({ kind: 'done', output: fitted(schema, value, server.system, notes), at: at.toISOString(), version: null, more: false, notes: [...given.notes, ...notes], ...(given.documents && { documents: given.documents }), ...(given.files && given.files.length > 0 && { files: given.files }) })
        } catch (error) {
          // what goes wrong before the tool is called says only that it was not called
          const failure = error instanceof CallFailure && !hasLeft && error.kind !== 'refused' ? new CallFailure('not_sent', error.code, error.message, error.mayPass, error.waitMs) : error
          if (server.renew && !isRenewed && failure instanceof CallFailure && failure.code === SIGN_IN_NEEDED) {
            // the server took nothing: a token that ended comes back as a new one, once
            isRenewed = true
            await deadline.within(readable(call.connection, server.renew()))
            server = await opened()
            hasLeft = false
            continue
          }
          if (server.turn && !isOther && failure instanceof CallFailure && failure.code === SIGN_IN_NEEDED) {
            isOther = true
            isRenewed = false
            server.turn()
            server = await opened()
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
      if (error instanceof AsksBack) {
        const outcome = await clean(outcomeOf(error, way))
        // its words go to a person, and its own text back to it: only the first ones are looked at here
        return outcome.kind === 'refused' || outcome.kind === 'not_known' ? { ...outcome, asks: { ...error.asked, requests: cleanedValue(error.asked.requests, secretCleaner(secrets)) as unknown as typeof error.asked.requests } } : outcome
      }
      if (error instanceof CallFailure) return await clean(outcomeOf(error, way))
      const over = deadline.outcomeOf(error, system, { hasLeft, call: way })
      if (over) return over
      throw error
    } finally {
      deadline.done()
    }
  }

  /** A client for one look, with settings that may be those of nobody yet. */
  const once = <T>({ settings: given, secret }: Pick<McpConnection, 'settings' | 'secret'>, outer: AbortSignal | undefined, work: (client: McpClient, signal: AbortSignal, endsAt: number | null) => Promise<T>): Promise<T | NoLook> =>
    looking('The server', outer, async (signal, secrets, within) => {
      const problem = mcpSettingsProblem(given)
      if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `These settings are not right. ${problem}`)
      const settings = McpSettingsSchema.parse(given)
      if (typeof settings.sign_in === 'object' && 'person' in settings.sign_in && secret === null) throw new CallFailure('not_sent', 'needs_person', 'Each person uses this server with an account of their own, so only a person who has agreed can look at it.')
      if (secret !== null) secrets.push(secret)
      const signed = await within(signedIn(settings, { secret }, 'the server'))
      secrets.push(...signed.secrets)
      const client = new McpClient({ fetch, settings, secret: signed.secret, system: 'the server' })
      try {
        return await work(client, signal, signed.endsAt)
      } finally {
        await client.end()
      }
    })

  async function lookAt(server: Server, prompts: Parameters<McpConnector['look']>[3] & {}, signal: AbortSignal) {
    const at = now()
    const tools: SeenTool[] = await server.client.list(signal).catch(async (error: unknown) => {
      // a server of prompts alone does not know the question. One that says no for now has not lost its tools
      if (prompts.length === 0 || !(error instanceof CallFailure) || error.code !== 'server_refused' || (await server.client.about(signal)).offers.tools) throw error
      return []
    })
    const listed = prompts.length === 0 ? [] : await server.client.prompts(signal)
    for (const ask of prompts) {
      const prompt = listed.find(({ name }) => name === ask.name)
      if (prompt) tools.push(besideTools(promptKey(ask), await pinnedPrompt(prompt, ask, await server.client.prompt(ask.name, askedWith(ask.fixed, ask.open), { signal }))))
    }
    return { ok: true as const, at: at.toISOString(), tools: withoutSecretIn(tools, server.secrets) }
  }

  return {
    kind: 'mcp',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),
    look: (areaId, connection, outer, prompts = []) =>
      looking(`The server "${connection}"`, outer, async (signal, secrets, within) => {
        for (let isOther = false; ; isOther = true) {
          const server = await within(serverOf(areaId, connection, null))
          secrets.push(...server.secrets)
          try {
            return await lookAt(server, prompts, signal)
          } catch (error) {
            if (isOther || !server.turn || !(error instanceof CallFailure) || error.code !== SIGN_IN_NEEDED) throw error
            server.turn()
          }
        }
      }),
    // with a connector of its own, so that a token which others have got proves nothing
    test: (asked) => testMcp({ connectionOf, survey: createMcpConnector(options).survey, fetch }, asked),
    survey: (connection, outer) =>
      once(connection, outer, async (client, signal, endsAt) => {
        const about = await client.about(signal)
        const tokenHoldsS = endsAt === null ? null : Math.max(0, Math.round((endsAt - now().getTime()) / 1000))
        // a server that says nothing about it is asked for each
        const { offers } = about
        const isSilent = !offers.tools && !offers.resources && !offers.prompts
        const each = async <T>(isOffered: boolean, ask: () => Promise<T[]>): Promise<T[]> => {
          if (!isOffered && !isSilent) return []
          return ask().catch((error: unknown) => {
            if (!isOffered && error instanceof CallFailure && error.code === 'server_refused') return []
            throw error
          })
        }
        return { ok: true as const, about, tokenHoldsS, tools: await each(offers.tools, () => client.list(signal)), texts: await each(offers.resources, () => client.resources(signal)), prompts: await each(offers.prompts, () => client.prompts(signal)) }
      }),
    prompt: (connection, ask, outer) =>
      once(connection, outer, async (client, signal) => {
        const listed = (await client.prompts(signal)).find(({ name }) => name === ask.name)
        if (!listed) throw new CallFailure('refused', 'no_tool', `The server does not offer the prompt "${ask.name}".`)
        return { ok: true as const, prompt: await pinnedPrompt(listed, ask, await client.prompt(ask.name, askedWith(ask.fixed, ask.open), { signal })) }
      }),
    async close() {
      const open = [...servers.values()]
      servers.clear()
      await Promise.all(open.map(({ client }) => client.end()))
    },
  }
}

/** A look at a server for a person or for the watch. What goes wrong is an answer, without a secret in it. */
async function looking<T>(system: string, outer: AbortSignal | undefined, work: (signal: AbortSignal, secrets: string[], within: <V>(asked: Promise<V>) => Promise<V>) => Promise<T>): Promise<T | NoLook> {
  const deadline = new Deadline(LOOK_WITHIN_MS, outer)
  const secrets: string[] = []
  try {
    return await work(deadline.signal, secrets, (asked) => deadline.within(asked))
  } catch (error) {
    const outcome = error instanceof CallFailure ? outcomeOf(error, 'read') : deadline.outcomeOf(error, system, { hasLeft: true, call: 'read' })
    if (!outcome || outcome.kind === 'done') throw error
    const { kind, code, message } = outcome
    return { ok: false, kind, code, message: withoutSecrets(message, secrets), ...(error instanceof SignInNeeded && { challenge: error.challenge }) }
  } finally {
    deadline.done()
  }
}

/** A prompt in the form of a tool, under a name that no tool has. */
const besideTools = (key: string, { pinned: { description, values, fixed, parts }, title, digest, problem }: SeenPrompt): SeenTool => ({
  definition: { name: key, title, description, inputSchema: { values: values.map((value) => ({ ...value })), fixed: { ...fixed } }, outputSchema: { text: parts.map((part) => ({ ...part })) }, hints: {} },
  digest,
  problem,
})

/** The headers that the settings take from the start of the run. A value that is no header leaves nothing of itself in the call. */
function passedOn({ pass_on = [] }: McpSettings, { passOn = {} }: Pick<ToolCall, 'passOn'>): Record<string, string> {
  const given = new Map(Object.entries(passOn).map(([name, value]) => [name.toLowerCase(), value]))
  return Object.fromEntries(pass_on.flatMap((name) => {
    const value = given.get(name.toLowerCase())
    if (value === undefined) return []
    if (!isHeaderValue(value)) throw new CallFailure('not_sent', 'bad_input', `The header "${name}" from the start of this run has a sign in it that cannot be sent.`)
    return [[name.toLowerCase(), value] as const]
  }))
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
function sentWith({ key_sent_as: place }: ToolOperation, { input, key }: Pick<ToolCall, 'input' | 'key'>): { input: JsonObject; headers: Record<string, string> } {
  if (key === null || place === undefined || place === 'none') return { input, headers: {} }
  return 'header' in place ? { input, headers: { [place.header.toLowerCase()]: key } } : { input: { ...input, [place.field]: key }, headers: {} }
}
