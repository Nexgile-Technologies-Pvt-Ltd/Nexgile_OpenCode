/** The made-up company around a Runtime of its own (`infra/acceptance/world.ts`), for the journeys of the acceptance (SHP-6). */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test as base, type APIRequestContext, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test'

export const REPOSITORY = resolve(import.meta.dirname, '../../../..')

let known: string | undefined
/** An administrator's login of a PostgreSQL on this machine: the one that is given, else that of the local stack (docs/cloud/local-stack.md). */
function databaseAdmin(): string {
  known ??= process.env.TEST_DATABASE_URL || spawnSync('bun', [`--env-file=${join(REPOSITORY, 'infra/.env.local')}`, '-e', 'process.stdout.write(process.env.TEST_DATABASE_URL ?? "")'], { encoding: 'utf8' }).stdout
  return known
}

export interface Said {
  exit: number
  said: string
}

interface World {
  address: string
  control: string
  business: string
  /** The finance system that drafts of Studio reach. Null without Studio. */
  tries: string | null
  /** The address of the model, as a service that speaks like OpenAI's. */
  model: string
  signIn: string
  stocklyUrl: string
  /** The list of devices. Null without a handbook. */
  devicesUrl: string | null
  /** What the area of the invoice desk has in the settings, and the made-up secrets behind it, for the tests of its package. Null without it. */
  invoices: { area: Record<string, object>; secrets: Record<string, string> } | null
  /** What somebody types into the page Channels, and the help site. Null without a help desk. */
  helpDesk: { bot: { appId: string; tenant: string; secret: string }; website: string } | null
  /** What somebody types into the pages of a shop for lamps, its website, and the way there for a browser. Null without it. */
  lampShop: { proxy: string; website: string; plainWebsite: string; signIns: Record<'orders' | 'wiki' | 'office' | 'docs', Record<string, string>> } | null
  /** The area in which people work. */
  area: string
  commandLine: string
  folder: string
  /** `sources`, or the name of the image. */
  runsFrom: string
}

/** Somebody who is signed in, with the page in front of them. */
export class Person {
  constructor(
    readonly page: Page,
    private readonly api: string,
    private readonly origin: string,
  ) {}

  private get request(): APIRequestContext {
    return this.page.request
  }

