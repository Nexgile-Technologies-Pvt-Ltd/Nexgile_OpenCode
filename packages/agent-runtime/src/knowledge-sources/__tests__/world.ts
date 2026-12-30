/** A knowledge base on a real PostgreSQL with a made-up website beside it, and programs that read it. */
import { type FakeWebsite, startFakeWebsite } from '../../../../../infra/dev/fake-website.ts'
import { AREA, type BasesWorld, basesWorld, OLGA, RULES } from '../../knowledge-bases/__tests__/world.ts'
import { Gates } from '../gates.ts'
import { type BrowsersForPages, createPageReader, type GivenWebsite, KnowledgeSources, SourceKeeper, type SourceKeeperParts, type SourceView } from '../index.ts'

export { ADA, AREA, BRITTA, DAY, EDDIE, NILS, OLGA, SVEN } from '../../knowledge-bases/__tests__/world.ts'
export const HOST = 'help.nordwind.test'
export const BASE = 'help'

export interface SourcesWorld extends BasesWorld {
  site: FakeWebsite
  /** `http://help.nordwind.test:<port>` */
  origin: string
  sources: KnowledgeSources
  reads: SourceKeeper
  reader(more?: Partial<SourceKeeperParts>): SourceKeeper
  /** The connections of the area that sources can name. */
  signIns: Map<string, { below: string; headers: Record<string, string> }>
  /** A source of the base `help`, which has not been read yet. */
  add(given?: Partial<GivenWebsite>): Promise<SourceView>
  /** Reads every source whose time has come, and the documents that they bring. */
  round(): Promise<void>
  /** The paths of the documents in the version that answers. */
  documents(): Promise<string[]>
  /** The paths in each group of the report. */
  report(id: string): Promise<Record<string, string[]>>
  source(id: string): Promise<SourceView>
  /** Every address that somebody has asked for, with its host, as the program sees it. */
  called: string[]
}

export const lookup = async (host: string): Promise<string[]> => (host === HOST || host === `www.${HOST}` || host === 'second.nordwind.test' ? ['127.0.0.1'] : host === 'inside.test' ? ['10.0.0.7'] : host === 'cloud.test' ? ['169.254.169.254'] : [])

export async function sourcesWorld({ site: ofSite = {}, browsers = null, ...options }: Parameters<typeof basesWorld>[0] & { site?: Parameters<typeof startFakeWebsite>[0]; browsers?: BrowsersForPages | null } = {}): Promise<SourcesWorld> {
  const w = await basesWorld(options)
  const site = startFakeWebsite(ofSite)
  const origin = `http://${HOST}:${site.port}`
  const signIns: SourcesWorld['signIns'] = new Map()
  const insideOf = () => ({ insideHosts: ['.nordwind.test'], lookup, env: {} })
  const signInOf: SourceKeeperParts['signInOf'] = async (_area, name) => {
    const one = signIns.get(name)
    return one ? { isFor: (address) => address.startsWith(one.below), headers: one.headers } : null
  }
  const called: string[] = []
  const asks: SourceKeeperParts['fetch'] = (url, init) => (called.push(`${new Headers(init?.headers).get('host')}${new URL(String(url)).pathname}`), fetch(url, init))
  const isStopped = async (area: string) => w.stopped.has(area)
  const reader = (more: Partial<SourceKeeperParts> = {}) =>
    new SourceKeeper({
      store: w.t.store, clock: w.clock, files: w.files, insideOf, signInOf, areas: () => [AREA], isStopped, browsers, onChange: () => w.keeper.ring(),
      log: { info: (event, details) => void w.lines.push([event, details]), warn: (event, details) => void w.lines.push([event, details]) },
      fetch: asks,
      site: { gates: new Gates(w.clock, 1), onceMoreAfterMs: 5, answerWithinMs: 2_000 }, ...more,
    })
  const sources = new KnowledgeSources({ store: w.t.store, clock: w.clock, insideOf, signInOf, pages: { clock: w.clock, fetch: asks, gates: new Gates(w.clock, 1), reader: createPageReader(), browsers, isStopped }, ring: () => {}, onChange: () => {} })
  const reads = reader()
  await w.bases.make(AREA, OLGA_AS_MAKER, { id: BASE, ...RULES })
  const path = (address: string) => (address.startsWith(origin) ? address.slice(origin.length) : address)
  return {
    ...w, site, origin, sources, reads, reader, signIns, called,
    add: ({ start = [`${origin}/`], ...given } = {}) => sources.add(AREA, OLGA, BASE, { start, ...given }),
    async round() {
      await reads.round(AREA, new AbortController().signal)
      await w.read()
    },
    async documents() {
      const all: string[] = []
      for (let after: string | null = null; ; ) {
        const { documents } = await w.bases.documents(AREA, OLGA, BASE, { after, limit: 200 })
        all.push(...documents.map(({ name }) => path(name)))
        if (documents.length < 200) return all
        after = documents.at(-1)!.name
      }
    },
    async report(id) {
      const found: Record<string, string[]> = {}
      for (let after: string | null = null; ; ) {
        const { pages } = await sources.report(AREA, OLGA, BASE, id, { after, limit: 200 })
        for (const { group, address, why } of pages) (found[group] ??= []).push(path(address) + (why === null ? '' : ` ${why}`))
        if (pages.length < 200) return found
        after = pages.at(-1)!.address
      }
    },
    source: (id) => sources.get(AREA, OLGA, BASE, id),
    async drop() {
      await site.stop()
      await w.drop()
    },
  }
}
const OLGA_AS_MAKER = { kind: 'person', id: 'ada', roles: new Set(['administrator']) } as const
