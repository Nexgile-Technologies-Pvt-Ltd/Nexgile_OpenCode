/**
 * Nexgile Cloud for a computer that lets it use folders (CLI-7): the sign-in of `fake-specs-cloud.ts`, the routes of `computers.*` and the line of the computer at one
 * address. It reads what the app sends with the schemas of the real one, and a request or a message that does not fit fails the test. The real one is tried with the
 * app's code in `apps/platform-api/test/integration/computers.integration.ts`, and with the whole app in `cloud-folders-live.e2e.ts`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { type WebSocket, WebSocketServer } from 'ws'
import { type Computer, type ComputerReach, ShareComputerRequest } from '@nexgile/platform-client'
import { COMPUTER_LINE_CLOSED, COMPUTER_LINE_PATH, type ComputerDo, type ComputerNoSaid, type ComputerSaid, FromComputer, type ToComputer } from '@nexgile/platform-client/computer-line'
import { FAKE_ORG, FakeSpecsCloud, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './fake-specs-cloud'

export interface Came { said?: ComputerSaid; no?: ComputerNoSaid; /** The line broke before an answer. */ isGone?: true; content: string; /** Its person was asked. */ asked: boolean }

export class FoldersCloud extends FakeSpecsCloud {
  reach: ComputerReach = 'commands'
  /** What the app shared, the newest last. */
  readonly shares: Array<{ id: string; secret: string; request: ShareComputerRequest; until: string; isStopped: boolean }> = []
  /** The sign-in is over at the next share. */
  isSignInOver = false
  /** What did not fit. */
  readonly wrong: string[] = []
  private computerLine: { socket: WebSocket; id: string } | null = null
  private readonly underWay = new Map<string, { came: Came; parts: Buffer[]; end(came: Came): void }>()

  get isThere(): boolean { return this.computerLine !== null }
  private get open() { return this.shares.filter((one) => !one.isStopped && Date.parse(one.until) > Date.now()) }

  override async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const at = /^\/api\/v1\/orgs\/([^/]+)\/computers(?:\/([^/]+))?$/.exec(url.pathname)
    if (!at) return super.handle(request)
    if (!/^Bearer ngat_api_/.test(request.headers.get('authorization') ?? '')) return Response.json({ error: { code: 'unauthenticated', message: 'Sign in.' } }, { status: 401 })
    if (at[1] !== FAKE_ORG.id) return Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    const id = at[2]
    if (request.method === 'GET' && !id) return Response.json({ computers: this.open.map((one) => this.computerOf(one)), reach: this.reach, mayChangeRules: true })
    if (request.method === 'DELETE' && id) {
      this.stop(id)
      return Response.json({ stopped: true })
    }
    if (request.method !== 'POST' || id) return Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    if (this.isSignInOver) return Response.json({ error: { code: 'unauthenticated', message: 'Sign in.' } }, { status: 401 })
    const body = ShareComputerRequest.safeParse(await request.json())
    if (!body.success) {
      this.wrong.push(`share: ${body.error.message}`)
      return Response.json({ error: { code: 'invalid_request', message: 'Wrong.' } }, { status: 400 })
    }
    for (const one of this.open) this.stop(one.id)
    const made = { id: randomUUID(), secret: randomBytes(32).toString('base64url'), request: body.data, until: new Date(Date.now() + body.data.hours * 3_600_000).toISOString(), isStopped: false }
    this.shares.push(made)
    return Response.json({ computer: this.computerOf(made), secret: made.secret }, { status: 201 })
  }

  private computerOf({ id, request, until }: (typeof this.shares)[number]): Computer {
    return { id, name: request.name, system: request.system, isThere: this.computerLine?.id === id, mayWrite: request.mayWrite, mayRun: request.mayRun, until, sharedAt: new Date().toISOString(), usedAt: null }
  }

  /** As the web app does it. */
  stop(id = this.open.at(-1)!.id): void {
    const share = this.shares.find((one) => one.id === id)
    if (share) share.isStopped = true
    if (this.computerLine?.id === id) this.computerLine.socket.close(COMPUTER_LINE_CLOSED.over, 'over')
  }

  /** The line breaks, as when the computer comes into another network. */
  breaks(): void { this.computerLine?.socket.terminate() }

  connected(socket: WebSocket): void {
    let mine: string | null = null
    const over = () => {
      if (!mine || this.computerLine?.socket !== socket) return
      this.computerLine = null
      for (const [id, { end, came }] of this.underWay) {
        this.underWay.delete(id)
        end({ ...came, isGone: true })
      }
    }
    socket.on('close', over)
    socket.on('message', (data) => {
      const read = FromComputer.safeParse(JSON.parse(data.toString()))
      if (!read.success) return void this.wrong.push(`line: ${read.error.message}`)
      const said = read.data
      if (said.t === 'hello') {
        const share = this.open.find((one) => one.id === said.computerId && one.secret === said.secret)
        if (!share) return socket.close(COMPUTER_LINE_CLOSED.over, 'over')
        mine = share.id
        this.computerLine = { socket, id: share.id }
        return this.send({ t: 'welcome', until: share.until, organisation: FAKE_ORG.name })
      }
      if (!mine) return void this.wrong.push('it spoke before it said who it is')
      if (said.t === 'pong') return
      const call = this.underWay.get(said.id)
      if (!call) return
      if (said.t === 'busy') call.came.asked ||= said.asks
      else if (said.t === 'part') call.parts.push(Buffer.from(said.data, 'base64'))
      else {
        this.underWay.delete(said.id)
        call.end({ ...call.came, content: Buffer.concat(call.parts).toString('utf8'), ...(said.t === 'said' ? { said: said.said } : { no: said.no }) })
      }
    })
  }

  private send(message: ToComputer): void { this.computerLine?.socket.send(JSON.stringify(message)) }

  /** A chat of the person asks for something. */
  ask(what: ComputerDo, { content, chat = 'Numbers for Monday' }: { content?: string; chat?: string } = {}): Promise<Came> {
    if (!this.computerLine) return Promise.resolve({ isGone: true, content: '', asked: false })
    const id = randomUUID()
    return new Promise((end) => {
      this.underWay.set(id, { came: { content: '', asked: false }, parts: [], end })
      this.send({ t: 'call', id, what, from: { sessionId: '261231-quiet-owl', chat, workspace: 'office' } })
      if (content !== undefined) this.send({ t: 'part', id, data: Buffer.from(content).toString('base64') })
    })
  }

  write(path: string, content: string, expects: string | null): Promise<Came> {
    return this.ask({ do: 'write', path, expects, bytes: Buffer.byteLength(content), sha256: sha(content) }, { content })
  }
}
export const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

export async function startFoldersCloud(): Promise<Omit<ServedFakeSpecsCloud, 'cloud'> & { cloud: FoldersCloud }> {
  const cloud = new FoldersCloud()
  const served = await startFakeSpecsCloud(cloud)
  const lines = new WebSocketServer({ noServer: true })
  served.server.on('upgrade', (request, socket, head) => {
    if (new URL(request.url ?? '/', served.address).pathname !== COMPUTER_LINE_PATH) return socket.destroy()
    lines.handleUpgrade(request, socket, head, (ws) => cloud.connected(ws))
  })
  return { ...served, cloud }
}
