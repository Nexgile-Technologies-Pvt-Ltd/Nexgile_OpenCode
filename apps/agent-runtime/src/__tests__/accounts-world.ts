/**
 * An installation whose areas have accounts of the made-up Todoist: a browser goes the whole way over the sign-in of the company, the pages of the
 * program and the page of the system where somebody agrees.
 */
import { expect } from 'bun:test'
import { DEV_TODOIST, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

export class AccountsWorld {
  service!: FakeSignIn
  apps!: FakeApps
  /** What stands before Todoist and before this program, as in a real installation. */
  proxy!: ReturnType<typeof Bun.serve>
  t!: TestInstallation
  program!: Program
  address!: string
  /** What the token service answers in place of its own answer. */
  instead: ((ask: Request) => Response | Promise<Response>) | null = null
  /** Every code and every token that went between Todoist and this program, for a test that looks where they stand afterwards. */
  readonly secrets = new Set<string>()
  /** Where the program is right now. */
  private behind = ''
  private env: Record<string, string | undefined> = {}
  private options: ProgramOptions = {}

  /** `connections`: the lines of the area `finance`, where `settings` writes those of one with an account of the made-up Todoist. `more` stands behind all settings, and `area` what else the area has. */
  static async open(connections: (settings: (signIn: string, more?: string) => string, apps: FakeApps) => string, env: Record<string, string> | ((apps: FakeApps) => Promise<Record<string, string>>) = {}, more = '', area = 'features: [connections]', options: ProgramOptions = {}): Promise<AccountsWorld> {
    const world = new AccountsWorld()
    world.options = options
    world.proxy = Bun.serve({
      port: 0,
      hostname: 'localhost',
      async fetch(request) {
        const { pathname, search } = new URL(request.url)
        if (pathname.endsWith('/oauth/access_token') && world.instead) return world.instead(request)
        const to = pathname.startsWith('/todoist/') ? `${world.apps.url}${pathname.slice('/todoist'.length)}` : `${world.behind}${pathname}`
        const body = await request.arrayBuffer()
        const answer = await fetch(`${to}${search}`, { method: request.method, headers: request.headers, body: body.byteLength ? body : undefined, redirect: 'manual', decompress: false })
        if (pathname.endsWith('/oauth/access_token')) {
          const asked = new URLSearchParams(new TextDecoder().decode(body))
          const given = (await answer.clone().json().catch(() => ({}))) as Record<string, unknown>
          for (const secret of [asked.get('code'), asked.get('code_verifier'), asked.get('refresh_token'), given.access_token, given.refresh_token]) if (typeof secret === 'string') world.secrets.add(secret)
        }
        return answer
      },
    })
    const { port } = world.proxy
    world.address = `http://localhost:${port}/tools/agents`
    const people = ['olivia', 'adam', 'otto', 'mia'].map((name) => ({ email: `${name}@acme.test`, name: `${name[0]!.toUpperCase()}${name.slice(1)}` }))
    ;[world.service, world.apps] = await Promise.all([startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: people }), startFakeApps({ port: 0 })])
    const settings = (signIn: string, more = '') => `{ app: todoist, sign_in: ${signIn}, made_up: "http://localhost:${port}/todoist"${more} }`
    world.t = await createInstallation((text) =>
      `${text}${more}`
        .replace('https://tools.example.com/agents', world.address)
        .replace('https://sign-in.example.com', world.service.issuer)
        .replace(
          '    roles:\n      administrator: { people: [owner@acme.test] }\n',
          `    ${area}
    connections:
${connections(settings, world.apps)}
    roles:
      administrator: { people: [olivia@acme.test, adam@acme.test] }
      operator: { people: [otto@acme.test, olivia@acme.test] }
`,
        ),
    )
    world.env = { ...world.t.env, TODOIST_CLIENT: DEV_TODOIST.clientSecret, ...(typeof env === 'function' ? await env(world.apps) : env) }
    await world.begin()
    return world
  }

  private async begin(): Promise<void> {
    this.program = await this.t.start({ ...this.options, fetch: (url, init) => fetch(url, init), env: this.env })
    this.behind = this.program.url
  }

  /** The program stops and starts again, as with an update. Everybody stays signed in. */
  async again(): Promise<void> {
    await this.program.stop()
    await this.begin()
  }

  async drop(): Promise<void> {
    await this.t?.drop()
    await Promise.all([this.proxy?.stop(true), this.service?.close(), this.apps?.stop()])
  }

  /** The person is known to the sign-in service of the company: there they pick who they are. */
  async openAs(name: string, page: string, browser = new TestBrowser()): Promise<{ browser: TestBrowser; visit: Visit }> {
    const atService = (url: string) => url.startsWith(`${this.service.issuer}/authorize`)
    const { url } = await browser.open(`${this.address}${page}`, atService)
    return { browser, visit: await browser.open(atService(url) ? `${url}&login_hint=${name}%40acme.test` : url) }
  }

  async press(browser: TestBrowser, visit: Visit, headers: Record<string, string> = { origin: new URL(this.address).origin }): Promise<{ status: number; to: string }> {
    const form = /<form method="post" action="([^"]+)">/.exec(visit.text)![1]!.replaceAll('&#38;', '&')
    const response = await browser.send(new URL(form, this.address).href, { method: 'POST', headers })
    return { status: response.status, to: response.headers.get('location') ?? '' }
  }

  /** The whole way of an administrator who agrees with this account of Todoist. */
  async connect(browser: TestBrowser, visit: Visit, account: string): Promise<Visit> {
    const { status, to } = await this.press(browser, visit)
    expect([status, to.startsWith(`http://localhost:${this.proxy.port}/todoist/app.todoist.com/oauth/authorize?`)]).toEqual([303, true])
    return browser.open(`${to}&as=${account}`)
  }

  async ask(browser: TestBrowser, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const response = await browser.send(`${this.address}${path}`, { method, headers: { origin: new URL(this.address).origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await response.text()
    return { status: response.status, body: text === '' ? null : JSON.parse(text) }
  }
}

/** The page where an account of the area is connected. */
export const pageOf = (connection = 'to-dos', more: Record<string, string> = { for: 'area' }) => `/connect?${new URLSearchParams({ area: 'finance', connection, ...more })}`
