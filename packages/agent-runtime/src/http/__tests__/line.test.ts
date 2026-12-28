/** A line that stays open, such as the one to a chat program, takes the same way outside as every call: over the proxy of the company, with its login and its own authority. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type Company, hasOpenssl, openCompany } from '../../testing/index.ts'

const PASSWORD = 'p@ss:MARKER-7d2/word'
const HOST = 'wss-primary.slack.com'

let company: Company | null
let server: Bun.Server<undefined> | undefined

beforeAll(async () => {
  company = await openCompany({ names: [HOST], login: `runtime:${PASSWORD}` })
  if (!company) return
  server = Bun.serve<undefined>({
    port: 0, hostname: '127.0.0.1', tls: company.server,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response(null, { status: 426 })),
    websocket: { open: (socket) => void socket.send('hello'), message: (socket, text) => void socket.send(`answer to ${text}`) },
  })
  company.leadTo(server.port!)
})
afterAll(async () => {
  await server?.stop(true)
  company?.close()
})
beforeEach(() => {
  if (company) company.asked.length = 0
})

async function talk(network: object, { address = `wss://${HOST}/link?ticket=1`, env = {} }: { address?: string; env?: Record<string, string> } = {}): Promise<{ said: unknown; all: string }> {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'line-through-proxy.ts')], {
    // Nothing of this machine's own environment, whose proxy would answer instead
    env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), PROXY_LOGIN: `runtime:${PASSWORD}`, ...env },
    stdin: new Blob([JSON.stringify({ network, address })]), stdout: 'pipe', stderr: 'pipe',
  })
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(errors)
  return { said: JSON.parse(out), all: out + errors }
}

describe.skipIf(!hasOpenssl)('a line over a proxy with a login that opens TLS with its own certificate', () => {
  const network = () => ({ proxy: company!.address, proxyLogin: { env: 'PROXY_LOGIN' }, certificates: [join(company!.dir, 'ca.pem')] })

  test('both sides talk, and nobody reads the login', async () => {
    const { said, all } = await talk(network())
    expect(said).toBe('answer to question')
    expect(company!.asked).toEqual([{ host: `${HOST}:443`, allowed: true }])
    expect(all).not.toContain('MARKER')
  })

  test('a wrong login, and an authority that nobody knows: there is no line', async () => {
    expect((await talk(network(), { env: { PROXY_LOGIN: 'runtime:another' } })).said).toBe('nothing')
    expect(company!.asked).toEqual([{ host: `${HOST}:443`, allowed: false }])
    expect((await talk({ ...network(), certificates: [] })).said).toBe('nothing')
  })

  test('the proxy of the environment holds as well, and a host in noProxy is reached without it', async () => {
    const address = new URL(company!.address)
    Object.assign(address, { username: 'runtime', password: encodeURIComponent(PASSWORD) })
    expect((await talk({ certificates: [join(company!.dir, 'ca.pem')] }, { env: { HTTPS_PROXY: address.href } })).said).toBe('answer to question')
    expect(company!.asked).toHaveLength(1)
    expect((await talk({ ...network(), noProxy: ['127.0.0.1'] }, { address: `wss://127.0.0.1:${server!.port}/link` })).said).toBe('answer to question')
    expect(company!.asked).toHaveLength(1)
  })
})
