/**
 * The gateway's upstream to a wss:// runner and RUNNER_TLS_CA_FILE (OPS-11): a rotated CA file is trusted from the
 * next upstream on, in the same process, as `RunnerCaIssuer` signs new runners' certificates with the new key as soon
 * as it sees the change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTestAuthorities, type TestAuthority } from '../../../test/helpers/test-tls.ts'
import { openUpstream, tlsCaReader, UpstreamError, type Upstream } from './upstream.ts'

const dir = mkdtempSync(join(tmpdir(), 'ops11-gateway-ca-'))
const cas = makeTestAuthorities(dir, ['old', 'new'])
const servers: Array<{ stop(force?: boolean): void }> = []

/** A wss:// runner stand-in whose certificate `a` signed: it takes the upgrade and nothing else. */
function serve(a: TestAuthority): string {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { cert: a.serverCertPem, key: a.serverKeyPem },
    fetch(req, srv) {
      return srv.upgrade(req) ? undefined : new Response('upgrade only', { status: 400 })
    },
    websocket: { message() {} },
  })
  servers.push(server)
  return `wss://127.0.0.1:${server.port}`
}

const open = (url: string, tlsCa: string | null): Promise<Upstream> =>
  openUpstream(url, { tlsCa, timeoutMs: 3000, warmingUp: () => false, handlers: { onMessage() {}, onClose() {} } })

async function refusal(p: Promise<Upstream>): Promise<UpstreamError> {
  try {
    ;(await p).close(1000, 'unexpected')
  } catch (err) {
    expect(err).toBeInstanceOf(UpstreamError)
    return err as UpstreamError
  }
  throw new Error('expected the upstream to fail')
}

afterAll(() => {
  for (const s of servers) s.stop(true)
  rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(!cas)('tlsCaReader', () => {
  let oldRunner: string
  let renewed: string
  beforeAll(() => {
    oldRunner = serve(cas!.old!)
    renewed = serve(cas!.new!)
  })

  it('is null without a file (the system authorities)', () => {
    expect(tlsCaReader(null)()).toBeNull()
  })

  it('trusts a rotated file from the next upstream on, the old certificate while it is still in the file', async () => {
    const caFile = join(dir, 'runner-ca.pem')
    writeFileSync(caFile, cas!.old!.caPem)
    const tlsCa = tlsCaReader(caFile)

    ;(await open(oldRunner, tlsCa())).close(1000, 'done')
    expect((await refusal(open(renewed, tlsCa()))).reason).not.toBe('tls_ca_unreadable')

    writeFileSync(caFile, cas!.new!.caPem + cas!.old!.caPem)
    expect(tlsCa()).toBe(cas!.new!.caPem + cas!.old!.caPem)
    ;(await open(renewed, tlsCa())).close(1000, 'done')
    ;(await open(oldRunner, tlsCa())).close(1000, 'done')

    writeFileSync(caFile, cas!.new!.caPem)
    await refusal(open(oldRunner, tlsCa()))
    ;(await open(renewed, tlsCa())).close(1000, 'done')

    rmSync(caFile)
    expect(() => tlsCa()).toThrow(new UpstreamError('tls_ca_unreadable', `RUNNER_TLS_CA_FILE cannot be read: ${caFile}`))
    writeFileSync(caFile, cas!.new!.caPem)
    expect(tlsCa()).toBe(cas!.new!.caPem)
  }, 20_000)
})
