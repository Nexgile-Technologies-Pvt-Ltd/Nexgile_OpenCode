/**
 * An MCP server whose tools keep the memory of an area (REM-2). The Runtime opens a service anew for each question, so what it has with a server, its
 * session and the list of its tools, is kept here for all of them.
 *
 * Each tool is the one that an administrator has seen when they joined it (`digest`). With another one nothing goes there: nobody knows what it does.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import type { ReadTool } from '@nexgile/agent-spec/mcp'
import type { Clock, Json, JsonObject } from '../../../contracts/index.ts'
import { isBusy } from '../../../contracts/index.ts'
import { CallFailure } from '../../../connectors/failure.ts'
import { McpClient, type ServerAbout } from '../../../connectors/mcp/client.ts'
import type { Fetch } from '../../../http/index.ts'
import { secretCleaner } from '../../../secrets/without.ts'
import { MOST_BYTES } from '../http.ts'
import { ServiceProblem } from '../service.ts'
import { answerOf, filled, type JoinedTool, type JoinValues, mostIn, uses } from './join.ts'

/** So long nobody asks for the list of tools again, unless one of them gives an error. */
const TOOLS_HOLD_MS = 5 * 60_000
/** So long an entry that was written here may be in no list, before it is taken as one that is not there. */
const SHOWS_WITHIN_MS = 60_000
/** In a trial nobody waits longer than the check does. */
const SHOWS_IN_TRIAL_MS = 10_000
const LIST_HOLDS_MS = 2_000
const MOST_LISTS = 32
const MOST_SERVERS = 50
const MOST_KNOWN = 10_000
const MOST_SAID = 300

export interface ServerPlace {
  address: string
  /** The header that has the key. Left out: `Authorization: Bearer`. */
  header?: string
  /** Null: without a sign-in, to see whether it lets anybody in. */
  key: string | null
}

/** The tool itself has said no, or the server to what stands in its fields. `said`: its words, without the key. They can hold a text, so only a trial shows them, whose entries are made up. */
export class ToolError extends ServiceProblem {
  constructor(readonly tool: string, readonly said: string | null) {
    super('away', `It answers an error to "${tool}".`)
  }
}
/** A tool is not the one any more that was joined, or it is not there. */
export class OtherTool extends ServiceProblem {}
class Stopped extends Error {}
const cannotBeSent = (): ServiceProblem => new ServiceProblem('key', 'The key has a sign in it that cannot be sent.')

export class McpMemoryServer {
  private readonly client: McpClient
  private known: { tools: ReadonlyMap<string, ReadTool>; at: number } | null = null
  private loading: Promise<ReadonlyMap<string, ReadTool>> | null = null
  private readonly clean: (text: string) => string
  /** The ids that the server has given to entries of the Runtime, by the names of these. What the last list has said, and no proof of anything. */
  private readonly ids = new Map<string, readonly (string | number)[]>()
  private readonly newOnes = new Map<string, number>()

  constructor({ address, header, key }: ServerPlace, { fetch, clock }: { fetch: Fetch; clock: Pick<Clock, 'now'> }, private readonly showsWithinMs = SHOWS_WITHIN_MS) {
    try {
      this.client = new McpClient({ fetch, settings: { url: address, sign_in: key === null ? 'none' : header === undefined ? 'bearer' : { header } }, secret: key, system: 'the server' })
    } catch (error) {
      // a key that cannot stand in a header is found before anything is sent
      if (error instanceof CallFailure && error.code === 'bad_secret') throw cannotBeSent()
      throw error
    }
    this.now = () => clock.now().getTime()
    this.clean = secretCleaner(key === null ? [] : [key])
  }
  private readonly now: () => number

