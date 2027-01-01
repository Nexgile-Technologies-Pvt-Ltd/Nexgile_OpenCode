/**
 * The line to a store: over HTTP the same way as to every other system, with its gate, its limits and its sign-ins (`../http/way.ts`). Whatever
 * would change something over there is stopped here, before it leaves, unless the connection is one for writing.
 */
import { z } from 'zod'
import type { SecretSource } from '../../secrets/local.ts'
import { azureLogin } from '../../secrets/azure.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { Fetch, MayCall } from '../../http/index.ts'
import type { OldSecret } from '../../secrets/index.ts'
import { type HttpLine, IndexAway, StoreProblem, type StoreRequest } from '../../search/stores/index.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { type HttpConnection, HttpWay } from '../http/way.ts'
import type { HttpSettings } from '../http/settings.ts'
import { GoogleTokens, isAtGoogle } from './google.ts'
import { aboutStore, addressOf, type CompanyIndexSettings, homeOf, type StoreName, wayOf } from './settings.ts'

/** What the connection has: its checked settings and its secret. */
export interface OpenConnection {
  settings: CompanyIndexSettings
  secret: string | null
  old?: OldSecret | null
}
export interface LineParts {
  connectionOf(areaId: string, connection: string): Promise<OpenConnection | null>
  fetch?: Fetch
  /** `OpenNetwork.mayCall` of the program, for the stores that are databases with a line of their own. Without it, every machine is called. */
  mayCall?: MayCall
  now?: () => Date
  /** Where a sign-in as the machine reads what the settings of the Runtime name. */
  secrets?: SecretSource
  /** Tests: where a machine in Azure asks for its own identity. */
  machineAddress?: string
  /** Where a machine at Google, or one of another cloud, says who it is. Without it, the environment of this program. */
  env?: Readonly<Record<string, string | undefined>>
}

/** The most that is read of one answer. A hundred parts with 4,000 letters are less than a megabyte. */
const MOST_BYTES = 32 * 1024 * 1024

/** The header in which a store wants its key. Without one here it is a token like that of a sign-in. */
const KEYS: Partial<Record<StoreName, { header: string; before?: string }>> = {
  'azure-ai-search': { header: 'api-key' }, qdrant: { header: 'api-key' }, pinecone: { header: 'api-key' }, elasticsearch: { header: 'authorization', before: 'ApiKey ' },
}

/** They were checked as the settings of an index already, which allows less. */
const CheckedSettings = z.custom<HttpSettings>(() => true)
/**
 * What else belongs to a connection. `secrets`: as they were stored, for connections that send them with something around them, or a token in their place: no
 * message may quote them, whichever way they stand there. `home`: what stands before every path.
 */
const KNOWN = new WeakMap<object, { secrets: readonly (string | null)[]; home: string; /** The address is the one that the vendor has for everybody. */ isUsual: boolean }>()

/** The same connection in the words of every other one over HTTP. Of a store at Google, the secret is the token by then. */
export function asHttp({ settings, secret, old = null }: OpenConnection): HttpConnection {
  const { store, sign_in: signIn, user, tls, ca, at_once, per_second } = settings
  const common = { url: addressOf(settings), ...(tls !== undefined && { tls }), ...(ca !== undefined && { ca }), ...(at_once !== undefined && { at_once }), ...(per_second !== undefined && { per_second }) }
  const having = (sign_in: HttpSettings['sign_in'], written: (secret: string) => string = (one) => one): HttpConnection => {
    const connection = { settings: { ...common, sign_in } as JsonObject, secret: secret === null ? null : written(secret), old: old && { ...old, value: written(old.value) } }
    KNOWN.set(connection.settings, { secrets: [secret, old?.value ?? null], home: homeOf(settings), isUsual: settings.url === undefined })
    return connection
  }
  if (isAtGoogle(settings)) return having('bearer')
  switch (wayOf(signIn)) {
    case 'key': {
      const { header, before = '' } = KEYS[store] ?? {}
      return header === undefined ? having('bearer') : having({ header }, (key) => before + key)
    }
    case 'password':
      // this store takes the name and the password as one word
      return store === 'milvus' ? having('bearer', (password) => `${user!}:${password}`) : having({ basic: { user: user! } })
    case 'machine':
      return having('bearer')
    case 'none':
      return having('none')
    default:
      return having(signIn as HttpSettings['sign_in'])
  }
}

