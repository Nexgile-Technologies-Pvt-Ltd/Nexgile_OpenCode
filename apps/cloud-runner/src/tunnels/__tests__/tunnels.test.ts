/**
 * The runner's end of the lines that platform-api brings (CLI-4, `tunnels/index.ts`), on the runner's own RPC server and with real WebSockets: which tokens open one, what
 * goes over it, and how it ends. The shells behind it are the test's own.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { PREVIEW_CALL_TOKEN_TYP, TUNNEL_CALL_NOT_ALLOWED, TUNNEL_CALL_PATH, TUNNEL_CALL_SIGN_IN_HEADER, TUNNEL_CALL_TOKEN_HEADER, TUNNEL_CALL_TOKEN_TYP } from '@nexgile/platform-client/internal'
import { TUNNEL_CLOSED_WITH_NO, TUNNEL_LINE } from '@nexgile/platform-client/tunnel-line'
import { WsRpcServer } from '@nexgile/server-core/transport'
import type { JwksCache } from '../../jwks.ts'
import { clearSecretValues, setLogWriters } from '../../log.ts'
import { createPlatformApi } from '../../platform-api.ts'
import { RunnerTunnels, tunnelAsker, tunnelTokenVerifier, type RunnerTunnelsOptions } from '../index.ts'
import type { Entered, GoneWhy, PersonShells, ShellLine, Visitor } from '../shells.ts'

const [ORG, WS, RUNNER, EDDIE] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
const ISSUER = 'https://platform.example.test'
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

let lines: string[] = []
let restoreLog: () => void
let keys: Awaited<ReturnType<typeof generateKeyPair>>
let stranger: Awaited<ReturnType<typeof generateKeyPair>>
let jwks: JwksCache
let echo: net.Server
const close: Array<() => void> = []

beforeAll(async () => {
  restoreLog = setLogWriters({ debug: l => lines.push(l), info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  keys = await generateKeyPair('EdDSA', { extractable: true })
  stranger = await generateKeyPair('EdDSA', { extractable: true })
  const set = createLocalJWKSet({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'one', alg: 'EdDSA', use: 'sig' }] })
  jwks = { keySet: async () => set, refetchForUnknownKid: async () => set } as unknown as JwksCache
  echo = net.createServer({ allowHalfOpen: true }, (socket) => { socket.on('error', () => {}); socket.pipe(socket) })
  await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve))
})
afterAll(() => { restoreLog(); clearSecretValues(); echo.close() })
afterEach(() => { for (const end of close.splice(0)) end(); lines = [] })

interface Change { claims?: Record<string, unknown>; typ?: string; key?: CryptoKey; seconds?: number; issued?: number; signIn?: unknown }
function token({ claims, typ, key, seconds = 60, issued = 0, signIn }: Change = {}): Promise<string> {
  const at = Math.floor(Date.now() / 1000) + issued
  const all = { iss: ISSUER, aud: `nexgile-runner:${WS}`, sub: EDDIE, person: EDDIE, org: ORG, ws: WS, rid: RUNNER, scope: 'tunnel', host: 'shop-demo', to: { kind: 'port', port: 5432 }, ticket: randomUUID(), jti: randomUUID(), iat: at, exp: at + seconds, ...claims }
  return new SignJWT(all).setProtectedHeader({ alg: 'EdDSA', typ: typ ?? TUNNEL_CALL_TOKEN_TYP, kid: 'one', ...(signIn !== undefined && { [TUNNEL_CALL_SIGN_IN_HEADER]: signIn }) }).sign(key ?? keys.privateKey)
}

const connect = async (): Promise<net.Socket> => {
  const socket = net.connect({ port: (echo.address() as net.AddressInfo).port, host: '127.0.0.1', allowHalfOpen: true })
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()))
  return socket
}

interface Seen { visitors: Array<[Visitor, string | number]>; bytes: [number, number]; over: boolean[]; streams: Duplex[]; gone: (why: GoneWhy) => void }

async function start(more: Partial<RunnerTunnelsOptions> = {}, answer?: () => Promise<Entered>) {
  const seen: Seen = { visitors: [], bytes: [0, 0], over: [], streams: [], gone: () => {} }
  const enter = async (visitor: Visitor, to: string | number): Promise<Entered> => {
    seen.visitors.push([visitor, to])
    if (answer) return answer()
    const stream = await connect()
    seen.streams.push(stream)
    const line: ShellLine = { bytes: (up, down) => { seen.bytes[0] += up; seen.bytes[1] += down }, over: (mayNot = false) => { seen.over.push(mayNot) }, onGone: (listener) => { seen.gone = listener } }
    return { stream, line, ...(typeof to === 'string' ? { hostKey: KEY, user: 'nexgile' } : { what: 'postgres' as const }) }
  }
  const shells = { ssh: enter, port: enter } as unknown as PersonShells
  const tunnels = new RunnerTunnels({ verify: tunnelTokenVerifier({ jwks, issuer: ISSUER, workspaceId: WS, runnerId: RUNNER }), shells: () => shells, isOn: () => true, isReady: () => true, isLeaving: () => false, ...more })
  const server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async () => false, serverId: 'test', httpHandler: (_req, res) => { res.writeHead(426); res.end() }, takeUpgrade: (req, socket, head) => tunnels.upgrade(req, socket, head) })
  await server.listen()
  close.push(() => server.close())
  return { tunnels, seen, url: `ws://127.0.0.1:${server.port}${TUNNEL_CALL_PATH}` }
}

interface Line { ws: WebSocket; said: Array<Record<string, unknown>>; bytes: () => Buffer; closed: Promise<{ code: number; reason: string }> }
async function dial(url: string, held: string | null): Promise<Line> {
  const ws = new WebSocket(url, { headers: held === null ? {} : { [TUNNEL_CALL_TOKEN_HEADER]: held } } as never)
  ws.binaryType = 'nodebuffer'
  const said: Line['said'] = []
  const parts: Buffer[] = []
  ws.onmessage = ({ data }) => { if (typeof data === 'string') said.push(JSON.parse(data)); else parts.push(data as unknown as Buffer) }
  const closed = new Promise<{ code: number; reason: string }>((resolve) => { ws.onclose = ({ code, reason }) => resolve({ code, reason }) })
  close.push(() => ws.close())
  await new Promise<void>((resolve) => { ws.onopen = () => resolve(); void closed.then(() => resolve()) })
  return { ws, said, bytes: () => Buffer.concat(parts), closed }
}
const until = async (isSo: () => boolean, what = 'it') => {
  for (const end = Date.now() + 4_000; !isSo();) {
    if (Date.now() > end) throw new Error(`${what} did not happen`)
    await Bun.sleep(5)
  }
}
const opened = async (url: string, change?: Change): Promise<Line> => {
  const line = await dial(url, await token(change))
  await until(() => line.said.length > 0, 'an answer')
  return line
}

describe('a line to this workspace', () => {
  it('opens with the platform\'s token for one port, brings bytes both ways, and closes when both sides have ended', async () => {
    const { url, seen, tunnels } = await start()
    const { ws, said, bytes, closed } = await opened(url)
    expect(said).toEqual([{ t: 'open', what: 'postgres' }])
    expect(seen.visitors).toEqual([[{ holder: EDDIE, person: EDDIE, host: 'shop-demo' }, 5432]])
    const sent = randomBytes(300_000)
    for (let at = 0; at < sent.length; at += 100_000) ws.send(sent.subarray(at, at + 100_000))
    await until(() => bytes().length === sent.length, 'the echo')
    expect(bytes().equals(sent)).toBe(true)
    expect(tunnels.open()).toBe(1)
    ws.send('{"t":"end"}')
    expect(await closed).toEqual({ code: 1000, reason: '' })
    expect(said.at(-1)).toEqual({ t: 'end' })
    await until(() => seen.over.length === 1, 'the end')
    expect([seen.bytes, seen.over, tunnels.open()]).toEqual([[300_000, 300_000], [false], 0])
  })

  it('says for SSH by which key one knows the workspace, and who one is there', async () => {
    const { url, seen } = await start()
    const { said } = await opened(url, { claims: { to: { kind: 'ssh', key: KEY }, person: undefined } })
    expect(said).toEqual([{ t: 'open', hostKey: KEY, user: 'nexgile' }])
    // a service token: nobody's name
    expect(seen.visitors).toEqual([[{ holder: EDDIE, person: null, host: 'shop-demo' }, KEY]])
  })

  it('knows from the token with which sign-in somebody came, and opens also without one that it can read', async () => {
    const { url, seen } = await start()
    const signIn = { user: EDDIE, by: { grant: randomUUID(), family: randomUUID() }, isOwn: true }
    for (const said of [signIn, { ...signIn, by: { token: randomUUID() } }, 'somebody', { user: EDDIE }]) expect((await opened(url, { signIn: said })).said[0]).toMatchObject({ t: 'open' })
    expect(seen.visitors.map(([visitor]) => visitor.signIn)).toEqual([signIn, { ...signIn, by: { token: expect.any(String) } }, undefined, undefined])
  })

  it('can be asked about again at the platform, which may be away or older', async () => {
    let status = 200
    const heard: unknown[] = []
    const platform = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (request) => {
      heard.push([request.method, new URL(request.url).pathname, request.headers.get('authorization'), await request.json()])
      return Response.json(status === 200 ? { may: [true, false] } : { error: { code: 'not_found', message: 'no' } }, { status })
    } })
    close.push(() => void platform.stop(true))
    const ask = tunnelAsker(createPlatformApi({ baseUrl: `http://127.0.0.1:${platform.port}`, retries: 0, timeoutMs: 1_000 }), () => 'nrs_test')
    const signIns = [{ user: EDDIE, by: { token: randomUUID() }, isOwn: false }, { user: EDDIE, by: { grant: randomUUID(), family: randomUUID() }, isOwn: true }]
    expect(await ask(signIns)).toEqual([true, false])
    expect(heard).toEqual([['POST', '/internal/v1/runner/tunnels', 'Bearer nrs_test', { signIns }]])
    status = 404
    await expect(ask(signIns)).rejects.toThrow()
  })

  it('only looks, when that was asked', async () => {
    const { url, seen } = await start()
    const { said, closed } = await opened(url, { claims: { to: { kind: 'port', port: 5432, look: true } } })
    expect([said, (await closed).code]).toEqual([[{ t: 'open', what: 'postgres' }], 1000])
    expect([seen.over, seen.streams[0]!.destroyed]).toEqual([[false], true])
  })

  it('opens with no other token: none, one of another purpose, key, workspace, runner or time, and none twice', async () => {
    const { url, seen } = await start()
    const used = await token()
    const wrong: Array<[string, string | null]> = [
      ['none', null], ['nothing', 'x.y.z'], ['a preview\'s', await token({ typ: PREVIEW_CALL_TOKEN_TYP })], ['a stranger\'s', await token({ key: stranger.privateKey })],
      ['another workspace\'s', await token({ claims: { ws: randomUUID() } })], ['another audience', await token({ claims: { aud: `nexgile-runner:${randomUUID()}` } })], ['another runner\'s', await token({ claims: { rid: randomUUID() } })],
      ['an old one', await token({ issued: -200 })], ['one of tomorrow', await token({ issued: 3_600 })], ['one for an hour', await token({ seconds: 3_600 })], ['a port of the system', await token({ claims: { to: { kind: 'port', port: 22 } } })],
      ['another scope', await token({ claims: { scope: 'preview' } })], ['a key with options', await token({ claims: { to: { kind: 'ssh', key: `command="x" ${KEY}` } } })], ['two keys', await token({ claims: { to: { kind: 'ssh', key: `${KEY}\n${KEY}` } } })],
      ['a name with a line', await token({ claims: { host: 'a\nb' } })],
    ]
    for (const [name, one] of wrong) {
      const { said, closed } = await dial(url, one)
      const { code, reason } = await closed
      expect([name, said, code, reason]).toEqual([name, [{ t: 'no', why: 'failed' }], TUNNEL_CLOSED_WITH_NO, 'failed'])
    }
    expect(seen.visitors).toEqual([])
    const first = await dial(url, used)
    await until(() => first.said.length > 0)
    expect((await (await dial(url, used)).closed).reason).toBe('failed')
    expect(seen.visitors).toHaveLength(1)
    // no other address of the port is this one's
    const elsewhere = await dial(`${url}/x`, await token())
    await Bun.sleep(100)
    expect([elsewhere.said, seen.visitors.length]).toEqual([[], 1])
  })

  it('takes a person\'s ticket for SSH once, and one for a port again and again', async () => {
    const { url } = await start()
    const ticket = randomUUID()
    const ssh = { claims: { ticket, to: { kind: 'ssh', key: KEY } } }
    expect((await opened(url, ssh)).said[0]).toMatchObject({ t: 'open' })
    expect((await opened(url, ssh)).said).toEqual([{ t: 'no', why: 'ticket' }])
    const port = { claims: { ticket: randomUUID() } }
    for (let i = 0; i < 3; i++) expect((await opened(url, port)).said[0]).toMatchObject({ t: 'open' })
  })

  it('says that the workspace starts, and opens when it is there; and why there is nothing', async () => {
    let isReady = false
    const { url } = await start({ isReady: () => isReady })
    const early = await opened(url)
    expect(early.said).toEqual([{ t: 'waking' }])
    isReady = true
    await until(() => early.said.length === 2)
    expect(early.said[1]).toMatchObject({ t: 'open' })

    expect((await opened((await start({ isOn: () => false })).url)).said).toEqual([{ t: 'no', why: 'off' }])
    // it was switched on a moment ago and the runner did not hear of it yet: it asks, and only then says no
    let isOn = false
    let asked = 0
    const late = await opened((await start({ isOn: () => isOn, hearWhatIsOn: async () => { asked++; await Bun.sleep(20); isOn = true } })).url)
    expect([late.said[0]?.t, asked]).toEqual(['open', 1])
    expect((await opened((await start({ isOn: () => false, hearWhatIsOn: async () => { asked++ } })).url)).said).toEqual([{ t: 'no', why: 'off' }])
    // whoever did not come from the platform has it ask for nothing
    const stranger = await dial((await start({ isOn: () => false, hearWhatIsOn: async () => { asked++ } })).url, 'no.token.atall')
    await stranger.closed
    expect(asked).toBe(2)
    expect((await opened((await start({ isReady: () => false, isLeaving: () => true })).url)).said).toEqual([{ t: 'no', why: 'workspace_stopped' }])
    // its ticket is good for the next runner, and here as long as nothing came of it
    let isLeaving = true
    const { url: leaves } = await start({ isLeaving: () => isLeaving })
    const ticket = randomUUID()
    expect((await opened(leaves, { claims: { to: { kind: 'ssh', key: KEY }, ticket } })).said).toEqual([{ t: 'no', why: 'workspace_stopped' }])
    isLeaving = false
    expect((await opened(leaves, { claims: { to: { kind: 'ssh', key: KEY }, ticket } })).said).toMatchObject([{ t: 'open' }])
    expect((await opened(leaves, { claims: { to: { kind: 'ssh', key: KEY }, ticket } })).said).toEqual([{ t: 'no', why: 'ticket' }])
    expect((await opened((await start({ shells: () => null })).url)).said).toEqual([{ t: 'no', why: 'failed' }])
    expect((await opened((await start({ verify: null })).url)).said).toEqual([{ t: 'no', why: 'failed' }])
    expect((await opened((await start({}, async () => ({ no: 'nothing_there' }))).url)).said).toEqual([{ t: 'no', why: 'nothing_there' }])
    const broken = await opened((await start({}, async () => { throw new Error('a secret path') })).url)
    expect([broken.said, await broken.closed]).toEqual([[{ t: 'no', why: 'failed' }], { code: TUNNEL_CLOSED_WITH_NO, reason: 'failed' }])
  })

  it('ends with the platform\'s word that the person may not be there, with what it leads to, and with a sender who does not keep to the rules', async () => {
    const { url, seen } = await start()
    const lost = await opened(url)
    lost.ws.close(TUNNEL_CALL_NOT_ALLOWED)
    await until(() => seen.over.length === 1)
    expect([seen.over, seen.streams[0]!.destroyed]).toEqual([[true], true])

    const gone = await opened(url)
    seen.gone('workspace_stopped')
    expect(await gone.closed).toEqual({ code: TUNNEL_CLOSED_WITH_NO, reason: 'workspace_stopped' })
    expect(gone.said.at(-1)).toEqual({ t: 'no', why: 'workspace_stopped' })

    const cut = await opened(url)
    ;(seen.streams[2] as net.Socket).resetAndDestroy()
    expect((await cut.closed).code).toBe(1000)

    const loud = await opened(url)
    loud.ws.send('{"t":"open"}')
    expect(await loud.closed).toEqual({ code: TUNNEL_CLOSED_WITH_NO, reason: 'protocol' })
    const big = await opened(url)
    big.ws.send(new Uint8Array(TUNNEL_LINE.frameBytes + 1))
    expect((await big.closed).code).not.toBe(1000)
    await until(() => seen.over.length === 5)
    expect(seen.over).toEqual([true, false, false, false, false])
  })

  it('refuses who speaks before it is open', async () => {
    const { url, seen } = await start({ isReady: () => false })
    const { ws, closed } = await dial(url, await token())
    ws.send('early')
    expect((await closed).reason).toBe('protocol')
    expect(seen.visitors).toEqual([])
  })

  it('writes ids, counts and times into the log, and never a key or what was said', async () => {
    const { url } = await start()
    const { ws, closed } = await opened(url, { claims: { to: { kind: 'ssh', key: KEY } } })
    ws.send(Buffer.from('a very secret word'))
    ws.send('{"t":"end"}')
    await closed
    await until(() => lines.some((line) => line.includes('"closed"')), 'the line of the log')
    const line = lines.find((one) => one.includes('ssh.connection'))!
    expect(JSON.parse(line.slice(line.indexOf('{')))).toMatchObject({ person: EDDIE, kind: 'ssh', result: 'closed', up: 18, down: 18 })
    expect(lines.join('\n')).not.toMatch(/secret|AAAAC3/)
  })
})