  /** The tools of the server by their names. Whoever comes while somebody loads them waits for the same list. */
  async tools(signal: AbortSignal): Promise<ReadonlyMap<string, ReadTool>> {
    for (;;) {
      signal.throwIfAborted()
      if (this.known && this.now() - this.known.at < TOOLS_HOLD_MS) return this.known.tools
      if (this.loading === null) this.loading = this.load(signal).finally(() => (this.loading = null))
      try {
        return await this.loading
      } catch (error) {
        // whoever began it has stopped waiting, and this one has not
        if (!(error instanceof Stopped)) throw error
      }
    }
  }
  private async load(signal: AbortSignal): Promise<ReadonlyMap<string, ReadTool>> {
    try {
      const tools = new Map((await this.asked(() => this.client.list(signal))).map((tool) => [tool.definition.name, tool]))
      this.known = { tools, at: this.now() }
      return tools
    } catch (error) {
      throw signal.aborted ? new Stopped() : error
    }
  }
  /** What the server says about itself. */
  async about(signal: AbortSignal): Promise<ServerAbout> {
    await this.tools(signal)
    return this.asked(() => this.client.about(signal))
  }

  /** The tool that was joined. Rejects when it is another one now. */
  async toolOf({ tool, digest }: Pick<JoinedTool, 'tool' | 'digest'>, signal: AbortSignal): Promise<ReadTool> {
    const found = (await this.tools(signal)).get(tool)
    const again = 'An administrator joins its tools again.'
    if (!found) throw new OtherTool('away', `It has no tool "${tool}" any more. ${again}`)
    if (found.problem !== null) throw new OtherTool('away', `Its tool "${tool}" cannot be used. ${found.problem}`)
    if (found.digest !== digest) throw new OtherTool('away', `Its tool "${tool}" is described in another way than when it was joined. ${again}`)
    return found
  }

  /** Calls a tool with these values, and gives its answer. One that wants an id is never called without one: some take that for every entry that they have. */
  call = async (joined: JoinedTool, values: JoinValues, signal: AbortSignal): Promise<unknown> => {
    if (values.id === undefined && uses(joined, 'id')) throw new ToolError(joined.tool, 'It was not asked, because the id of the entry is not known')
    return (await this.listed(joined, values, signal)).got
  }
  /** The same, and for how many entries it was asked at most. */
  async listed(joined: JoinedTool, values: JoinValues, signal: AbortSignal): Promise<{ got: unknown; most: number }> {
    const tool = await this.toolOf(joined, signal)
    const input = filled(joined.give, values, tool.definition.inputSchema)
    const result = await this.asked(() => this.once(tool, input, signal), joined.tool)
    if (result.isError === true) {
      // the tool can be another one since the list was loaded
      this.known = null
      throw new ToolError(joined.tool, this.wordsOf(result))
    }
    return { got: answerOf(result), most: mostIn(joined.give, input) }
  }
  /** A session that is over has done nothing, so the call goes once more. */
  private async once(tool: ReadTool, input: JsonObject, signal: AbortSignal): Promise<JsonObject> {
    try {
      return await this.client.call(tool, input, { signal, maxBytes: MOST_BYTES })
    } catch (error) {
      if (!(error instanceof CallFailure) || error.code !== 'session_over') throw error
      return this.client.call(tool, input, { signal, maxBytes: MOST_BYTES })
    }
  }

