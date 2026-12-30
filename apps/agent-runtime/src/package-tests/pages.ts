/**
 * The web of one test (CNX-10): the pages stand in the test itself, and nothing else is there. The connector reads them the way it reads the
 * real web, so it looks at the sites, follows where a page leads and searches with a service, which answers here in the form of one of them.
 * Nothing leaves the program.
 */
import type { Browsed, WebBrowser, WebConnectorOptions } from '@nexgile/agent-runtime/connectors/web'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { likeness, wordsOf } from '@nexgile/agent-runtime/documents'
import type { Fetch } from '@nexgile/agent-runtime/http'
import { isOfSites, type TestPage } from '@nexgile/agent-spec/schema'
import { ComputersOfTest } from './computers.ts'
import { FaultsOfReads, htmlOf, type Shelf } from './documents.ts'

/** The service that searches. No request leaves the program, and the name leads nowhere. */
const SEARCH = 'https://search.invalid'
/** A page may name an address of its own network. The pages of a test are none. */
const ANYWHERE = ['93.184.216.34']
const LINK = /\[([^\][\n]+)\]\((https?:[^)\s"]+)\)/g

interface Open {
  pages: readonly TestPage[]
  faults: FaultsOfReads
  allowed: readonly string[]
}

const keyOf = (areaId: string, connection: string): string => `${encodeURIComponent(areaId)}/${encodeURIComponent(connection)}`
function placeOf(address: string): string {
  const at = new URL(address)
  at.hash = ''
  return at.href
}

export class TestPages {
  private readonly open = new Map<string, Open>()

  /** `sites`: those of the package. Without them, every site that a page of the test has. `programs`: agents with a workbench can use it, too. */
  shelf({ areaId, connection, pages, sites, programs = null }: { areaId: string; connection: string; pages: readonly TestPage[]; sites: readonly string[] | undefined; programs?: { packages?: JsonObject } | null }): Shelf {
    const key = keyOf(areaId, connection)
    const faults = new FaultsOfReads(connection, 'Pages')
    const hosts = [...new Set(pages.map(({ address }) => new URL(address).hostname))]
    // nothing of a search has to be left when there is no page at all
    const allowed = sites ?? (hosts.length > 0 ? hosts : ['example.invalid'])
    this.open.set(key, { pages, faults, allowed })
    return {
      kind: 'web',
      system: { state: () => Promise.resolve({}), settle: () => Promise.resolve(), fault: (order) => faults.order(order) },
      settings: { search: 'tavily', url: `${SEARCH}/${key}`, sites: [...allowed], browser: true, ...(programs && { programs: true, ...programs }) },
      accountOf: () => null,
      approved: () => [],
      close: () => void this.open.delete(key),
    }
  }

  /** The web of the program while it tests: every connection has the one of its test. */
  readonly web = {
    fetch: (async (input, init) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
      const [, area, connection] = new URL(request.url).pathname.split('/')
      const web = this.open.get(`${area}/${connection}`)
      if (!web) return Response.json({ detail: { error: 'There is no such test.' } }, { status: 401 })
      return (await web.faults.next()) ?? Response.json(found(web.pages, (await request.json()) as SearchRequest))
    }) satisfies Fetch,
    pagesFor: (areaId, connection) => ({ fetch: (input) => this.page(this.open.get(keyOf(areaId, connection)), input instanceof Request ? input.url : String(input)), lookUp: () => Promise.resolve(ANYWHERE) }),
    browserFor: (areaId, connection): WebBrowser => new BrowserOfTest(this.open.get(keyOf(areaId, connection))?.pages ?? []),
  } satisfies Pick<WebConnectorOptions, 'browserFor' | 'fetch' | 'pagesFor'>

  /** The computers of the agents in these tests. */
  readonly computers = new ComputersOfTest(
    ({ areaId, connection }) => {
      const web = this.open.get(keyOf(areaId, connection))
      return web ? { pages: web.pages, failure: () => web.faults.next() } : null
    },
    (pages, to) => {
      const address = whereTo(pages, to)
      const page = pageAt(pages, address)
      return { address, page: page ? { title: page.title, text: inLines(page.text), links: linksOf(page).map((one) => ({ ...one, sends: pageAt(pages, one.address)?.sends })) } : { title: 'Not found', text: 'There is no such page.', links: [] } }
    },
  )

  private async page(web: Open | undefined, address: string): Promise<Response> {
    const failure = await web?.faults.next()
    if (failure) return failure
    const page = pageAt(web?.pages ?? [], address)
    if (!page) return new Response('There is no such page.', { status: 404 })
    if (page.leads_to !== undefined) return new Response(null, { status: 302, headers: { location: page.leads_to } })
    const date = page.changed_at === undefined ? '' : `<meta property="article:modified_time" content="${page.changed_at}">`
    return new Response(`<!doctype html><html><head><title>${escaped(page.title)}</title>${date}</head><body><main>${htmlOf(page.text).replace(LINK, '<a href="$2">$1</a>')}</main></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
}

const escaped = (text: string): string => text.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`)
const pageAt = (pages: readonly TestPage[], address: string): TestPage | undefined => pages.find((one) => placeOf(one.address) === placeOf(address))

/** Where a page leads in the end. Pages that lead to each other in a circle end where they began. */
function whereTo(pages: readonly TestPage[], to: string): string {
  const seen = new Set<string>()
  let next = to
  for (let page = pageAt(pages, to); page?.leads_to !== undefined && !seen.has(next); page = pageAt(pages, next)) {
    seen.add(next)
    next = page.leads_to
  }
  return next
}

interface SearchRequest {
  query: string
  max_results: number
  include_domains?: string[]
  exclude_domains?: string[]
}

/** As the search of Tavily answers: `packages/agent-runtime/src/connectors/web/providers/tavily.ts`. A site takes along what lies below it. */
function found(pages: readonly TestPage[], { query, max_results: most, include_domains: sites, exclude_domains: never = [] }: SearchRequest): JsonObject {
  const isOf = (host: string, names: readonly string[]) => isOfSites(host, names.flatMap((name) => [name, `*.${name}`]))
  const words = wordsOf(query)
  const hits = pages
    .filter(({ address, leads_to }) => {
      const host = new URL(address).hostname
      return leads_to === undefined && (sites === undefined || isOf(host, sites)) && !isOf(host, never)
    })
    .map((page) => {
      const there = new Set(wordsOf(`${page.title}\n${page.text}`))
      // a search knows the forms of a word, too
      return { page, count: words.filter((word) => there.has(word) || there.values().some((one) => likeness(word, one) > 0)).length }
    })
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)
  return { results: hits.slice(0, most).map(({ page: { title, address, text, changed_at: changedAt } }) => ({ title, url: address, content: plain(text).slice(0, 500), published_date: changedAt ?? null })) }
}
const inLines = (text: string): string => text.replace(/^#{1,6}[^\S\n]+/gm, '').replace(LINK, '$1').trim()
const plain = (text: string): string => inLines(text).replace(/\s+/g, ' ')

/** Clicks the links of the pages. A page of a test is a text, so it has no field and no button, and there is nothing to draw. */
class BrowserOfTest implements WebBrowser {
  constructor(private readonly pages: readonly TestPage[]) {}

  browse({ address, steps, allowed }: Parameters<WebBrowser['browse']>[0]): Promise<Browsed> {
    let at = address
    let stopped: string | null = null
    const refused: string[] = []
    const go = (to: string): void => {
      const next = whereTo(this.pages, to)
      const { hostname } = new URL(next)
      if (allowed.has(hostname)) at = next
      else {
        refused.push(hostname)
        stopped = `The page leads to "${hostname}", which is not on the list of the sites that may be opened.`
      }
    }
    go(address)
    for (const [i, step] of steps.entries()) {
      if (stopped !== null) break
      if (step.do === 'open') go(step.with)
      else {
        const link = step.do === 'click' ? linksOf(pageAt(this.pages, at)).find(({ name }) => name.toLowerCase() === step.on.trim().toLowerCase()) : undefined
        if (link) go(link.address)
        else stopped = `Step ${i + 1}: there is no ${step.do === 'click' ? 'link or button' : step.do === 'choose' ? 'list' : 'field'} "${step.on}" on the page.`
      }
    }
    const page = pageAt(this.pages, at)
    return Promise.resolve({
      address: at, title: page?.title ?? 'Not found', text: page ? plain(page.text) : 'There is no such page.', controls: linksOf(page).map(({ name }) => ({ kind: 'link', name })),
      stopped, pictures: [], refused, notes: [],
    })
  }
}
const linksOf = (page: TestPage | undefined): Array<{ name: string; address: string }> => [...(page?.text ?? '').matchAll(LINK)].map(([, name, address]) => ({ name: name!, address: address! }))
