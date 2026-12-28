/** The made-up Microsoft 365 (infra/dev/fake-apps) as the SharePoint in which files are put: sites with libraries, people with rights, and its true state. */
import { graphOf } from '../../../../../../infra/dev/__tests__/fake-apps/graph-help.ts'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolConnector } from '../../../contracts/index.ts'
import type { HttpConnection } from '../../http/index.ts'
import { createSharePointConnector, type SharePointConnectorOptions } from '../index.ts'
import { settingsFor } from './world.ts'

const HOST = 'https://fabrikam.sharepoint.com'
export const CONTRACTS = `${HOST}/sites/finance/Contracts`
export const WRITING = 'offline_access Sites.ReadWrite.All'
export type Asked = { method: string; url: URL; init: RequestInit }
/** What a test does with a request on its way: lose it, lose its answer, or do something before it. */
export type OnTheWay = (asked: Asked, send: () => Promise<Response>) => Promise<Response>

/** One of the files or folders that are there now, with its bytes. */
export interface Kept {
  id: string
  path: string
  version: number
  size: number
  sha256?: string
  by: string
}

export class FilesWorld {
  settings: JsonObject = {}
  onTheWay: OnTheWay = (_, send) => send()
  readonly asked: string[] = []
  private readonly tokens = new Map<string, string>()

  private constructor(
    readonly apps: FakeApps,
    private readonly now: () => Date,
  ) {}

  static async open(now: () => Date = () => new Date()): Promise<FilesWorld> {
    const world = new FilesWorld(await startFakeApps({ port: 0, now }), now)
    await world.fresh()
    return world
  }

  /** As it begins: Mia, Eddie and Olivia write in "Finance", and Victor only reads. */
  async fresh(): Promise<void> {
    this.apps.reset()
    this.asked.length = 0
    this.onTheWay = (_, send) => send()
    this.settle({})
    const { asPerson } = graphOf(() => this.apps)
    for (const who of ['mia', 'victor', 'nora']) this.tokens.set(who, await asPerson(who, 'Sites.ReadWrite.All'))
  }

  settle(files: JsonObject, more: JsonObject = {}): void {
    const settings = settingsFor([`${HOST}/sites/finance`, `${HOST}/sites/hr`], { files: { folder: CONTRACTS, may_write: true, ...files }, ...more })
    this.settings = { ...settings, sign_in: { person: { ...((settings.sign_in as JsonObject).person as JsonObject), scope: WRITING } } }
  }

  /** The connector believes that it speaks to Microsoft: the addresses of the made-up service become Microsoft's own on their way, and back. */
  readonly fetch = (async (address: string, init: RequestInit = {}) => {
    const url = new URL(address)
    const { pathname, search } = url
    this.asked.push(`${init.method ?? 'GET'} ${decodeURIComponent(pathname.replace(/^\/v1\.0/, '')).replace(/b![\w-]+/, 'D')}`)
    const answer = await this.onTheWay({ method: init.method ?? 'GET', url, init }, () => fetch(`${this.apps.url}/${url.host}${pathname}${search}`, init))
    const own = (text: string) => text.replaceAll(`${this.apps.url}/`, 'https://')
    const headers = new Headers(answer.headers)
    const place = headers.get('location')
    if (place) headers.set('location', own(place))
    if (!/json/.test(headers.get('content-type') ?? '') || pathname.includes('download.aspx')) return new Response(answer.body, { status: answer.status, headers })
    headers.delete('content-length')
    return new Response(own(await answer.text()), { status: answer.status, headers })
  }) as unknown as typeof fetch

  connector(more: Partial<SharePointConnectorOptions> = {}): ToolConnector {
    return createSharePointConnector({
      connectionOf: async (_, __, person): Promise<HttpConnection | null> => ({ settings: this.settings, secret: (person !== null && this.tokens.get(person)) || null }),
      fetch: this.fetch, now: this.now, ...more,
    })
  }

  /** Somebody puts a file there with a browser. */
  put(path: string, text: string, by = 'olivia', library = 'Finance/Contracts'): Promise<{ id: string }> {
    return this.apps.do('microsoft', 'file', { in: library, path, text, by }) as Promise<{ id: string }>
  }

  kept(library = 'Finance/Contracts'): Kept[] {
    return ((this.apps.state('microsoft') as { drives: Record<string, { items: Kept[] }> }).drives[library]?.items ?? []).slice().sort((a, b) => a.path.localeCompare(b.path, 'en'))
  }
}