  private async asked<T>(work: () => Promise<T>, tool?: string): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error
      const { code, message, waitMs } = error
      if (code === 'sign_in_needed' || code === 'not_allowed') throw new ServiceProblem('key', `It does not take the key (${code === 'sign_in_needed' ? 401 : 403}).`)
      if (code === 'bad_secret') throw cannotBeSent()
      if (isBusy(code)) throw new ServiceProblem('busy', 'It asks for patience.', waitMs)
      if (code === 'server_refused' && tool !== undefined) {
        this.known = null
        throw new ToolError(tool, null)
      }
      throw new ServiceProblem('away', message.charAt(0).toUpperCase() + message.slice(1), waitMs)
    }
  }
  private wordsOf({ content }: JsonObject): string | null {
    const texts = (Array.isArray(content) ? content : []).flatMap((part: Json) => (typeof part === 'object' && part !== null && !Array.isArray(part) && typeof part.text === 'string' ? [part.text] : []))
    const said = this.clean(texts.join(' ')).replace(/\s+/g, ' ').trim()
    return said === '' ? null : said.length > MOST_SAID ? `${startOf(said, MOST_SAID)}…` : said
  }

  /** The last lists, each for as long as a moment: whoever looks for many entries one after the other does not ask for the same list each time. */
  private readonly lists = new Map<string, { began: number; at: number; all: Promise<readonly unknown[]> }>()
  /** Counts what happens, so that a list from before a change is not taken for one from after it. */
  private turn = 0
  private readonly touched = new Map<string, number>()

  /** The list of `scope`, not older than what was done last with this entry. */
  async listFor<T>(scope: string, entry: string, load: () => Promise<readonly T[]>): Promise<readonly T[]> {
    const now = this.now()
    for (const [name, { at }] of this.lists) if (now - at > LIST_HOLDS_MS || this.lists.size > MOST_LISTS) this.lists.delete(name)
    const known = this.lists.get(scope)
    if (known && known.began > (this.touched.get(entry) ?? 0)) return known.all as Promise<readonly T[]>
    const all = load()
    const one = { began: ++this.turn, at: now, all }
    this.lists.set(scope, one)
    // one that did not come is asked for again
    all.catch(() => this.lists.get(scope) === one && this.lists.delete(scope))
    return all
  }
  /** From now on no list from before says anything about this entry. */
  touch(entry: string): void {
    if (this.touched.size >= MOST_KNOWN) {
      this.touched.clear()
      this.lists.clear()
    }
    this.touched.set(entry, ++this.turn)
  }

  idsOf = (entry: string): readonly (string | number)[] | undefined => this.ids.get(entry)
  /** What the list has shown. `stamp`: of the newest one. */
  keepIds(entry: string, ids: readonly (string | number)[], stamp: number): void {
    if (this.ids.size >= MOST_KNOWN) this.ids.clear()
    this.ids.set(entry, ids)
    if (stamp >= (this.newOnes.get(entry) ?? 0)) this.newOnes.delete(entry)
  }
  /** It was written, changed or deleted there. */
  dropIds(entry: string): void {
    this.ids.delete(entry)
    this.newOnes.delete(entry)
    this.touch(entry)
  }
  /** It was written a moment ago, and the list of the server may not show it yet. */
  isNew = (entry: string): boolean => this.now() - (this.newOnes.get(entry) ?? -Infinity) < this.showsWithinMs
  keepNew(entry: string, stamp: number): void {
    if (this.newOnes.size >= MOST_KNOWN) this.newOnes.clear()
    this.newOnes.set(entry, stamp)
    this.touch(entry)
  }

  end = (): Promise<void> => this.client.end()
}

/** The servers that this program speaks to. One for the whole program. */
export class McpMemoryServers {
  private readonly kept = new Map<string, McpMemoryServer>()

  constructor(readonly parts: { fetch: Fetch; clock: Pick<Clock, 'now'> }) {}

  /** The one that is there already, or a new one. Another key is another session. */
  of(place: ServerPlace): McpMemoryServer {
    const name = createHash('sha256').update(JSON.stringify([place.address, place.header ?? null, place.key])).digest('hex')
    const known = this.kept.get(name)
    if (known) return known
    const server = new McpMemoryServer(place, this.parts)
    if (this.kept.size >= MOST_SERVERS) {
      const [oldest, one] = this.kept.entries().next().value!
      this.kept.delete(oldest)
      void one.end()
    }
    this.kept.set(name, server)
    return server
  }
  /** One for a trial alone, such as with a key that nobody has. */
  once = (place: ServerPlace): McpMemoryServer => new McpMemoryServer(place, this.parts, SHOWS_IN_TRIAL_MS)
}
