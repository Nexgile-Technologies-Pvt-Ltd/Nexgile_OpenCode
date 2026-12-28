/** The connector in the network of a company: through a proxy that wants a password and shows a certificate of the company's own authority. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { KeyObject } from 'node:crypto'
import { join } from 'node:path'
import type { ToolOutcome } from '../../../contracts/index.ts'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../../../../../../infra/dev/certificates.ts'
import { hasOpenssl, openCompany, type Company } from '../../../testing/index.ts'
import { closedPort } from './world.ts'

const PASSWORD = 'p@ss:MARKER-91/word'
const CONNECTION = { url: 'https://ledger.example.test/api', sign_in: { oauth: { token_url: 'https://login.example.test/token', client_id: 'made-up' } } }
let company: Company
let server: Bun.Server<undefined>
const seen: string[] = []

beforeAll(async () => {
  const opened = await openCompany({ names: ['ledger.example.test', 'login.example.test'], login: `runtime:${PASSWORD}` })
  if (!opened) return
  company = opened
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: company.server,
    fetch(request) {
      const { host, pathname } = new URL(request.url)
      seen.push(`${request.method} ${host}${pathname} ${request.headers.get('authorization')?.split(' ')[0]}`)
      if (pathname === '/token') return Response.json({ access_token: 'made-up-token', token_type: 'Bearer', expires_in: 300 })
      return Response.json({ id: 'made-up', proxy: request.headers.get('proxy-authorization') })
    },
  })
  company.leadTo(server.port!)
})
afterAll(async () => {
  await server?.stop(true)
  company?.close()
})
beforeEach(() => {
  seen.length = 0
  if (company) company.asked.length = 0
})

async function callBoth(network: object = {}, login = `runtime:${PASSWORD}`, sign_in: object | string = CONNECTION.sign_in, more: object = {}, secret = 'made-up-secret'): Promise<{ read: ToolOutcome; write: ToolOutcome }> {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'call-from-company.ts')], {
    // Nothing of this machine's own environment, whose proxy would answer instead
    env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), PROXY_LOGIN: login },
    stdin: new Blob([JSON.stringify({ network: { proxy: company.address, proxyLogin: { env: 'PROXY_LOGIN' }, certificates: [join(company.dir, 'ca.pem')], ...network }, connection: { ...CONNECTION, sign_in, ...more }, secret })]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(errors)
  expect(out + errors).not.toContain('MARKER')
  return JSON.parse(out) as { read: ToolOutcome; write: ToolOutcome }
}

describe.skipIf(!hasOpenssl)('from the network of a company', () => {
  test('the token, the read and the write go through the proxy with its password, and the login of the proxy goes no further', async () => {
    const done = { kind: 'done', output: { id: 'made-up', proxy: null } }
    expect(await callBoth()).toMatchObject({ read: done, write: done })
    expect(seen).toEqual(['POST login.example.test/token Basic', 'GET ledger.example.test/api/invoices/inv-1 Bearer', 'POST ledger.example.test/api/refunds Bearer'])
    expect(new Set(company.asked.map(({ host }) => host))).toEqual(new Set(['login.example.test:443', 'ledger.example.test:443']))
    expect(company.asked.every(({ allowed }) => allowed)).toBe(true)
  }, 30_000)

  test('a proxy that takes only the sign-in of a Windows machine: the message says which, and what helps', async () => {
    const windows = await openCompany({ names: ['ledger.example.test'], login: 'nobody:has this', offers: ['Negotiate', 'NTLM'] })
    try {
      const { read, write } = await callBoth({ proxy: windows!.address }, undefined, { header: 'X-Api-Key' })
      const message = 'The proxy on the way to the system "ledger" takes only a login with Negotiate or NTLM. The Runtime has a name with a password (Basic). Ask for that way, or for a rule that lets this machine through without a login.'
      expect([read, write]).toEqual([{ kind: 'not_sent', code: 'proxy_refused', message }, { kind: 'not_sent', code: 'proxy_refused', message }])
    } finally {
      windows?.close()
    }
  }, 30_000)

  test('what the proxy or the certificate stops was not sent', async () => {
    const nowhere = `http://127.0.0.1:${await closedPort()}`
    const stops: [string, object, string | undefined][] = [['proxy_refused', {}, 'runtime:another'], ['not_trusted', { certificates: [] }, undefined], ['not_reachable', { proxy: nowhere }, undefined]]
    await Promise.all(stops.map(async ([code, network, login]) => {
      // the first is stopped when it asks for a token, the second when it calls the system
      const [token, key] = [await callBoth(network, login), await callBoth(network, login, { header: 'X-Api-Key' })]
      for (const outcome of [token.read, token.write, key.read, key.write]) expect(outcome).toMatchObject({ kind: 'not_sent', code })
    }))
    expect(seen).toEqual([])
  }, 30_000)

  test('a certificate is shown to the system itself, through the way that the proxy opens', async () => {
    const [authority, own] = [newRsaKeyPair(), newRsaKeyPair()]
    const day = 86_400_000
    const issuer = { commonName: 'Clients', organization: 'Made-up', publicKey: authority.publicKey }
    const signed = (spec: { commonName: string; publicKey: KeyObject; isCa: boolean }) => derToPem(createCertificateDer({ organization: 'Made-up', signingKey: authority.privateKey, issuer, notBefore: new Date(Date.now() - day), notAfter: new Date(Date.now() + day), ...(!spec.isCa && { usage: 'client' as const }), ...spec }))
    const strict = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { ...company.server, ca: signed({ commonName: 'Clients', publicKey: authority.publicKey, isCa: true }), requestCert: true, rejectUnauthorized: true }, fetch: ({ method }) => { seen.push(`${method} behind the certificate`); return Response.json({ id: 'made-up', proxy: null }) } })
    const secret = JSON.stringify({ certificate: signed({ commonName: 'agents', publicKey: own.publicKey, isCa: false }), certificate_key: own.privateKey.export({ type: 'pkcs8', format: 'pem' }) })
    company.leadTo(strict.port!)
    try {
      const done = { kind: 'done', output: { id: 'made-up' } }
      expect(await callBoth({}, undefined, 'none', { client_certificate: true }, secret)).toMatchObject({ read: done, write: done })
      // the authority stands in the connection alone
      expect(await callBoth({ certificates: [] }, undefined, 'none', { client_certificate: true, ca: await Bun.file(join(company.dir, 'ca.pem')).text() }, secret)).toMatchObject({ read: done, write: done })
      expect(seen).toEqual(Array(2).fill(['GET behind the certificate', 'HEAD behind the certificate', 'POST behind the certificate']).flat())
      seen.length = 0
      const { read, write } = await callBoth({}, undefined, { header: 'X-Api-Key' })
      expect([read.kind, write.kind]).toEqual(['not_known', 'not_known'])
      expect(seen).toEqual([])
    } finally {
      company.leadTo(server.port!)
      await strict.stop(true)
    }
  }, 30_000)

  test('the authority of a connection speaks for its system, and not for the service that gives the tokens', async () => {
    const more = { ca: await Bun.file(join(company.dir, 'ca.pem')).text() }
    expect(await callBoth({ certificates: [] }, undefined, { header: 'X-Api-Key' }, more)).toMatchObject({ read: { kind: 'done' }, write: { kind: 'done' } })
    const { read } = await callBoth({ certificates: [] }, undefined, undefined, more)
    expect(read).toMatchObject({ kind: 'not_sent', code: 'not_trusted' })
    // the system has a certificate of another authority than the one that the connection names
    const other = newRsaKeyPair()
    const ca = derToPem(createCertificateDer({ commonName: 'Another', organization: 'Made-up', publicKey: other.publicKey, signingKey: other.privateKey, notBefore: new Date(0), notAfter: new Date(Date.now() + 86_400_000), isCa: true }))
    const wrong = await callBoth({}, undefined, { header: 'X-Api-Key' }, { ca })
    expect(wrong.write).toMatchObject({ kind: 'not_sent', code: 'not_trusted', message: expect.stringContaining('The connection names the authority in "ca"') })
  }, 30_000)
})
