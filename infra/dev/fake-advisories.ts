/**
 * A made-up open database of weaknesses of packages (SCN-4), in the form of https://google.github.io/osv.dev/data/, below `/advisories` of the made-up service
 * on port 4130. The local stack sets `ADVISORIES_URL` to it; another value there wins.
 *
 * It gives what the real one gives to somebody without a key: `GET /advisories/<system>/all.zip`, a file with one entry for each weakness, with an `etag` and a
 * 304 for whoever has it already. Every other question is refused, and each one is remembered: so a test sees that nobody asked with the name of a package.
 *
 * `POST /_dev/advisories { "put": [entries], "remove": [ids], "state": "ok" | "away" | "broken" | "half" | "emptied", "system"?: "npm" }` changes it, the state of all files or
 * of one; `GET` gives what was asked.
 * Development and test only.
 */
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { strToU8, zipSync } from 'fflate'

export const ADVISORIES_PATH = '/advisories'
export const ADVISORY_SYSTEMS = ['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems'] as const
type System = (typeof ADVISORY_SYSTEMS)[number]
export const ADVISORIES_STATES = ['ok', 'away', 'broken', 'half', 'emptied'] as const
export type AdvisoriesState = (typeof ADVISORIES_STATES)[number]

/** The fields of https://ossf.github.io/osv-schema/ that somebody reads here. */
export interface MadeUpAdvisory {
  id: string
  modified?: string
  published?: string
  withdrawn?: string
  aliases?: string[]
  summary?: string
  details?: string
  severity?: Array<{ type: string; score: string }>
  affected: Array<{ package: { ecosystem: string; name: string }; ranges?: Array<{ type: string; events: Array<Record<string, string | undefined>> }>; versions?: string[]; database_specific?: Record<string, unknown> }>
  database_specific?: Record<string, unknown>
}

/** What is there from the start: nothing that the made-up repositories of the stack have. */
const FIRST: readonly MadeUpAdvisory[] = ADVISORY_SYSTEMS.map((ecosystem, i) => ({
  id: `GHSA-${'2345'.at(i % 4)!.repeat(4)}-cccc-${'6789'.at(Math.floor(i / 4))!.repeat(4)}`, published: '2026-03-02T10:00:00Z', modified: '2026-03-03T10:00:00Z', aliases: [`CVE-2026-9${i}001`], summary: `A made-up weakness of a package of ${ecosystem}`,
  affected: [{ package: { ecosystem, name: ecosystem === 'Maven' ? 'org.example:made-up-weak' : ecosystem === 'Packagist' ? 'example/made-up-weak' : ecosystem === 'Go' ? 'example.test/made-up-weak' : 'made-up-weak' }, ranges: [{ type: ecosystem === 'npm' ? 'SEMVER' : 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '1.2.0' }] }] }],
  database_specific: { severity: 'MODERATE' },
}))

export interface AskedAdvisories {
  method: string
  path: string
  headers: Record<string, string>
}
interface Answer {
  status: number
  headers: Record<string, string>
  body: Uint8Array | string
}

export class FakeAdvisories {
  state: AdvisoriesState = 'ok'
  /** Of single files: a test that breaks one leaves those of the others as they are. */
  readonly states = new Map<System, AdvisoriesState>()
  readonly asked: AskedAdvisories[] = []
  private readonly entries = new Map<string, MadeUpAdvisory>()

  constructor() {
    this.put(...FIRST)
  }

  put(...advisories: MadeUpAdvisory[]): void {
    for (const one of advisories) this.entries.set(one.id, { modified: '2026-12-01T00:00:00Z', ...one })
  }
  remove(...ids: string[]): void {
    for (const id of ids) this.entries.delete(id)
  }

  private stateOf = (system: System): AdvisoriesState => this.states.get(system) ?? this.state