  /** What the page of this person could ask, with their session. */
  async call(method: 'GET' | 'POST' | 'PUT', path: string, body?: object): Promise<any> {
    const response = await this.request.fetch(`${this.api}${path}`, { method, headers: { origin: this.origin }, ...(body && { data: body }) })
    if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`)
    return response.json()
  }
}

export class Company {
  private readonly children: ChildProcess[] = []
  /** Every request of a page takes 300 milliseconds longer. */
  isSlow = false
  constructor(readonly world: World) {}

  async tell(deed: string, input: object = {}): Promise<any> {
    const response = await fetch(`${this.world.control}/${deed}`, { method: 'POST', body: JSON.stringify(input) })
    if (!response.ok) throw new Error(`${deed}: ${await response.text()}`)
    return response.json()
  }

  async slowDown(context: BrowserContext): Promise<void> {
    await context.route('**/*', async (route) => {
      await new Promise((done) => setTimeout(done, 300))
      await route.continue().catch(() => {})
    })
  }

  /** A browser of somebody of this company. That of a shop for lamps reaches its website, Microsoft and Google through the proxy, with the certificate of the company. */
  newContext(browser: Browser, options: BrowserContextOptions = {}): Promise<BrowserContext> {
    const { lampShop } = this.world
    return browser.newContext({ ...options, ...(lampShop && { ignoreHTTPSErrors: true, proxy: { server: lampShop.proxy, bypass: '127.0.0.1,localhost' } }) })
  }

  /** Signs somebody in on the page of the sign-in service, as they do it. */
  async signIn(browser: Browser, name: string, options: BrowserContextOptions = {}): Promise<Person> {
    const context = await this.newContext(browser, options)
    if (this.isSlow) await this.slowDown(context)
    const page = await context.newPage()
    await page.goto(`${this.world.address}/areas/${this.world.area}`)
    await page.getByRole('link', { name: /^(Sign in|Anmelden)$/ }).click()
    // says on which page they are left, instead of waiting until the whole test is over
    await base.expect(page).toHaveURL((url) => url.href.startsWith(this.world.signIn), { timeout: 30_000 })
    await page.getByRole('button', { name }).click()
    // Which page comes first depends on what the person may do
    await base.expect(page.getByRole('button', { name: /^(Sign out|Abmelden)$/ })).toBeVisible()
    await base.expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
    return new Person(page, `${this.world.address}/api/v1`, this.world.address)
  }

  /** A program that somebody starts in a folder. What it says on both ways, in one text. */
  run(command: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<Said> {
    return new Promise((done, failed) => {
      const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH, HOME: this.world.folder, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      child.stdout.on('data', (data) => (said += data))
      child.stderr.on('data', (data) => (said += data))
      child.once('error', failed)
      child.once('close', (exit) => done({ exit: exit ?? -1, said }))
    })
  }

  /** `nexgile-agents …` */
  command(args: string[], cwd: string, env: Record<string, string> = {}): Promise<Said> {
    return this.run('node', [this.world.commandLine, ...args], cwd, env)
  }

  /** What `nexgile-agents test` needs beside a model: where it may make a database. */
  testing(): Record<string, string> {
    return { TEST_DATABASE_URL: databaseAdmin() }
  }

  /** A program that goes on until the end of the test. Gives what it has said so far. */
  begin(command: string, args: string[], cwd: string, env: Record<string, string>): () => string {
    const child = spawn(command, args, { cwd, env: { PATH: process.env.PATH, HOME: this.world.folder, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    this.children.push(child)
    let said = ''
    child.stdout.on('data', (data) => (said += data))
    child.stderr.on('data', (data) => (said += data))
    return () => said
  }

  /** The true state of the finance system, without the way over the Runtime. */
  async books(of: string = this.world.business): Promise<{ refunds: Array<{ id: string; invoiceId: string; amount: string; reason: string }> }> {
    const { ledgerly } = (await (await fetch(`${of}/_dev/state`)).json()) as { ledgerly: any }
    return ledgerly
  }

  /** Every refund that a draft has booked: each try has a finance system of its own. */
  async tried(): Promise<Array<{ invoiceId: string; amount: string }>> {
    const { worlds } = (await (await fetch(`${this.world.tries}/_dev/worlds`)).json()) as { worlds: Array<{ url: string }> }
    return (await Promise.all(worlds.map(({ url }) => this.books(url)))).flatMap(({ refunds }) => refunds)
  }

  async fault(order: object): Promise<void> {
    const response = await fetch(`${this.world.business}/_dev/faults`, { method: 'POST', body: JSON.stringify(order) })
    if (!response.ok) throw new Error(await response.text())
  }

  /** The systems work again. */
  async clearFaults(): Promise<void> {
    await fetch(`${this.world.business}/_dev/faults`, { method: 'DELETE' })
  }

  end(): void {
    for (const child of this.children) child.kill('SIGTERM')
  }
}

/** One step of a journey, with who does it and how long it took. */
export type Step = <T>(who: string, what: string, deed: () => Promise<T>) => Promise<T>

export const test = base.extend<{ studio: string | null; handbook: boolean; claims: boolean; invoices: boolean; helpDesk: boolean; lampShop: boolean; company: Company; step: Step }>({
  /** The address of Studio, for a company that has it. */
  studio: [null, { option: true }],
  /** Whether the company has a SharePoint with a handbook, an inventory and a service desk. */
  handbook: [false, { option: true }],
  /** Whether the company has a claims desk, whose work begins with files. */
  claims: [false, { option: true }],
  /** Whether the company has an invoice desk, with a finance system, a Slack and mail. */
  invoices: [false, { option: true }],
  /** Whether it is an IT service with guides in SharePoint, a help site and Teams. */
  helpDesk: [false, { option: true }],
  /** Whether it is a shop for lamps, which begins with nothing and makes its agents in Studio. */
  lampShop: [false, { option: true }],
  company: [
    async ({ studio, handbook, claims, invoices, helpDesk, lampShop }, use) => {
      const child = spawn('bun', [join(REPOSITORY, 'infra/acceptance/world.ts'), ...(studio ? ['--studio', studio] : []), ...(handbook ? ['--handbook'] : []), ...(claims ? ['--claims'] : []), ...(invoices ? ['--invoices'] : []), ...(helpDesk ? ['--help-desk'] : []), ...(lampShop ? ['--lamp-shop'] : [])], { env: { ...process.env, TEST_DATABASE_URL: databaseAdmin() }, stdio: ['pipe', 'pipe', 'inherit'] })
      const over = new Promise<void>((done) => child.once('exit', () => done()))
      const first = await Promise.race([createInterface({ input: child.stdout })[Symbol.asyncIterator]().next(), over.then(() => null)])
      if (!first?.value) throw new Error('The company did not begin; its words are above')
      const company = new Company(JSON.parse(first.value) as World)
      await use(company)
      company.end()
      child.stdin.end()
      await over
    },
    { timeout: 60_000 },
  ],
  /** `journey-times.md` beside the results of the test holds who did what, and how long it took. */
  step: async ({ company }, use, info) => {
    const file = info.outputPath('journey-times.md')
    mkdirSync(info.outputDir, { recursive: true })
    appendFileSync(file, `The Runtime runs from ${company.world.runsFrom}, in ${info.project.name}.\n\n| Who | What | Seconds |\n| --- | --- | --- |\n`)
    await use((who, what, deed) =>
      base.step(`${who}: ${what}`, async () => {
        const from = performance.now()
        const made = await deed()
        appendFileSync(file, `| ${who} | ${what} | ${((performance.now() - from) / 1000).toFixed(1)} |\n`)
        return made
      }),
    )
    await info.attach('journey-times', { path: file, contentType: 'text/markdown' })
  },
})
export const { expect } = test