/** Reads an answer to its end, and no further than the limit. */
async function jsonOf(response: Response, title: string): Promise<unknown> {
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += piece.byteLength
    if (size > MOST_BYTES) throw new CallFailure('unusable', 'too_large', `The answer of ${title} is larger than ${MOST_BYTES / 1024 / 1024} MB.`)
    pieces.push(piece)
  }
  if (size === 0) return null
  try {
    return JSON.parse(Buffer.concat(pieces).toString('utf8'))
  } catch {
    throw new CallFailure('unusable', 'not_json', `The answer of ${title} is no JSON, so it is not from the store itself, or it has ended in its middle.`)
  }
}

const addressFor = (base: string, { path, query = {} }: StoreRequest): string => {
  const asked = new URLSearchParams(Array.isArray(query) ? (query as [string, string][]) : Object.entries(query as Record<string, string>)).toString()
  return `${base.replace(/\/+$/, '')}${path}${asked === '' ? '' : `?${asked}`}`
}

export interface Around {
  areaId: string
  connection: string
  /** All the time that this may take, with every request in it. */
  timeoutMs: number
  signal?: AbortSignal
  /** Only a base that writes into an index of its own. */
  mayWrite?: true
  /** For the test of a connection: only this one of two secrets. */
  uses?: 'new' | 'old'
  /** The address of the person in whose name the store is asked, for one that knows itself who may see what. */
  as?: string
}

export const readOnly = (title: string): StoreProblem => new StoreProblem('read_only', `This index of ${title} belongs to the company, and the Runtime only reads it. Nothing was sent.`)

export class HttpLines {
  private readonly way: HttpWay<HttpSettings>
  private readonly tokens: MachineTokens
  private readonly google: GoogleTokens

  constructor(private readonly parts: LineParts) {
    this.tokens = new MachineTokens(parts)
    this.google = new GoogleTokens(parts)
    this.way = new HttpWay<HttpSettings>(CheckedSettings, {
      connectionOf: async (areaId, name) => {
        const open = await parts.connectionOf(areaId, name)
        if (!open) return null
        if (isAtGoogle(open.settings)) return this.atGoogle(open)
        if (wayOf(open.settings.sign_in) !== 'machine') return asHttp(open)
        return asHttp({ ...open, secret: await this.tokens.of(open.settings) })
      },
      ...(parts.fetch && { fetch: parts.fetch }),
      ...(parts.now && { now: parts.now }),
    })
  }

  /** Nothing of the key stands in a message, nor of the token that Google gives for it. */
  private async atGoogle(open: OpenConnection): Promise<HttpConnection> {
    const connection = asHttp({ settings: open.settings, secret: await this.google.of(open) })
    KNOWN.set(connection.settings, { secrets: [open.secret, open.old?.value ?? null], home: homeOf(open.settings), isUsual: open.settings.url === undefined })
    return connection
  }

  /** What a request brings in place of the sign-in of the connection, when the store is asked in the name of a person. */
  private async asPerson({ areaId, connection, as }: Around): Promise<string | null> {
    const open = as === undefined ? null : await this.parts.connectionOf(areaId, connection)
    return open && this.google.of(open, as!)
  }

  /** Every request of `work` on one line. What ends it is an `IndexAway`, or what the store itself says is wrong. */
  async with<T>(around: Around, title: string, work: (line: HttpLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      return await this.once(around, title, work)
    } catch (error) {
      // a token of the machine can be taken back before its end, and another one may be good
      if (!(error instanceof IndexAway) || error.code !== SIGN_IN_NEEDED) throw error
      const open = await this.parts.connectionOf(around.areaId, around.connection)
      const isAnother = open !== null && (isAtGoogle(open.settings) ? this.google.refused(open, around.as ?? null) : wayOf(open.settings.sign_in) === 'machine' && this.tokens.refused(open.settings))
      if (!isAnother) throw error
      return this.once(around, title, work)
    }
  }

