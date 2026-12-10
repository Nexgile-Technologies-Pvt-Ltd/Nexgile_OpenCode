/**
 * OPS-01 "How to evaluate", integration test: the real local cloud stack, end to end. It runs
 * only with NEXGILE_DEV_STACK_TESTS=1 because it needs Docker, takes a few minutes and resets
 * this checkout's stack (`cloud:reset --yes` deletes infra/.data; infra/.env.local is kept):
 *
 *   NEXGILE_DEV_STACK_TESTS=1 bun test scripts/cloud-dev/__tests__/stack.integration.test.ts
 *
 * Steps, in order: `cloud:dev --detach` reaches the ready table; `cloud:status` and every host
 * service's health check pass; a clone through the fake GitHub with an installation token, and
 * a pushed branch; both buckets with versioning and CORS as in step 2; from a page on
 * http://localhost:5180 (Playwright, the page served on loopback as the web app is), a signed
 * PUT to each bucket and a signed GET from `exports` with no CORS error, while another origin is
 * refused and an anonymous GET gets 403;
 * an email sent to Mailpit's SMTP port shown by its API; `cloud:reset --yes` returns to the
 * seeded state (the pushed branch is gone, the buckets are back, made before platform-api starts
 * on the empty object storage) within 60 s; `cloud:down`
 * leaves none of the stack's host ports listening.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeleteObjectCommand, GetBucketCorsCommand, GetBucketVersioningCommand, GetObjectCommand, ListBucketsCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { objectStorageClient, objectStorageSettings, webOrigin } from '../../../infra/dev/seed/object-storage-buckets.ts'
import { releaseSiteSettings } from '../../../infra/dev/seed/release-site.ts'
import { gitEnv } from '../../../infra/dev/fake-github/repos.ts'
import { stackPaths } from '../paths.ts'
import { DEV_SERVICES } from '../services.ts'
import { previewEnv } from '../stack.ts'

const RUN = process.env.NEXGILE_DEV_STACK_TESTS === '1'
if (!RUN) console.log('stack.integration.test.ts skipped: set NEXGILE_DEV_STACK_TESTS=1 to run it (needs Docker; it resets this checkout\'s stack)')

const paths = stackPaths()
const temps: string[] = []
afterAll(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }) })

interface Run { code: number; out: string; ms: number }

/** Runs a command from the repository root without blocking the event loop, with stdout and stderr together. */
function run(cmd: string[], timeoutMs: number, opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<Run> {
  const started = performance.now()
  return new Promise((resolvePromise) => {
    const child = spawn(cmd[0]!, cmd.slice(1), { cwd: opts.cwd ?? paths.repoRoot, env: opts.env ?? process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d: Buffer) => { out += d.toString('utf8') })
    child.stderr.on('data', (d: Buffer) => { out += d.toString('utf8') })
    const timer = setTimeout(() => { out += `\n[test] timed out after ${timeoutMs} ms`; child.kill('SIGTERM') }, timeoutMs)
    child.on('close', (code) => { clearTimeout(timer); resolvePromise({ code: code ?? 1, out, ms: performance.now() - started }) })
  })
}

const expectOk = (r: Run) => { if (r.code !== 0) console.log(r.out.slice(-4000)); expect(r.code).toBe(0) }

let env: Record<string, string> = {}
const port = (key: string, fallback: number) => Number(env[key]) || fallback

async function installationToken(): Promise<string> {
  const r = await run(['bun', 'infra/dev/fake-github/token.ts', '--port', String(port('NEXGILE_DEV_GITHUB_PORT', 4110))], 30_000)
  expectOk(r)
  const token = r.out.trim().split('\n').at(-1)!
  expect(token).toMatch(/^ghs_fake_/)
  return token
}

/** Whether something accepts connections on 127.0.0.1:port. */
function listening(p: number): Promise<boolean> {
  return new Promise((r) => {
    const socket = connect(p, '127.0.0.1')
    socket.once('connect', () => { socket.destroy(); r(true) })
    socket.once('error', () => r(false))
  })
}

const cloneUrl = (token: string) => `http://x-access-token:${token}@127.0.0.1:${port('NEXGILE_DEV_GITHUB_PORT', 4110)}/git/acme-dev/hello-world.git`
const BRANCH = 'stack-integration-check'

/** One message through Mailpit's SMTP port, the plain protocol. */
function sendMail(smtpPort: number, subject: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const socket = connect(smtpPort, '127.0.0.1')
    const steps = ['EHLO stack.test', 'MAIL FROM:<stack@acme.test>', 'RCPT TO:<owner@acme.test>', 'DATA', `Subject: ${subject}\r\nFrom: stack@acme.test\r\nTo: owner@acme.test\r\n\r\nSent by stack.integration.test.ts.\r\n.`, 'QUIT']
    let transcript = ''
    socket.setTimeout(10_000, () => { socket.destroy(); reject(new Error(`SMTP timed out: ${transcript}`)) })
    socket.on('data', (d: Buffer) => {
      transcript += d.toString()
      // Answer each complete reply (the last line of a reply has a space after the code).
      const lines = transcript.split('\r\n').filter(Boolean)
      const last = lines.at(-1) ?? ''
      if (!/^\d{3} /.test(last)) return
      if (/^[45]/.test(last)) { socket.destroy(); reject(new Error(`SMTP refused: ${last}`)); return }
      const next = steps.shift()
      if (next) socket.write(`${next}\r\n`)
      transcript = ''
    })
    socket.on('error', reject)
    socket.on('close', () => resolvePromise(subject))
  })
}

