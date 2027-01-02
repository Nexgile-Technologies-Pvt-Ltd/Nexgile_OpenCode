#!/usr/bin/env bun
/**
 * Made-up clouds of the local stack (MCH-13, service `fake-clouds`, port 4146): Amazon, Google Cloud, Azure and a Vault that believe the tokens of this
 * platform, or not, as the real ones do (fake-clouds/*.ts, each with the documents that it was written from). Development and tests only: with NEXGILE_ENV set
 * to staging or production it exits 1 at once. It reads the two public documents of the platform and calls nothing else.
 *
 * The first part of the path is the host that a program means: `http://127.0.0.1:4146/sts.us-east-1.amazonaws.com/`. So the clouds' own tools work with it:
 *
 *   AWS_ENDPOINT_URL_STS=http://127.0.0.1:4146/sts.us-east-1.amazonaws.com aws sts get-caller-identity
 *
 * What somebody would set in the console of a cloud is set with `POST /_dev/setup` (`Setup`); `GET /_dev` shows it, with what lies in the buckets. Another
 * number of an account, a project, a tenant or a Vault is another one beside it, so that several tests can run at the same time.
 *
 * Usage: bun infra/dev/fake-clouds.ts [--port 4146] [--host 127.0.0.1]
 */
import { type CloudAnswer, Issuers } from './fake-clouds/core.ts'
import { type AwsAccount, FakeAws } from './fake-clouds/aws.ts'
import { type AzureTenant, FakeAzure } from './fake-clouds/azure.ts'
import { FakeGoogle, type GoogleProject } from './fake-clouds/google.ts'
import type { KeyChange, Keys } from './fake-clouds/keys.ts'
import { FakeVault, type VaultServer } from './fake-clouds/vault.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_CLOUDS_PORT = 4146

export interface Setup {
  /** Where the made-up clouds read the documents of an issuer whose name leads nowhere on this machine. */
  readAt?: Record<string, string>
  aws?: AwsAccount
  google?: GoogleProject
  azure?: AzureTenant
  vault?: VaultServer
  /** Files of somebody else's website, which anybody may read: `partner.test/delivery.json` and what is in it. */
  pages?: Record<string, unknown>
}
interface Cloud {
  handles(host: string): unknown
  isFor(call: Parameters<FakeAws['handle']>[0]): boolean
  handle(call: Parameters<FakeAws['handle']>[0]): Promise<CloudAnswer>
}
/** The last ones that were set. */
interface Clouds {
  aws?: FakeAws
  google?: FakeGoogle
  azure?: FakeAzure
  vault?: FakeVault
}

export interface FakeClouds {
  url: string
  clouds: Clouds
  issuers: Issuers
  setup(to: Setup): void
  /** Every call: whose host, which way, and the answer; no body and no header. */
  calls: Array<{ host: string; method: string; path: string; status: number }>
  /** Seconds that the clock of the clouds goes ahead. */
  ahead(seconds: number): void
  stop(): Promise<void>
}