  /** The file of one system, as the real one makes it: an entry stands in the file of every system that it names. */
  file(system: System): Uint8Array {
    const own = [...this.entries.values()].filter(({ affected }) => affected.some((one) => one.package.ecosystem.split(':', 1)[0] === system)).sort((a, b) => (a.id < b.id ? -1 : 1))
    const files = Object.fromEntries((this.stateOf(system) === 'emptied' ? own.slice(0, 1) : own).map((one) => [`${one.id}.json`, strToU8(JSON.stringify(one))]))
    const zip = zipSync(files, { mtime: new Date(1980, 0, 1), level: 6 })
    if (this.stateOf(system) !== 'broken') return zip
    // Some bytes in the middle are others: the list at the end is whole, and the sums are not
    const broken = zip.slice()
    for (let i = 60; i < broken.length * 0.6; i += 7) broken[i] = broken[i]! ^ 0x5a
    return broken
  }

  answer(method: string, path: string, headers: Record<string, string>): Answer {
    this.asked.push({ method, path, headers })
    const no = (status: number): Answer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<?xml version='1.0' encoding='UTF-8'?><Error><Code>${status}</Code></Error>` })
    const system = ADVISORY_SYSTEMS.find((one) => path === `/${one}/all.zip`)
    if ((system ? this.stateOf(system) : this.state) === 'away') return no(503)
    if (method !== 'GET' && method !== 'HEAD') return no(405)
    if (!system) return no(path.includes('?') ? 400 : 404)
    const body = this.file(system)
    const etag = `"${createHash('md5').update(body).digest('hex')}"`
    if (headers['if-none-match'] === etag) return { status: 304, headers: { etag }, body: '' }
    return { status: 200, headers: { 'content-type': 'application/zip', 'content-length': String(body.byteLength), etag, 'accept-ranges': 'bytes' }, body: method === 'HEAD' ? '' : this.stateOf(system) === 'half' ? body.subarray(0, Math.floor(body.byteLength / 2)) : body }
  }

  private isCut = (body: Answer['body'], headers: Answer['headers']): boolean => typeof body !== 'string' && Number(headers['content-length']) > body.byteLength

  /** Answers a request below `/advisories` or `/_dev/advisories`; false for every other one. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/_dev/advisories') {
      if (req.method === 'POST') {
        const parts: Buffer[] = []
        for await (const part of req) parts.push(part as Buffer)
        const said = JSON.parse(Buffer.concat(parts).toString('utf8')) as { put?: MadeUpAdvisory[]; remove?: string[]; state?: AdvisoriesState; system?: System }
        if ((said.state && !ADVISORIES_STATES.includes(said.state)) || (said.system && !ADVISORY_SYSTEMS.includes(said.system))) {
          res.writeHead(400).end()
          return true
        }
        this.put(...(said.put ?? []))
        this.remove(...(said.remove ?? []))
        if (said.state && said.system) this.states.set(said.system, said.state)
        else if (said.state) {
          this.state = said.state
          this.states.clear()
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ state: this.state, states: Object.fromEntries(this.states), entries: [...this.entries.keys()], asked: this.asked.slice(-100) }))
      return true
    }
    if (!url.pathname.startsWith(`${ADVISORIES_PATH}/`)) return false
    const { status, headers, body } = this.answer(req.method ?? 'GET', (req.url ?? '').slice(ADVISORIES_PATH.length), Object.fromEntries(Object.entries(req.headers).map(([name, value]) => [name, String(value)])))
    res.writeHead(status, headers)
    // A connection that ends before everything was sent
    if (this.isCut(body, headers) && status === 200) res.write(body, () => res.destroy())
    else res.end(body)
    return true
  }

  /** As a `fetch` of a test, without a server. */
  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
    const url = new URL(request.url)
    const { status, headers, body } = this.answer(request.method, url.pathname.replace(/^\/advisories/, '') + url.search, Object.fromEntries(request.headers))
    return new Response(status === 304 || body === '' ? null : (body as Uint8Array<ArrayBuffer> | string), { status, headers })
  }) as typeof fetch
}
