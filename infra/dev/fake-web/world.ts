/** The made-up web as a whole, without a port: every request that comes to it, and what is answered. */
import type { Listed, WebAnswer, WebRequest } from './core.ts'
import { answerOfPage, isHere, listed } from './pages.ts'
import { createPortal, type Portal } from './portal.ts'
import { createSearches, HOSTS, SEARCH_NAMES, type SearchName, type Searches } from './searches.ts'

export interface SeenRequest { method: string; host: string; path: string; body: string }
export interface MadeUpWeb {
  /** Of the pages and of the searches, in their order. Whoever counts what went past a list counts here. */
  seen: SeenRequest[]
  searches: Searches
  /** The site that remembers what somebody did there. */
  portal: Portal
  /** Null: there is no such host. */
  answer(request: WebRequest): WebAnswer | null
  /** As the `fetch` of a program. An address that is not there rejects, as on a real line. */
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
  /** Where the names of this web lead: to an address of the internet, so that a program goes there. */
  lookUp(host: string): Promise<string[]>
}

/** `more`: pages beside those that are always here. `now`: from when a search counts back. */
export function createMadeUpWeb({ more = [], now }: { more?: readonly Listed[]; now?: () => Date } = {}): MadeUpWeb {
  const seen: SeenRequest[] = []
  const portal = createPortal()
  const searches = createSearches(() => [...listed(), ...more], now)
  const answer = (request: WebRequest): WebAnswer | null => {
    const { method, host, path, body } = request
    seen.push({ method, host, path, body })
    const service = SEARCH_NAMES.find((name) => HOSTS[name] === host)
    if (service) return searches.answer(service, request)
    return isHere(host) ? (portal.answer(request) ?? answerOfPage(request)) : null
  }
  return {
    seen,
    searches,
    portal,
    answer,
    async fetch(input, init) {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
      const { hostname, pathname, search } = new URL(request.url)
      init?.signal?.throwIfAborted()
      const given = answer({ method: request.method, host: hostname, path: pathname + search, headers: Object.fromEntries(request.headers), body: await request.text() })
      if (!given) throw Object.assign(new Error(`There is no host "${hostname}".`), { code: 'ENOTFOUND' })
      return new Response(given.body === '' ? null : given.body, { status: given.status, headers: given.headers })
    },
    lookUp: async (host) => {
      if (!isHere(host) || host === 'gone.example.test') throw Object.assign(new Error('unknown'), { code: 'ENOTFOUND' })
      return host === 'inside.example.test' ? ['10.0.0.7'] : ['93.184.216.34']
    },
  }
}
export type { SearchName }
