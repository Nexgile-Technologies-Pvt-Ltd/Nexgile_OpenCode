/** What the programming interfaces of all Git servers have in common: one question with its answer as JSON, and a list that comes in pages. */
import type { Json, JsonObject } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import { valueIn } from '../../http/answer.ts'
import type { HttpRequest } from '../../http/request.ts'
import type { OpenSystem, SendOptions } from '../../http/way.ts'
import { bytesOf } from '../../json.ts'
import type { GitWay } from '../settings.ts'

const MOST_BYTES = 20_000_000
const MOST_LOG_BYTES = 20_000_000
/** Nobody reads more pages than this, and an agent least of all. */
const MOST_PAGES = 10
export const PAGE = 100

type Query = Readonly<Record<string, string | number | undefined>>
export type Given = Record<string, Json>

export class Api {
  constructor(
    readonly system: OpenSystem<GitWay>,
    private readonly headers: Readonly<Record<string, string>> = {},
  ) {}

  /** `https://git.acme.example`, for the address of something that the server does not name itself. */
  get site(): string {
    return this.system.settings.site
  }

  get(path: string, query: Query = {}, options?: SendOptions): Promise<Json> {
    return this.system.ask(this.request('GET', path, query), (response) => this.json(response), { isRead: true, ...options })
  }

  /** Once, also when its answer is lost. */
  post(path: string, body: JsonObject, query: Query = {}): Promise<Json> {
    return this.system.send(this.request('POST', path, query, JSON.stringify(body)), (response) => this.json(response), { isRead: false })
  }

  /** The same without an answer when the server does not have it, or does not show it to this account. */
  async getIfThere(path: string, query: Query = {}, options?: SendOptions): Promise<Json | null> {
    try {
      return await this.get(path, query, options)
    } catch (error) {
      if (error instanceof CallFailure && (error.code === 'not_found' || error.code === 'not_allowed')) return null
      throw error
    }
  }

  /** The end of a log, as text. Null: it is not there, or nobody lets us read it: then the name of the check has to do. */
  async log(path: string): Promise<string | null> {
    const taken = async (response: Response): Promise<string | URL> => {
      const next = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && next !== null) {
        await response.body?.cancel()
        return new URL(next, response.url)
      }
      return new TextDecoder().decode(await bytesOf(response.body, { maxBytes: MOST_LOG_BYTES, system: this.system.name }))
    }
    try {
      const first = await this.system.ask(this.request('GET', path, {}), taken, { isRead: true, takesRedirects: true })
      if (typeof first === 'string') return first
      // it lies in a store beside the server, whose address is signed and holds for a minute. Our token does not go there
      for (const [, value] of first.searchParams) if (value.length >= 20) this.system.hide(value)
      const second = await this.system.ask({ method: 'GET', url: first.href, headers: new Headers({ 'user-agent': 'Nexgile-Agents' }), body: null }, taken, { isRead: true, withoutSignIn: true })
      return typeof second === 'string' ? second : null
    } catch (error) {
      if (error instanceof CallFailure) return null
      throw error
    }
  }

  /** Entries of a list whose pages have a number, up to `most`. `of`: where they stand in the answer. */
  async pages(path: string, query: Query, most: number, of: (answer: Json) => Json | undefined = (answer) => answer): Promise<Given[]> {
    const all: Given[] = []
    for (let page = 1; page <= MOST_PAGES && all.length < most; page++) {
      const entries = listIn(of(await this.get(path, { ...query, per_page: Math.min(PAGE, most), page })), this.system.name)
      all.push(...entries)
      if (entries.length < Math.min(PAGE, most)) break
    }
    return all.slice(0, most)
  }

  private async json(response: Response): Promise<Json> {
    const { value } = await valueIn(response, this.system.name, MOST_BYTES)
    if (value === undefined) throw badAnswer(this.system.name)
    return value
  }

  private request(method: string, path: string, query: Query, body: string | null = null): HttpRequest {
    const url = new URL(path.startsWith('https:') || path.startsWith('http:') ? path : `${this.system.settings.url}${path}`)
    for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, String(value))
    const headers = new Headers({ accept: 'application/json', 'user-agent': 'Nexgile-Agents', ...(body !== null && { 'content-type': 'application/json' }), ...this.headers })
    return { method, url: url.href, headers, body }
  }
}

export const badAnswer = (system: string): CallFailure => new CallFailure('unusable', 'bad_answer', `The answer of ${system} is not what this kind of server says. Look at its address and its kind in the settings of the connection.`)
export function listIn(value: Json | undefined, system: string): Given[] {
  if (!Array.isArray(value)) throw badAnswer(system)
  return value.filter((one): one is Given => typeof one === 'object' && one !== null && !Array.isArray(one))
}
export function recordIn(value: Json | undefined, system: string): Given {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badAnswer(system)
  return value as Given
}

/** What stands at the end of this way, or undefined. A server leaves out what it does not know. */
export function at(value: Json | undefined, ...path: string[]): Json | undefined {
  let here = value
  for (const name of path) here = typeof here === 'object' && here !== null && !Array.isArray(here) ? (here as Given)[name] : undefined
  return here
}
/** The same as a text. A number is written as one. Empty when there is none. */
export function textAt(value: Json | undefined, ...path: string[]): string {
  const found = at(value, ...path)
  return typeof found === 'string' ? found : typeof found === 'number' ? String(found) : ''
}
export const parted = (repository: string): string => repository.split('/').map(encodeURIComponent).join('/')