describe.skipIf(!RUN)('local cloud stack (OPS-01)', () => {
  it('up: cloud:dev --detach reaches the ready table with every started service healthy', async () => {
    const r = await run(['bun', 'run', 'cloud:dev', '--detach'], 600_000)
    expectOk(r)
    expect(r.out).toContain('Local cloud stack ready in')
    expect(r.out).toMatch(/github-fixtures (ran|done)/)
    expect(r.out).toMatch(/object-storage-buckets (ran|done)/)
    expect(r.out).toMatch(/release-site (ran|done)/)
    env = previewEnv(paths)
    console.log(`[test] cloud:dev --detach took ${(r.ms / 1000).toFixed(1)} s`)
  }, 620_000)

  it('status exits 0, and each running host service answers its health check', async () => {
    expectOk(await run(['bun', 'run', 'cloud:status'], 60_000))
    for (const service of DEV_SERVICES) {
      const health = service.health(env)
      const pidFile = join(paths.dataDir, 'pids', `${service.id}.json`)
      if (!health || !existsSync(pidFile)) continue
      const res = await fetch(health.url, { signal: AbortSignal.timeout(5000) })
      expect(`${service.id} ${res.status}`).toBe(`${service.id} ${health.expectStatus}`)
    }
  }, 90_000)

  it('clones acme-dev/hello-world through the fake GitHub and pushes a branch', async () => {
    const work = mkdtempSync(join(tmpdir(), 'stack-clone-'))
    temps.push(work)
    const token = await installationToken()
    const gitIdentity = gitEnv({ GIT_AUTHOR_NAME: 'Stack Test', GIT_AUTHOR_EMAIL: 'stack@acme.test', GIT_COMMITTER_NAME: 'Stack Test', GIT_COMMITTER_EMAIL: 'stack@acme.test' })
    expectOk(await run(['git', 'clone', '-q', cloneUrl(token), work], 60_000, { env: gitIdentity }))
    expect(existsSync(join(work, '.nexgile', 'steering', 'project.md'))).toBe(true)
    expect(readFileSync(join(work, 'src', 'greet.test.ts'), 'utf8').length).toBeGreaterThan(0)
    expectOk(await run(['git', 'checkout', '-q', '-b', BRANCH], 10_000, { cwd: work, env: gitIdentity }))
    expectOk(await run(['git', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'stack check'], 10_000, { cwd: work, env: gitIdentity }))
    expectOk(await run(['git', 'push', '-q', 'origin', BRANCH], 60_000, { cwd: work, env: gitIdentity }))
    const remote = await run(['git', 'ls-remote', cloneUrl(token)], 30_000, { env: gitIdentity })
    expect(remote.out).toContain(`refs/heads/${BRANCH}`)
  }, 180_000)

  it('has both buckets, versioning on objects only, and the CORS rules of step 2', async () => {
    const s = objectStorageSettings(env)
    const client = objectStorageClient(env)
    try {
      const names = ((await client.send(new ListBucketsCommand({}))).Buckets ?? []).map(b => b.Name)
      expect(names).toContain(s.objectsBucket)
      expect(names).toContain(s.exportsBucket)
      expect((await client.send(new GetBucketVersioningCommand({ Bucket: s.objectsBucket }))).Status).toBe('Enabled')
      expect((await client.send(new GetBucketVersioningCommand({ Bucket: s.exportsBucket }))).Status).not.toBe('Enabled')
      const objectsCors = (await client.send(new GetBucketCorsCommand({ Bucket: s.objectsBucket }))).CORSRules ?? []
      expect(objectsCors.flatMap(r => r.AllowedMethods ?? [])).toEqual(['PUT'])
      expect(objectsCors.flatMap(r => r.AllowedOrigins ?? [])).toEqual([webOrigin(env)])
      const exportsCors = (await client.send(new GetBucketCorsCommand({ Bucket: s.exportsBucket }))).CORSRules ?? []
      expect(exportsCors.flatMap(r => r.AllowedMethods ?? []).sort()).toEqual(['GET', 'PUT'])
    } finally {
      client.destroy()
    }
  }, 60_000)

  it('signed PUT to each bucket and signed GET from exports work from a page on http://localhost:5180; another origin is refused; anonymous GET gets 403', async () => {
    const s = objectStorageSettings(env)
    const client = objectStorageClient(env)
    const key = `stack-check/${Date.now()}.txt`
    const signedPut = (Bucket: string) => getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: 'text/plain' }), { expiresIn: 300, signableHeaders: new Set(['content-type']) })
    const urls = {
      putObjects: await signedPut(s.objectsBucket),
      putExports: await signedPut(s.exportsBucket),
      getExports: await getSignedUrl(client, new GetObjectCommand({ Bucket: s.exportsBucket, Key: key }), { expiresIn: 300 }),
    }
    client.destroy()
    // Real pages on loopback, as the web app is: Chromium's local network access rules treat a
    // page Playwright fulfils itself as public and block its requests to 127.0.0.1 before CORS.
    const page = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    const web = new URL(webOrigin(env))
    const servers: Array<{ stop(force?: boolean): void }> = []
    if (!(await listening(Number(web.port)))) servers.push(Bun.serve({ port: Number(web.port), hostname: '127.0.0.1', fetch: page('<!doctype html><title>CORS check</title>') }))
    const otherServer = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: page('<!doctype html><title>another origin</title>') })
    servers.push(otherServer)
    const { chromium } = await import('@playwright/test')
    const browser = await chromium.launch()
    try {
      // bypassCSP: once WEB-01's app serves this origin, its CSP is not what this test checks.
      const context = await browser.newContext({ bypassCSP: true })
      const pageAt = async (origin: string) => {
        const p = await context.newPage()
        await p.goto(`${origin}/`)
        return p
      }
      const atWeb = await pageAt(web.origin)
      const result = await atWeb.evaluate(async (u) => {
        const put = async (url: string) => { try { return (await fetch(url, { method: 'PUT', body: 'hello from the web origin', headers: { 'content-type': 'text/plain' } })).status } catch (e) { return `error: ${String(e)}` } }
        const objects = await put(u.putObjects)
        const exports = await put(u.putExports)
        let get: string | number
        try { const r = await fetch(u.getExports); get = r.ok ? await r.text() : r.status } catch (e) { get = `error: ${String(e)}` }
        return { objects, exports, get }
      }, urls)
      expect(result).toEqual({ objects: 200, exports: 200, get: 'hello from the web origin' })

      const other = await pageAt(`http://localhost:${otherServer.port}`)
      const refused = await other.evaluate(async (url) => { try { return (await fetch(url, { method: 'PUT', body: 'x', headers: { 'content-type': 'text/plain' } })).status } catch { return 'blocked' } }, urls.putExports)
      expect(refused).toBe('blocked')
    } finally {
      await browser.close()
      for (const server of servers) server.stop(true)
    }
    const anonymous = await fetch(`${s.endpoint}/${s.exportsBucket}/${key}`)
    expect(anonymous.status).toBe(403)
  }, 120_000)

  it('has the release site of DSK-04: anyone reads its files with their headers; listing it, writing to it and deleting from it need the key', async () => {
    const site = releaseSiteSettings(env)
    const client = objectStorageClient(env)
    const key = `releases/stack-check/${Date.now()}/latest.yml`
    try {
      await client.send(new PutObjectCommand({ Bucket: site.bucket, Key: key, Body: 'version: 0.0.0\n', ContentType: 'text/yaml', CacheControl: 'no-cache' }))
      const read = await fetch(`${site.siteUrl}/${key}`)
      expect(read.status).toBe(200)
      expect(read.headers.get('cache-control')).toBe('no-cache')
      expect(await read.text()).toBe('version: 0.0.0\n')
      expect((await fetch(`${site.siteUrl}?list-type=2`)).status).toBe(403)
      expect((await fetch(`${site.siteUrl}/${key}`, { method: 'PUT', body: 'x' })).status).toBe(403)
      expect((await fetch(`${site.siteUrl}/${key}`, { method: 'DELETE' })).status).toBe(403)
      // The stack's other buckets stay closed to a request without a key
      expect((await fetch(`${site.endpoint}/${objectStorageSettings(env).objectsBucket}/${key}`)).status).toBe(403)
    } finally {
      await client.send(new DeleteObjectCommand({ Bucket: site.bucket, Key: key })).catch(() => {})
      client.destroy()
    }
  }, 60_000)

  it('shows an email sent to Mailpit\'s SMTP port in its API', async () => {
    const subject = `stack check ${Date.now()}`
    await sendMail(port('NEXGILE_DEV_SMTP_PORT', 1025), subject)
    const res = await fetch(`http://127.0.0.1:${port('NEXGILE_DEV_MAIL_UI_PORT', 8025)}/api/v1/messages`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { messages?: Array<{ Subject: string; To: Array<{ Address: string }> }> }
    const found = body.messages?.find(m => m.Subject === subject)
    expect(found?.To.map(t => t.Address)).toEqual(['owner@acme.test'])
  }, 60_000)

  it('reset --yes returns to the seeded state within 60 s: the pushed branch is gone, the buckets are back', async () => {
    const r = await run(['bun', 'run', 'cloud:reset', '--yes', '--detach'], 300_000)
    expectOk(r)
    console.log(`[test] cloud:reset --yes took ${(r.ms / 1000).toFixed(1)} s`)
    expect(r.out).toMatch(/github-fixtures ran/)
    expect(r.out).toMatch(/object-storage-buckets ran/)
    // On empty object storage the buckets are made before platform-api starts: it stops at startup
    // without them (PLT-17), which is what kept main's stack jobs red before the seeds had phases.
    const bucketsSeeded = r.out.indexOf('[seed object-storage-buckets]')
    const apiStarting = r.out.indexOf('Starting platform-api')
    expect(bucketsSeeded).toBeGreaterThanOrEqual(0)
    expect(apiStarting).toBeGreaterThan(bucketsSeeded)
    expect(r.ms).toBeLessThan(60_000)
    const remote = await run(['git', 'ls-remote', cloneUrl(await installationToken())], 30_000, { env: gitEnv() })
    expectOk(remote)
    expect(remote.out).toContain('refs/heads/main')
    expect(remote.out).not.toContain(BRANCH)
    const client = objectStorageClient(env)
    try {
      expect((await client.send(new GetBucketVersioningCommand({ Bucket: objectStorageSettings(env).objectsBucket }))).Status).toBe('Enabled')
    } finally {
      client.destroy()
    }
  }, 320_000)

  it('down stops every host service: none of their ports still listens', async () => {
    expectOk(await run(['bun', 'run', 'cloud:down'], 120_000))
    const hostPorts = DEV_SERVICES.flatMap(s => [s.port(env), ...(s.otherPorts?.(env) ?? [])]).filter((p): p is number => typeof p === 'number')
    const open: number[] = []
    for (const p of hostPorts) if (await listening(p)) open.push(p)
    expect(open).toEqual([])
  }, 150_000)
})