  private async once<T>(around: Around, title: string, work: (line: HttpLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    const { areaId, connection, timeoutMs, signal, mayWrite, uses } = around
    let result: { value: T } | null = null
    let problem: StoreProblem | null = null
    const outcome = await this.way.run(mayWrite ? 'write' : 'read', { areaId, connection, forPerson: null, timeoutMs, ...(uses && { uses }) }, async (system) => {
      const { secrets, home, isUsual } = KNOWN.get(system.settings)!
      const ofPerson = await this.asPerson(around)
      for (const secret of [...secrets, ofPerson]) if (secret !== null) system.hide(secret)
      const line: HttpLine = {
        host: new URL(system.settings.url).host,
        home,
        async ask(request, asked) {
          if (request.writes && !mayWrite) throw readOnly(title)
          const body = request.form ? request.form.text : request.lines ? `${request.lines.map((one) => JSON.stringify(one)).join('\n')}\n` : request.body === undefined ? undefined : JSON.stringify(request.body)
          const headers = new Headers({ accept: 'application/json', ...(body !== undefined && { 'content-type': request.form?.type ?? (request.lines ? 'application/x-ndjson' : 'application/json') }), ...request.headers, ...(ofPerson !== null && { authorization: `Bearer ${ofPerson}` }) })
          const sent = { method: request.method, url: addressFor(isUsual && request.host !== undefined ? `https://${request.host}` : system.settings.url, request), headers, ...(body !== undefined && { body }) } as Parameters<typeof system.ask>[0]
          // nearly everything that is written has an id of its own, so once more is as once
          return system.ask(sent, async (response) => ({ status: response.status, answer: await jsonOf(response, title) }), { isRead: !request.writes, mayRepeat: request.once !== true, takesStatus: [...(request.takes ?? []), 404], signal: asked, withoutSignIn: ofPerson !== null }).then((answer) => {
            if (answer.status === 404 && !request.takes?.includes(404)) throw new StoreProblem('no_index', `${title} does not know what it was asked for: the index is not there, or this account may not see it.`)
            return answer
          })
        },
      }
      try {
        result = { value: await work(line, system.signal) }
      } catch (error) {
        if (!(error instanceof StoreProblem)) throw error
        problem = error
      }
      return { kind: 'done', at: '', output: null, version: null, more: false, notes: [] }
    }, signal)
    if (problem !== null) throw problem as StoreProblem
    if (outcome.kind !== 'done') throw new IndexAway(outcome.code, inOurWords(outcome.message, title), mayPass(outcome.code))
    return result!.value
  }
}

/** What the store itself says about its no is left out: it quotes what it was asked, and that are words of a person. */
const inOurWords = (message: string, title: string): string => message.split(' It says: "')[0]!.replace(/^The system "[^"]*"|the system "[^"]*"/g, title)

const PASSES: ReadonlySet<string> = new Set(['timeout', 'not_reachable', 'connection_lost', 'too_many_calls', 'overloaded', 'system_away', 'server_error', 'settings_away'])
export const mayPass = (code: string): boolean => PASSES.has(code)

/** Tokens of the machine itself, kept while they hold: one for each service. */
export class MachineTokens {
  private readonly kept = new Map<string, { access: ReturnType<typeof azureLogin>; given: string | null; isRefused: boolean }>()

  constructor(private readonly parts: LineParts) {}

  private asks({ store, sign_in: signIn }: CompanyIndexSettings): { identity: string | undefined; audience: string; key: string } {
    const { identity, audience = aboutStore(store).audience! } = typeof signIn === 'object' && 'machine' in signIn ? signIn.machine : {}
    return { identity, audience, key: JSON.stringify([identity ?? null, audience]) }
  }

  async of(settings: CompanyIndexSettings): Promise<string> {
    const { fetch = globalThis.fetch, secrets = NOTHING_STORED, now = () => new Date(), machineAddress } = this.parts
    const { identity, audience, key } = this.asks(settings)
    let one = this.kept.get(key)
    if (!one) {
      const access = azureLogin({ access: identity === undefined ? 'machine' : { identity }, signInAddress: SIGN_IN_OF_AZURE, audience, setting: 'sign_in', orOnPage: 'the page of this index' }, { fetch, own: secrets, now, ...(machineAddress !== undefined && { machineAddress }) })
      this.kept.set(key, (one = { access, given: null, isRefused: false }))
    }
    one.given = await one.access.token(one.isRefused ? one.given : null)
    one.isRefused = false
    return one.given
  }

  /** The one that was given last was not accepted. False: none was given. */
  refused(settings: CompanyIndexSettings): boolean {
    const one = this.kept.get(this.asks(settings).key)
    if (!one?.given) return false
    one.isRefused = true
    return true
  }
}
const SIGN_IN_OF_AZURE = 'https://login.microsoftonline.com'
/** The machine needs nothing that is stored. */
const NOTHING_STORED: SecretSource = { read: () => Promise.reject(new SecretUnreadable('not_there', 'Nothing is stored for the machine.')) } as unknown as SecretSource
