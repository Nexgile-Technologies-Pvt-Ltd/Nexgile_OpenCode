/**
 * A made-up Browserbase (APP-4, #2149): browsers that somebody asks for with a key, the line to each, the files that came to it, and its end. It takes and
 * refuses what the real one does, and counts what is open. The browser is a real one of this machine, which goes into a made-up web. Read on 31 December 2026:
 *
 *   https://docs.browserbase.com/reference/api/create-a-session.md          the request, 201 with "connectUrl", 400, 401
 *   https://docs.browserbase.com/reference/api/list-sessions.md             the list, by "status" and "q"
 *   https://docs.browserbase.com/reference/api/update-a-session.md          { "status": "REQUEST_RELEASE" }
 *   https://docs.browserbase.com/platform/browser/files/downloads.md        files lie there when they were sent to the folder "downloads", with the time behind their name
 *   https://docs.browserbase.com/platform/browser/core-features/allowed-domains.md   it holds only what a window opens
 *   https://docs.browserbase.com/optimizations/concurrency/overview.md      429 for too many at once, 402 for an account without money
 *   https://docs.browserbase.com/platform/browser/long-sessions/overview.md without "keepAlive" a browser ends when its line is closed
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { type AddressInfo, connect, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

export interface BrowserbaseAccount {
  key: string
  project: string
  /** "account_hold": it has no money left. */
  isOnHold: boolean
  /** So many browsers at the same time. */
  most: number
  /** The longest time of one: 900 on the smallest plan. */
  longestSeconds: number
}
export interface BrowserbaseSession {
  id: string
  account: string
  status: 'RUNNING' | 'COMPLETED' | 'TIMED_OUT'
  word: string
  asked: Record<string, any>
  endsAt: number
  /** Null: nobody has a line to it yet. */
  browser: MadeUpBrowser | null
  end(status?: BrowserbaseSession['status']): void
}
/** `cut`: the browser is made, and its answer is lost on the way. `no_wall`: an older browser, whose requests nobody can look at. `deaf`: its line opens, and it says nothing. */
export type BrowserbaseFault = 'away' | 'busy' | 'cut' | 'slow' | 'no_wall' | 'deaf'

/** What the browsers see: the program of the browser, the address of the made-up web (it is a proxy), and its certificate. */
export interface WebOfBrowsers { program: string; proxy: string; authority: string }

interface MadeUpBrowser {
  process: ChildProcess
  line: WebSocket
  internet: Server
}
interface Download { id: string; session: string; file: string; path: string; at: string }
/** The line of whoever has asked, on the side of the server. */
export interface LineOfAsker { send(text: string): unknown; close(): void }

const SLOW_MS = 5_000
/** They bring a file from the browser to their store a moment after it has come. */
const FILE_MS = 400
const REGIONS = ['us-west-2', 'us-east-1', 'eu-central-1', 'ap-southeast-1']
const KNOWN = ['projectId', 'timeout', 'keepAlive', 'region', 'browserSettings', 'userMetadata', 'proxies', 'extensionId', 'labels', 'proxySettings']
const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value)
const json = (status: number, body: unknown): Response => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refuse = (statusCode: number, error: string, message: string): Response => json(statusCode, { statusCode, error, message })

export class FakeBrowserbase {
  readonly sessions = new Map<string, BrowserbaseSession>()
  readonly downloads = new Map<string, Download>()
  /** Every request, never with a key. */
  readonly seen: Array<{ method: string; path: string; body: string }> = []
  made = 0
  /** Those that were ended by the interface or by the end of their line. */
  ended = 0
  timedOut = 0
  /** Where the lines are: set by whoever serves them. */
  address = ''
  private readonly faults: BrowserbaseFault[] = []
  /** So many files have come. */
  private kept = 0

  constructor(readonly accounts: BrowserbaseAccount[], public web: WebOfBrowsers | null) {}

  fail(fault: BrowserbaseFault, times = 1): void {
    for (let time = 0; time < times; time++) this.faults.push(fault)
  }
  works(): void {
    this.faults.length = 0
  }
  private fault(...among: BrowserbaseFault[]): BrowserbaseFault | null {
    return this.faults[0] !== undefined && among.includes(this.faults[0]) ? this.faults.shift()! : null
  }
  get open(): BrowserbaseSession[] {
    return [...this.sessions.values()].filter(({ status }) => status === 'RUNNING')
  }

