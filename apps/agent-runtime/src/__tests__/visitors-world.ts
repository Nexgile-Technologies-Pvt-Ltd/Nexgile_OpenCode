/**
 * The example "lamp-help", an agent with which people without an account talk (#2177), in the area `finance`. Its model and its shop are made up and
 * answer over HTTP. `Visitor` is a browser: it makes its own secret, and it solves the riddle that it is asked.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { type PublicTerms, zerosOf } from '@nexgile/agent-runtime/public-agents'
import type { Program } from '../program.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { type quietSignInService, withFeatures } from './test-program.ts'

const LAMP_HELP = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/lamp-help')
export const lampFiles = (): Map<string, Uint8Array> => new Map([...new Bun.Glob('**/*').scanSync(LAMP_HELP)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(LAMP_HELP, file)))]))

export const SHOP_SITE = 'https://shop.example'

export class LampWorld {
  /** `more`: parts of the area beside those that visitors need. */
  constructor(private readonly more: Parameters<typeof withFeatures> = []) {}

  readonly model = new HelpdeskWorld()
  readonly orders = new Map([
    ['L-1001', { orderId: 'L-1001', status: 'sent', arrives: '2027-01-04', email: 'nora@visitor.test' }],
    ['L-2002', { orderId: 'L-2002', status: 'packed', email: 'omar@visitor.test' }],
  ])
  readonly parcels = new Map([['P-7', { parcelId: 'P-7', place: 'Hall 4 in Leipzig', customerNumber: 'K-5512' }]])
  /** What the shop was asked for. */
  readonly asked: string[] = []
  private readonly server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url)
      this.asked.push(pathname)
      const [, kind, id = ''] = pathname.split('/')
      const found = kind === 'orders' ? this.orders.get(decodeURIComponent(id)) : this.parcels.get(decodeURIComponent(id))
      return found ? Response.json(found) : Response.json({ error: 'not_found' }, { status: 404 })
    },
  })

  /** `proxies`: so many write down who has come, so that a test can come from many networks. */
  settings = (text: string): string => {
    const model = `{ connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } }`
    return withFeatures('chat', 'public_agents', ...this.more)(text).replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:\n      shop: { kind: http, settings: { url: "${this.server.url.origin}", sign_in: none } }\n$&`)
      + `models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.model.origin}/v1", key: none }\n  areas:\n    finance: { main: ${model} }\nnetwork: { noProxy: [127.0.0.1] }\nproxies: 1\n`
  }

  /** The same for a program of its own process, which reaches nothing else. */
  settingsOfProcess = (text: string): string => this.settings(text).replace('https://sign-in.example.com', `${this.model.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')

  fetch: typeof quietSignInService = (url, init) => this.model.fetch(url, init)

  async stop(): Promise<void> {
    await Promise.all([this.model.stop(), this.server.stop(true)])
  }
}

/** Installs and activates it, and gives its agent a sponsor. */
export async function lampsIn(program: Program, change: Parameters<typeof installedRelease>[1] = {}, areaId = 'finance'): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const releaseId = await installedRelease(program, { files: lampFiles(), models: { main: 'made-up' }, ...change }, areaId)
  const result = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] })
  const until = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put(areaId, { kind: 'agent', package: 'lamp-help', id: 'help', sponsor: sponsor.id, until, connections: { shop: 'shop' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

export const TERMS: PublicTerms = { name: 'help', byLink: true, byWindow: true, byA2a: false, sites: [SHOP_SITE], perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10.00', keepDays: 30 }
export async function openLamps(program: Program, administrator: TestCaller, terms: Partial<PublicTerms> = {}, more: object = {}, area = 'finance'): Promise<string> {
  const answer = await call(program, administrator, 'POST', `/api/v1/areas/${area}/public-agents`, { package: 'lamp-help', agent: 'help', ...TERMS, ...terms, reason: 'For a test', ...more })
  if (answer.status !== 201) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body.id
}

export const newSecret = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')

export function solve({ text, bits }: { text: string; bits: number }): { text: string; answer: string } {
  for (let n = 0; ; n++) if (zerosOf(createHash('sha256').update(`${text}:${n.toString(36)}`).digest()) >= bits) return { text, answer: n.toString(36) }
}

/** The first answer that is there. */
export async function soon<T>(what: string, ask: () => Promise<T | null>, withinMs = 20_000): Promise<T> {
  const end = performance.now() + withinMs
  for (;;) {
    const found = await ask()
    if (found !== null) return found
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(10)
  }
}

let networks = 0
/** Another one in each test, so that no test uses up the limits of the next. */
export const newNetwork = (): string => `198.51.${100 + (++networks >> 8)}.${networks & 255}`

export interface VisitorMore { network?: string; secret?: string; site?: string; language?: string; place?: string; name?: string }
export class Visitor {
  readonly network: string
  readonly secret: string
  constructor(private readonly program: () => Program, private readonly more: VisitorMore = {}) {
    this.network = more.network ?? newNetwork()
    this.secret = more.secret ?? newSecret()
  }

  private get query(): string {
    const query = new URLSearchParams({ ...(this.more.site !== undefined && { door: 'window', site: this.more.site }), ...(this.more.language !== undefined && { language: this.more.language }) }).toString()
    return query === '' ? '' : `?${query}`
  }
  get here(): string {
    return `/api/v1/public/${this.more.place ?? 'finance'}/${this.more.name ?? 'help'}`
  }
  get headers(): Record<string, string> {
    return { 'x-visitor': this.secret, 'x-forwarded-for': this.network }
  }
  ask(method: string, path = '', body?: unknown, headers: Record<string, string> = {}) {
    const [plain = '', more] = path.split('?')
    return call(this.program(), NOBODY, method, `${this.here}${plain}${this.query}${more === undefined ? '' : `${this.query === '' ? '?' : '&'}${more}`}`, body, { ...this.headers, ...headers })
  }

  /** Sends it, and solves a riddle when one is asked. */
  async send(text: string, { talk = null, key = crypto.randomUUID() }: { talk?: string | null; key?: string } = {}) {
    const answer = await this.ask('POST', '/messages', { text, key, talk })
    return answer.body.kind === 'riddle' ? this.ask('POST', '/messages', { text, key, talk, riddle: solve(answer.body.riddle) }) : answer
  }
  async say(text: string, more: { talk?: string | null; key?: string } = {}): Promise<{ talk: string; turn: number; isNew: boolean }> {
    const answer = await this.send(text, more)
    if (answer.status !== 200) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  /** What the window shows, when nothing is on its way any more. */
  answered(talk: string, states: readonly string[] = ['answered', 'stopped', 'failed']): Promise<{ messages: Array<{ turn: number; said: string; answer: string; state: string; canTryAgain: boolean }>; proofs: Array<{ id: string; kind: string; label: string | null; nextAt: string | null }>; events: number; hasEarlier: boolean }> {
    return soon(`an answer in ${talk}`, async () => {
      const { status, body } = await this.ask('GET', `/talks/${talk}`)
      if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
      return body.messages.length > 0 && body.messages.every(({ state }: { state: string }) => states.includes(state)) ? body : null
    })
  }
  /** Asks, and gives what the agent has answered. */
  async talk(text: string, talk: string | null = null): Promise<{ talk: string; answer: string; proofs: Awaited<ReturnType<Visitor['answered']>>['proofs'] }> {
    const said = await this.say(text, { talk })
    const { messages, proofs } = await this.answered(said.talk)
    return { talk: said.talk, answer: messages.at(-1)!.answer, proofs }
  }
}

/** The texts of all emails that this program has sent, the newest last. */
export async function mailsOf(folder: string): Promise<string[]> {
  const there = join(folder, 'mail')
  const names = (await readdir(there).catch(() => [] as string[])).sort()
  return Promise.all(names.map((name) => readFile(join(there, name), 'utf8')))
}
export const codeTo = (folder: string, address: string, after = 0): Promise<string> =>
  soon(`a code to ${address}`, async () => {
    const mine = (await mailsOf(folder)).filter((mail) => mail.includes(address))
    return mine.length > after ? (/\b\d{3} \d{3}\b/.exec(mine.at(-1)!)?.[0].replace(' ', '') ?? null) : null
  })
