/** A system on a server of the company, whose certificate only the company itself has signed (#2148): n8n, as the machines in its network reach it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { DEV_N8N, n8nKey, n8nPassphrase } from '../../../../../../infra/dev/fake-apps/n8n.ts'
import type { ToolOutcome } from '../../../contracts/index.ts'
import { type Company, hasOpenssl, openCompany } from '../../../testing/index.ts'

const LOGIN = 'runtime:made-up-password'
let company: Company
let apps: FakeApps
let server: Bun.Server<undefined>
const seen: string[] = []

beforeAll(async () => {
  const opened = await openCompany({ names: [DEV_N8N.own], login: LOGIN })
  if (!opened) return
  company = opened
  apps = await startFakeApps({ port: 0 })
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1', tls: company.server,
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      seen.push(`${request.method} ${host}${pathname.replace(/[A-Za-z0-9]{16}$/, '…')}`)
      const answer = await fetch(`${apps.url}/${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(request.method !== 'GET' && { body: await request.arrayBuffer() }) })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? '' } })
    },
  })
  company.leadTo(server.port!)
})
afterAll(async () => {
  await server?.stop(true)
  await apps?.stop()
  company?.close()
})
beforeEach(() => void (seen.length = 0))

const runs = (): number => (apps.state('n8n') as any).sites.globex.runs.length
async function both(network: object = {}, more: object = {}): Promise<{ read: ToolOutcome; write: ToolOutcome }> {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'call-from-company.ts')], {
    // nothing of this machine's own environment, whose proxy would answer instead
    env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), PROXY_LOGIN: LOGIN },
    stdin: new Blob([JSON.stringify({
      network: { proxy: company.address, proxyLogin: { env: 'PROXY_LOGIN' }, certificates: [join(company.dir, 'ca.pem')], ...network }, settings: { app: 'n8n', sign_in: 'key', fields: { host: DEV_N8N.own }, ...more },
      secret: JSON.stringify({ key: n8nKey('globex'), signing_key: n8nPassphrase('globex') }), read: ['list-workflows', {}], write: ['start-workflow', { workflow: 'Write an invoice', values: [{ name: 'customer', value: 'Northwind' }] }],
    })]),
    stdout: 'pipe', stderr: 'pipe',
  })
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(errors)
  return JSON.parse(out) as { read: ToolOutcome; write: ToolOutcome }
}

describe.skipIf(!hasOpenssl)('n8n on a server of the company', () => {
  test('answers and starts a workflow when the Runtime knows who signs the certificates of the company', async () => {
    const before = runs()
    const { read, write } = await both()
    expect([read.kind, write]).toMatchObject(['done', { kind: 'done', output: { run: expect.stringMatching(/^\d+$/) } }])
    expect(runs()).toBe(before + 1)
    expect(seen.every((one) => one.includes(` ${DEV_N8N.own}/`))).toBe(true)
  }, 30_000)

  test('is not trusted without that, nothing gets there, and the words say what to do', async () => {
    const before = runs()
    const { read, write } = await both({ certificates: [] })
    for (const outcome of [read, write]) {
      expect(outcome).toMatchObject({ kind: 'not_sent', code: 'not_trusted' })
      expect((outcome as { message: string }).message).toMatch(/certificate/)
    }
    expect([runs(), seen]).toEqual([before, []])
  }, 30_000)

  test('its connection can name the authority itself, also where the rest of the network does not know it', async () => {
    const before = runs()
    const { read, write } = await both({ certificates: [] }, { ca: await Bun.file(join(company.dir, 'ca.pem')).text() })
    expect([read.kind, write.kind, runs()]).toEqual(['done', 'done', before + 1])
  }, 30_000)

  test('with another authority in the connection nothing gets there, even where the network would trust it', async () => {
    const other = await openCompany({ names: ['other.example.test'], login: LOGIN })
    try {
      const { read, write } = await both({}, { ca: await Bun.file(join(other!.dir, 'ca.pem')).text() })
      for (const outcome of [read, write]) expect(outcome).toMatchObject({ kind: 'not_sent', code: 'not_trusted', message: expect.stringContaining('names the authority in "ca"') })
      expect(seen).toEqual([])
    } finally {
      other?.close()
    }
  }, 30_000)
})