  async answer(request: Request, path: string): Promise<Response> {
    const { method, headers } = request
    const body = await request.text()
    this.seen.push({ method, path, body })
    const { pathname, searchParams } = new URL(path, 'http://browserbase')
    if (this.fault('away')) return refuse(503, 'Service Unavailable', 'Try again later')
    const account = this.accounts.find(({ key }) => key === headers.get('x-bb-api-key'))
    if (!account) return refuse(401, 'Unauthorized', 'Unauthorized')
    if (method === 'GET' && pathname === '/v1/sessions') return this.list(account, searchParams)
    if (method === 'POST' && pathname === '/v1/sessions') return this.make(account, body)
    if (pathname === '/v1/downloads' && method === 'GET') return this.filesOf(account, searchParams)
    const file = this.downloads.get(/^\/v1\/downloads\/([^/]+)$/.exec(pathname)?.[1] ?? '')
    if (file && this.sessions.get(file.session)?.account === account.key) {
      if (method === 'DELETE') {
        this.downloads.delete(file.id)
        return json(204, null)
      }
      return headers.get('accept') === 'application/octet-stream' ? new Response(readFileSync(file.path)) : json(200, told(file))
    }
    const session = this.sessions.get(/^\/v1\/sessions\/([^/]+)$/.exec(pathname)?.[1] ?? '')
    if (session?.account !== account.key) return refuse(404, 'Not Found', 'Not Found')
    if (method === 'GET') return json(200, this.told(session))
    if (method !== 'POST' || (JSON.parse(body) as { status?: string }).status !== 'REQUEST_RELEASE') return refuse(400, 'Bad Request', 'body/status must be equal to constant')
    if (session.status === 'RUNNING') {
      this.ended++
      session.end()
    }
    return json(200, this.told(session))
  }

  private told({ id, status, asked, account, endsAt }: BrowserbaseSession) {
    return { id, status, projectId: this.accounts.find(({ key }) => key === account)!.project, region: asked.region ?? 'us-west-2', expiresAt: new Date(endsAt).toISOString(), keepAlive: asked.keepAlive ?? false, proxyBytes: 0, userMetadata: asked.userMetadata ?? {} }
  }