export function startFakeClouds({ port = 0, host = '127.0.0.1', now = Date.now, tls }: { port?: number; host?: string; now?: () => number; tls?: { cert: string; key: string } } = {}): FakeClouds {
  const issuers = new Issuers()
  const clouds: Clouds = {}
  const all = { aws: new Map<string, FakeAws>(), google: new Map<string, FakeGoogle>(), azure: new Map<string, FakeAzure>(), vault: new Map<string, FakeVault>() }
  const calls: FakeClouds['calls'] = []
  const pages = new Map<string, unknown>()
  let ahead = 0
  const setup = (to: Setup): void => {
    for (const [issuer, at] of Object.entries(to.readAt ?? {})) issuers.read(issuer, at)
    for (const [address, page] of Object.entries(to.pages ?? {})) pages.set(address, page)
    // the files and the keys stay when only the rules change
    const kept = <T extends { files: Map<string, Uint8Array>; keys: Keys }>(before: T | undefined, next: T): T => {
      before?.files.forEach((file, name) => next.files.set(name, file))
      before?.keys.forEach((key, name) => { if (next.keys.has(name)) next.keys.set(name, key) })
      return next
    }
    if (to.aws) all.aws.set(to.aws.account, (clouds.aws = kept(all.aws.get(to.aws.account), new FakeAws(to.aws, issuers))))
    if (to.google) all.google.set(to.google.number, (clouds.google = kept(all.google.get(to.google.number), new FakeGoogle(to.google, issuers))))
    if (to.azure) all.azure.set(to.azure.id, (clouds.azure = kept(all.azure.get(to.azure.id), new FakeAzure(to.azure, issuers))))
    if (to.vault) all.vault.set(to.vault.host, (clouds.vault = new FakeVault(to.vault, issuers)))
  }
  const keyNamed = (name: string) => [...all.aws.values(), ...all.google.values(), ...all.azure.values()].map(({ keys }) => keys.get(name)).find((one) => one !== undefined)
  const answer = async (request: Request): Promise<CloudAnswer> => {
    const url = new URL(request.url)
    const body = new Uint8Array(await request.arrayBuffer())
    const text = () => JSON.parse(new TextDecoder().decode(body) || '{}') as Record<string, any>
    if (url.pathname === '/healthz') return { status: 200, body: { ok: true } }
    if (url.pathname === '/_dev' && request.method === 'GET') {
      const files = (cloud: { files: Map<string, Uint8Array> }) => [...cloud.files].map(([name, file]) => ({ name, bytes: file.length }))
      const keysOf = (cloud: { keys: Keys }) => [...cloud.keys.values()].map((key) => key.shown())
      return {
        status: 200,
        body: {
          aws: [...all.aws.values()].map((one) => ({ ...one.account, files: files(one), keys: keysOf(one) })),
          google: [...all.google.values()].map((one) => ({ ...one.project, files: files(one), keys: keysOf(one) })),
          azure: [...all.azure.values()].map((one) => ({ ...one.tenant, files: files(one), keys: keysOf(one) })),
          vault: [...all.vault.values()].map((one) => ({ ...one.server, secrets: Object.keys(one.server.secrets) })),
          calls: calls.slice(-200),
          commands: { 'POST /_dev/setup': 'what the consoles of the clouds hold (`Setup` in infra/dev/fake-clouds.ts)', 'POST /_dev/clock': '{ ahead: seconds }', 'POST /_dev/key': 'what somebody does with a key, by its `name` (`KeyChange` in infra/dev/fake-clouds/keys.ts)', 'POST /_dev/forget': '{} forgets the keys that were read' },
        },
      }
    }
    if (url.pathname.startsWith('/_dev/') && request.method === 'POST') {
      const command = url.pathname.slice('/_dev/'.length)
      if (command === 'setup') return setup(text() as Setup), { status: 200, body: { ok: true } }
      if (command === 'clock') return (ahead = Number(text().ahead) || 0), { status: 200, body: { ok: true } }
      if (command === 'key') {
        const { name, ...change } = text() as KeyChange & { name: string }
        const key = keyNamed(name)
        if (!key) return { status: 404, body: { error: `there is no key ${name}` } }
        key.change(change)
        return { status: 200, body: key.shown() }
      }
      if (command === 'forget') return issuers.forget(), { status: 200, body: { ok: true } }
      return { status: 404, body: { error: 'GET /_dev lists the commands' } }
    }
    const [, name = '', path = ''] = /^\/([^/]+)(\/.*)?$/.exec(url.pathname) ?? []
    const call = { method: request.method, host: decodeURIComponent(name), path: path || '/', signedPath: url.pathname, query: url.searchParams, headers: Object.fromEntries(request.headers), body, now: now() + ahead * 1000 }
    const page = pages.get(call.host + call.path)
    if (page !== undefined) {
      calls.push({ host: call.host, method: request.method, path: call.path, status: 200 })
      return { status: 200, body: page as CloudAnswer['body'] }
    }
    // for an account that is not there, the last one says no
    const there = Object.values(all).flatMap((some) => [...some.values()] as Cloud[]).filter((one) => one.handles(call.host))
    const cloud = there.find((one) => one.isFor(call)) ?? there.at(-1)
    if (!cloud) return { status: 404, body: { error: `no made-up cloud answers for ${name}; GET /_dev says what there is` } }
    const made = await cloud.handle(call)
    calls.push({ host: name, method: request.method, path: path || '/', status: made.status })
    if (calls.length > 5_000) calls.splice(0, 1_000)
    return made
  }
  const server = Bun.serve({
    port,
    hostname: host,
    ...(tls && { tls }),
    async fetch(request) {
      let made: CloudAnswer
      try {
        made = await answer(request)
      } catch (error) {
        made = { status: 500, body: { error: (error as Error).message } }
      }
      const { status, body, headers = {} } = made
      const isObject = typeof body === 'object' && !(body instanceof Uint8Array)
      const bytes = isObject ? JSON.stringify(body) : body
      return new Response(request.method === 'HEAD' || status === 204 ? null : ((bytes ?? '') as ConstructorParameters<typeof Response>[0]), { status, headers: { ...(isObject && { 'content-type': 'application/json' }), ...headers } })
    },
  })
  return { url: `${tls ? 'https' : 'http'}://${host === '0.0.0.0' ? '127.0.0.1' : host}:${server.port}`, clouds, issuers, setup, calls, ahead: (seconds) => void (ahead = seconds), stop: () => server.stop(true) }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-clouds')
  const option = (name: string, usual: string) => {
    const at = process.argv.indexOf(name)
    return at < 0 ? usual : process.argv[at + 1]!
  }
  const { url } = startFakeClouds({ port: Number(option('--port', String(FAKE_CLOUDS_PORT))), host: option('--host', '127.0.0.1') })
  console.log(`[fake-clouds] listening on ${url}: made-up Amazon, Google Cloud, Azure and Vault; what they trust and the commands: ${url}/_dev`)
}
