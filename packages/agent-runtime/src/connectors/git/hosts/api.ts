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
/** Nobody reads more pages of a talk than this, and an agent least of all. */
const MOST_PAGES = 10
/** Of a list of which nobody may leave out anything. */
const MOST_PAGES_OF_ALL = 30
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

  /** The first entries of a list whose pages have a number, up to `most`. */
  async pages(path: string, query: Query, most: number): Promise<Given[]> {
    const all: Given[] = []
    for (let page = 1; all.length < most; page++) {
      const entries = listIn(await this.get(path, { ...query, per_page: Math.min(PAGE, most), page }), this.system.name)
      all.push(...entries)
      if (entries.length < Math.min(PAGE, most)) break
    }
    return all.slice(0, most)
  }

  /** Everything of a list of which a part says nothing, such as what the checks say. `mayBeAway`: a server that does not have it, or does not show it to this account, gives none. */
  async every(path: string, query: Query, { of = (answer) => answer, mayBeAway = false }: { of?: (answer: Json) => Json | undefined; mayBeAway?: boolean } = {}): Promise<Given[]> {
    const all: Given[] = []
    for (let page = 1; page <= MOST_PAGES_OF_ALL; page++) {
      const asked = { ...query, per_page: PAGE, page }
      const answer = mayBeAway ? await this.getIfThere(path, asked) : await this.get(path, asked)
      if (answer === null) return all
      const entries = listIn(of(answer), this.system.name)
      all.push(...entries)
      if (entries.length < PAGE) return all
    }
    throw tooMany(this.system.name, MOST_PAGES_OF_ALL)
  }

  /**
   * The newest entries of a list that the server gives the oldest first: from its last page backwards, until there are `most` of them. The servers say in
   * a header which page that is. `isAll` false: there are older ones.
   */
  async newest(path: string, query: Query, most = Infinity): Promise<{ entries: Given[]; isAll: boolean }> {
    const first = await this.page(path, query, 1)
    const pages = [first.entries]
    if (first.last === null) {
      // one that names no last page is read from the beginning to its end
      for (let page = 2, last = first; last.hasNext; page++) {
        if (page > MOST_PAGES) throw tooMany(this.system.name, MOST_PAGES)
        last = await this.page(path, query, page)
        pages.push(last.entries)
      }
      return { entries: pages.flat(), isAll: true }
    }
    pages.length = 0
    let [page, count] = [first.last, 0]
    for (; page > 1 && count < most && pages.length < MOST_PAGES; page--) {
      const { entries } = await this.page(path, query, page)
      pages.unshift(entries)
      count += entries.length
    }
    const isAll = page === 1 && count < most
    return { entries: [...(isAll ? first.entries : []), ...pages.flat()], isAll }
  }

  private page(path: string, query: Query, page: number): Promise<{ entries: Given[]; last: number | null; hasNext: boolean }> {
    return this.system.ask(this.request('GET', path, { ...query, per_page: PAGE, page }), async (response) => {
      const links = response.headers.get('link')
      const entries = listIn(await this.json(response), this.system.name)
      const last = Number(/[?&]page=(\d{1,9})(?:&[^>]*)?>\s*;\s*rel="?last"?/.exec(links ?? '')?.[1] ?? 0)
      return { entries, last: last > 1 ? last : null, hasNext: links === null ? entries.length === PAGE : /rel="?next"?/.test(links) }
    }, { isRead: true })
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

const tooMany = (system: string, pages: number): CallFailure => new CallFailure('refused', 'too_many', `${system} has more than ${(pages * PAGE).toLocaleString('en-US')} entries here. Nobody reads that many, and a part of them would say something wrong.`)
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