  private list(account: BrowserbaseAccount, wanted: URLSearchParams): Response {
    const status = wanted.get('status')
    if (status !== null && !['PENDING', 'RUNNING', 'ERROR', 'TIMED_OUT', 'COMPLETED'].includes(status)) return refuse(400, 'Bad Request', 'querystring/status must be equal to one of the allowed values')
    const [, name, value] = /^user_metadata\['([^']+)'\]:'([^']*)'$/.exec(wanted.get('q') ?? '') ?? []
    if (wanted.has('q') && !name) return refuse(400, 'Bad Request', 'invalid query')
    return json(200, [...this.sessions.values()].filter((one) => one.account === account.key && (status === null || one.status === status) && (!name || one.asked.userMetadata?.[name] === value)).map((one) => this.told(one)))
  }

  private async make(account: BrowserbaseAccount, body: string): Promise<Response> {
    let asked: unknown
    try {
      asked = JSON.parse(body)
    } catch {
      return refuse(400, 'Bad Request', 'Body is not valid JSON')
    }
    const wrong = whatIsWrong(asked, account)
    if (wrong !== null) return refuse(400, 'Bad Request', wrong)
    const its = asked as Record<string, any>
    if (account.isOnHold) return json(402, { statusCode: 402, error: 'Payment Required', code: 'account_hold', message: 'Your account is on hold. Please update your payment method.' })
    const fault = this.fault('busy', 'slow', 'cut')
    if (fault === 'slow') await Bun.sleep(SLOW_MS)
    if (fault === 'busy' || this.open.filter((one) => one.account === account.key).length >= account.most) return refuse(429, 'Too Many Requests', `You've exceeded your max concurrent sessions limit (limited to ${account.most}). Please upgrade your plan.`)
    const session = this.begin(account, its)
    if (fault === 'cut') throw new Error('cut')
    return json(201, { ...this.told(session), connectUrl: `${this.address.replace(/^http/, 'ws')}/connect/${session.id}?signingKey=${session.word}`, seleniumRemoteUrl: 'http://127.0.0.1:1', signingKey: session.word })
  }

  private begin({ key }: BrowserbaseAccount, asked: Record<string, any>): BrowserbaseSession {
    const seconds = asked.timeout ?? 300
    const time = setTimeout(() => {
      this.timedOut++
      session.end('TIMED_OUT')
    }, seconds * 1000)
    const session: BrowserbaseSession = {
      id: crypto.randomUUID(), account: key, status: 'RUNNING', word: randomBytes(24).toString('base64url'), asked, endsAt: Date.now() + seconds * 1000, browser: null,
      end: (status = 'COMPLETED') => {
        if (session.status !== 'RUNNING') return
        clearTimeout(time)
        session.status = status
        session.browser?.line.close()
        session.browser?.process.kill('SIGKILL')
      },
    }
    this.sessions.set(session.id, session)
    this.made++
    return session
  }

  private filesOf(account: BrowserbaseAccount, wanted: URLSearchParams): Response {
    const id = wanted.get('sessionId')
    if (!id) return refuse(400, 'Bad Request', "querystring must have required property 'sessionId'")
    if (this.sessions.get(id)?.account !== account.key) return refuse(404, 'Not Found', 'Not Found')
    const all = [...this.downloads.values()].filter(({ session }) => session === id)
    return json(200, { downloads: all.slice(0, Number(wanted.get('limit') ?? 20)).map(told), total: all.length, limit: Number(wanted.get('limit') ?? 20), offset: 0 })
  }

  private sessionOf(path: string): BrowserbaseSession | null {
    const { pathname, searchParams } = new URL(path, 'http://browserbase')
    const session = this.sessions.get(/^\/connect\/([^/]+)$/.exec(pathname)?.[1] ?? '')
    return session?.status === 'RUNNING' && session.word === searchParams.get('signingKey') && session.browser === null && this.web !== null ? session : null
  }
  /** Is there a browser for this address, to which nobody has a line yet? */
  isLine(path: string): boolean {
    return this.sessionOf(path) !== null
  }

  /** The browser at the other end of a line. Null: there is none for this address. */
  async lineOf(path: string, asker: LineOfAsker): Promise<{ heard(text: string): void; closed(): void } | null> {
    const session = this.sessionOf(path)
    if (session === null || this.web === null) return null
    if (this.fault('deaf')) return { heard: () => {}, closed: () => session.end() }
    const isOld = this.fault('no_wall') !== null
    const folder = mkdtempSync(join(tmpdir(), 'made-up-browserbase-'))
    const browser = await begun(this.web, folder)
    session.browser = browser
    browser.process.on('exit', () => {
      asker.close()
      if (session.status === 'RUNNING') this.ended++
      session.end()
      browser.internet.close()
      setTimeout(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }), 30_000).unref()
    })
    browser.line.addEventListener('message', ({ data }) => {
      const text = String(data)
      asker.send(text)
      if (!text.includes('"Browser.downloadProgress"') || !text.includes('"completed"')) return
      const { filePath } = (JSON.parse(text) as { params: { filePath: string } }).params
      // a second one of the same name takes the place of the first in the folder, so each is taken as it is now
      if (filePath.startsWith(join(folder, 'downloads'))) this.keep(session.id, filePath, join(folder, `came-${this.kept++}`))
    })
    return {
      heard: (text) => {
        const said = JSON.parse(text) as { id: number; method: string; params?: Record<string, any>; sessionId?: string }
        if (isOld && said.method === 'Fetch.enable') return void asker.send(JSON.stringify({ id: said.id, error: { code: -32601, message: "'Fetch.enable' wasn't found" }, sessionId: said.sessionId }))
        // only what goes to this folder comes to their store. Any other one is a folder of the machine on which the browser runs
        if (said.method === 'Browser.setDownloadBehavior') said.params = { ...said.params, downloadPath: said.params?.downloadPath === 'downloads' ? join(folder, 'downloads') : join(folder, 'elsewhere') }
        browser.line.send(JSON.stringify(said))
      },
      closed: () => {
        if (session.status === 'RUNNING') this.ended++
        session.end()
      },
    }
  }

  /** A file that has come, a moment later in their store. */
  private keep(session: string, from: string, path: string): void {
    copyFileSync(from, path)
    const file = basename(from)
    const at = file.lastIndexOf('.')
    const id = crypto.randomUUID()
    const name = at > 0 ? `${file.slice(0, at)}-${Date.now()}${file.slice(at)}` : `${file}-${Date.now()}`
    setTimeout(() => this.downloads.set(id, { id, session, file: name, path, at: new Date().toISOString() }), FILE_MS)
  }
}

const told = ({ id, session, file, path, at }: Download) => ({ id, sessionId: session, filename: file, mimeType: 'application/octet-stream', size: statSync(path).size, checksum: '0'.repeat(64), createdAt: at })

function whatIsWrong(asked: unknown, { project, longestSeconds }: BrowserbaseAccount): string | null {
  if (!isObject(asked)) return 'body must be object'
  const unknown = Object.keys(asked).find((name) => !KNOWN.includes(name))
  if (unknown) return `body must NOT have additional properties (${unknown})`
  if (asked.projectId !== undefined && asked.projectId !== project) return 'Invalid projectId for this API key'
  const { timeout, region, browserSettings = {}, userMetadata = {} } = asked
  if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 60)) return 'body/timeout must be >= 60'
  if (timeout > 21_600) return 'body/timeout must be <= 21600'
  if (timeout > longestSeconds) return `The timeout is longer than your plan allows (${longestSeconds} seconds)`
  if (region !== undefined && !REGIONS.includes(region)) return 'body/region must be equal to one of the allowed values'
  if (!isObject(browserSettings) || (browserSettings.allowedDomains ?? []).some((one: unknown) => typeof one !== 'string' || !/^[a-z0-9.-]+$/i.test(one))) return 'body/browserSettings/allowedDomains must be a list of domains'
  if (!isObject(userMetadata) || JSON.stringify(userMetadata).length > 512) return 'body/userMetadata must be at most 512 characters'
  return null
}

/** Trusts the authority of the made-up web, and nobody else has to. */
function trust(home: string, authority: string): void {
  const store = join(home, '.pki', 'nssdb')
  mkdirSync(store, { recursive: true })
  writeFileSync(join(home, 'authority.pem'), authority)
  for (const args of [['-N', '--empty-password'], ['-A', '-t', 'C,,', '-n', 'made-up', '-i', join(home, 'authority.pem')]]) execFileSync('certutil', ['-d', `sql:${store}`, ...args], { stdio: 'ignore' })
}

async function begun({ program, proxy, authority }: WebOfBrowsers, home: string): Promise<MadeUpBrowser> {
  trust(home, authority)
  mkdirSync(join(home, 'downloads'))
  const { server: internet, port } = await internetOf(new URL(proxy))
  const child = spawn(program, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', `--user-data-dir=${join(home, 'profile')}`,
    // over there a browser goes into the web by itself, and not through a proxy of ours
    '--no-proxy-server', `--host-resolver-rules=MAP * 127.0.0.1:${port}, EXCLUDE 127.0.0.1`, '--remote-debugging-port=0', 'about:blank',
    // the first one: a machine may start each browser with one home for all, and there two that start together take the authority from each other
  ], { stdio: ['ignore', 'ignore', 'pipe'], env: { CHROMIUM_KEEP_HOME: '1', PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: 'C.UTF-8', TZ: 'UTC' } })
  const address = await new Promise<string>((resolve, reject) => {
    let said = ''
    child.stderr!.on('data', (piece: Buffer) => {
      const at = /ws:\/\/\S+/.exec((said += String(piece)))
      if (at) resolve(at[0])
    })
    child.on('exit', () => reject(new Error(`The browser did not begin: ${said.slice(-500)}`)))
  })
  const line = new WebSocket(address)
  await new Promise((done, fail) => {
    line.addEventListener('open', done)
    line.addEventListener('error', fail)
  })
  return { process: child, line, internet }
}

/** Every name leads here. The first bytes of a line say which machine is meant, and the made-up web answers for it, or counts it as one that nobody should have asked. */
async function internetOf(web: URL): Promise<{ server: Server; port: number }> {
  const server = createServer((line) => {
    line.on('error', () => line.destroy())
    line.once('data', (first: Buffer) => {
      const isEncrypted = first[0] === 0x16
      const host = (isEncrypted ? nameOf(first) : /^host: *([^\s:]+)/im.exec(first.toString('latin1'))?.[1]) ?? 'nameless.invalid'
      const onwards = connect(Number(web.port), web.hostname, () => onwards.write(`CONNECT ${host}:${isEncrypted ? 443 : 80} HTTP/1.1\r\nHost: ${host}\r\n\r\n`))
      onwards.once('data', (answer) => {
        if (!answer.toString('latin1').startsWith('HTTP/1.1 200')) return void line.destroy()
        onwards.write(first)
        line.pipe(onwards).pipe(line)
        line.resume()
      })
      onwards.on('error', () => line.destroy()).on('close', () => line.destroy())
      line.on('close', () => onwards.destroy())
      line.pause()
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { server, port: (server.address() as AddressInfo).port }
}

/** The name of the machine in the first message of an encrypted line: https://www.rfc-editor.org/rfc/rfc6066#section-3 */
function nameOf(hello: Buffer): string | undefined {
  try {
    // record 5, kind and length 4, version 2, random 32
    let at = 43
    at += 1 + hello.readUInt8(at)
    at += 2 + hello.readUInt16BE(at)
    at += 1 + hello.readUInt8(at)
    for (at += 2; at + 4 <= hello.length; at += 4 + hello.readUInt16BE(at + 2)) if (hello.readUInt16BE(at) === 0) return hello.toString('latin1', at + 9, at + 9 + hello.readUInt16BE(at + 7))
  } catch {
    // it is shorter than it says
  }
  return undefined
}
