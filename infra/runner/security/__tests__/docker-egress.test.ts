/**
 * RUN-09 M2 against a real Docker host: startWorkspaceEgress (docker-egress.ts) gives a workspace an
 * `--internal` network and a gateway container, and a runner started with dockerRunArgs() on that network
 * reaches platform-api's port through the gateway and nothing else: not a host that is not on the list, not a
 * listed private port, not the host directly. The gateway relays the runner's published ports.
 *
 * Needs Docker and either the runner image (RUNNER_IMAGE) or the small image the cloud-runner workflow's
 * security job builds (RUNNER_SECURITY_IMAGE), into which the test copies a bundle of the gateway. Needs host
 * ports 4101 and 5442 free (platform-api's internal port and a stand-in for a database). Skips with the reason
 * otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createServer } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { DEFAULT_SECCOMP_FILE, dockerRunArgs } from '../docker-run-args.ts'
import { DockerEgressError, gatewayListening, gatewayName, platformEntry, startWorkspaceEgress, stopWorkspaceEgress } from '../docker-egress.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..')
const GATEWAY_SOURCE = join(REPO, 'apps', 'cloud-runner', 'src', 'egress-gateway.ts')
const PLATFORM_PORT = 4101
const DATABASE_PORT = 5442

function run(args: string[], timeout = 120_000): { code: number; out: string; err: string } {
  try {
    const result = Bun.spawnSync(args, { stdout: 'pipe', stderr: 'pipe', timeout })
    return { code: result.exitCode ?? -1, out: result.stdout.toString(), err: result.stderr.toString() }
  } catch (error) {
    return { code: -1, out: '', err: error instanceof Error ? error.message : String(error) }
  }
}

/** Async, so the test's own servers (platform-api, the database) keep answering while a container runs */
async function runAsync(args: string[], timeout = 120_000): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn(args, { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out, err }
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)))
  })
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      server.close(() => resolve(port))
    })
  })
}

const runnerImage = process.env.RUNNER_IMAGE ?? ''
const probeImage = process.env.RUNNER_SECURITY_IMAGE ?? ''
const dockerUp = run(['docker', 'version', '--format', '{{.Server.Version}}'])
const portsFree = (await portFree(PLATFORM_PORT)) && (await portFree(DATABASE_PORT))
const skipReason = dockerUp.code !== 0 ? `Docker is not available (${dockerUp.err.trim().split('\n')[0] || 'docker version failed'})`
  : !runnerImage && !probeImage ? 'neither RUNNER_IMAGE nor RUNNER_SECURITY_IMAGE is set'
  : run(['docker', 'image', 'inspect', runnerImage || probeImage]).code !== 0 ? `the image ${runnerImage || probeImage} is not here`
  : !portsFree ? `host port ${PLATFORM_PORT} or ${DATABASE_PORT} is taken`
  : ''
if (skipReason) console.log(`docker-egress: skipping the gateway checks: ${skipReason}`)

const id = `run09-test-${process.pid}`
const name = gatewayName(id)
const external = `nexgile-run09-ext-${process.pid}`
const runner = `nexgile-run09-runner-${process.pid}`
const testImage = runnerImage || `nexgile/run09-egress-test:${process.pid}`
const env = { NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: `host.docker.internal:${DATABASE_PORT}` }
const platformUrl = `http://host.docker.internal:${PLATFORM_PORT}`
let relayPort = 0
let runnerEnv: Record<string, string> = {}
const servers: Array<{ stop(force?: boolean): void }> = []
let buildDir = ''

/** A Bun script in a container started with the profile's arguments on the workspace's network */
function inRunner(script: string, extra: string[] = []): Promise<{ code: number; out: string; err: string }> {
  return runAsync([
    'docker', 'run', '--rm',
    ...dockerRunArgs({ seccompFile: DEFAULT_SECCOMP_FILE, network: name }),
    ...Object.entries(runnerEnv).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    '-w', '/tmp',
    ...extra,
    '--entrypoint', 'bun', testImage, '-e', script,
  ])
}

const FETCH = (url: string) => `
try {
  const response = await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(8000) })
  console.log('status=' + response.status + ' reason=' + (response.headers.get('x-nexgile-egress-reason') ?? '') + ' body=' + (await response.text()).slice(0, 40))
} catch (error) {
  console.log('failed=' + (error?.code ?? error?.name ?? 'error'))
}`

function gatewayLog(): string {
  const logs = run(['docker', 'logs', name])
  return `${logs.out}\n${logs.err}`
}

/** The fields of each egress.decision event in the gateway's log (RUN-12's logger writes JSON lines) */
function decisions(log: string): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = []
  for (const line of log.split('\n')) {
    try {
      const entry = JSON.parse(line) as { event?: string; fields?: Record<string, unknown> }
      if (entry.event === 'egress.decision' && entry.fields) found.push(entry.fields)
    } catch {}
  }
  return found
}

describe.skipIf(Boolean(skipReason))('a workspace egress gateway on Docker', () => {
  beforeAll(async () => {
    if (!runnerImage) {
      buildDir = mkdtempSync(join(tmpdir(), 'run09-egress-'))
      const bundled = run(['bun', 'build', '--target=bun', GATEWAY_SOURCE, '--outfile', join(buildDir, 'egress-gateway.ts')])
      if (bundled.code !== 0) throw new Error(`bun build: ${bundled.err}`)
      // Bun runs the bundle from the same path as the runner image's own source
      writeFileSync(join(buildDir, 'Dockerfile'), `FROM ${probeImage}\nCOPY egress-gateway.ts /app/apps/cloud-runner/src/egress-gateway.ts\nWORKDIR /app/apps/cloud-runner\n`)
      const built = run(['docker', 'build', '-q', '-t', testImage, buildDir], 300_000)
      if (built.code !== 0) throw new Error(`docker build: ${built.err}`)
    }
    servers.push(Bun.serve({ port: PLATFORM_PORT, hostname: '0.0.0.0', fetch: () => new Response('platform-ok') }))
    servers.push(Bun.serve({ port: DATABASE_PORT, hostname: '0.0.0.0', fetch: () => new Response('database-ok') }))
    await stopWorkspaceEgress(id)
    run(['docker', 'rm', '-f', runner])
    run(['docker', 'network', 'rm', external])
    const created = run(['docker', 'network', 'create', external])
    if (created.code !== 0) throw new Error(`docker network create: ${created.err}`)
    relayPort = await freePort()
  }, 360_000)

  afterAll(async () => {
    run(['docker', 'rm', '-f', runner])
    await stopWorkspaceEgress(id).catch(() => {})
    run(['docker', 'network', 'rm', external])
    if (!runnerImage) run(['docker', 'image', 'rm', testImage])
    for (const server of servers) server.stop(true)
    if (buildDir) rmSync(buildDir, { recursive: true, force: true })
  })

  it('creates the internal network and a hardened gateway on both networks', async () => {
    const egress = await startWorkspaceEgress({
      workspaceId: id, image: testImage, externalNetwork: external, env, platformUrl,
      publish: { runnerHost: runner, ports: [{ hostPort: relayPort, runnerPort: 9100 }] },
    })
    runnerEnv = egress.runnerEnv
    expect(egress.network).toBe(name)
    expect(egress.runnerEnv.HTTPS_PROXY).toBe(`http://${name}:3128`)
    expect(egress.runnerEnv.NO_PROXY).toBe('')
    expect(run(['docker', 'network', 'inspect', '--format', '{{.Internal}}', name]).out.trim()).toBe('true')
    const inspect = JSON.parse(run(['docker', 'container', 'inspect', name]).out)[0] as {
      Config: { User: string; Env: string[] }
      HostConfig: { ReadonlyRootfs: boolean; CapDrop: string[]; SecurityOpt: string[]; Privileged: boolean; PidsLimit: number; Memory: number }
      NetworkSettings: { Networks: Record<string, unknown> }
    }
    expect(inspect.Config.User).toBe('10001:10001')
    expect(inspect.HostConfig.ReadonlyRootfs).toBe(true)
    expect(inspect.HostConfig.CapDrop).toEqual(['ALL'])
    expect(inspect.HostConfig.SecurityOpt).toContain('no-new-privileges')
    expect(inspect.HostConfig.Privileged).toBe(false)
    expect(inspect.HostConfig.PidsLimit).toBe(128)
    expect(inspect.HostConfig.Memory).toBe(256 * 1024 * 1024)
    expect(Object.keys(inspect.NetworkSettings.Networks).sort()).toEqual([external, name].sort())
    expect(inspect.Config.Env).toContain(`NEXGILE_EGRESS_ALLOWED_DOMAINS=host.docker.internal:${DATABASE_PORT},host.docker.internal:${PLATFORM_PORT}`)
    expect(gatewayListening(gatewayLog())).toBe(true)
  }, 120_000)

  it('lets the runner reach platform-api through the gateway', async () => {
    const result = await inRunner(FETCH(`http://host.docker.internal:${PLATFORM_PORT}/internal/v1/ping?token=secret-value`))
    expect(result.out.trim()).toBe('status=200 reason= body=platform-ok')
    const log = gatewayLog()
    expect(decisions(log)).toContainEqual(expect.objectContaining({ host: 'host.docker.internal', port: PLATFORM_PORT, allowed: true }))
    // The decision line never has a path or a query
    expect(log).not.toContain('/internal/v1/ping')
    expect(log).not.toContain('secret-value')
  }, 60_000)

  it('refuses a host that is not on the list, and a listed private port', async () => {
    const outside = await inRunner(FETCH('http://example.com/'))
    expect(outside.out.trim()).toBe('status=403 reason=not_allowed body=Blocked by the Nexgile sandbox network p')
    const https = await inRunner(FETCH('https://example.com/'))
    // Bun's fetch hands back the gateway's answer to CONNECT as the response
    expect(https.out.trim()).toMatch(/^status=403 reason=not_allowed /)
    const database = await inRunner(FETCH(`http://host.docker.internal:${DATABASE_PORT}/`))
    expect(database.out.trim()).toMatch(/^status=403 reason=private_address body=/)
    const log = gatewayLog()
    expect(log).toContain('"host":"example.com","port":80,"allowed":false,"reason":"not_allowed"')
    expect(log).toContain('"host":"example.com","port":443,"allowed":false,"reason":"not_allowed"')
    expect(log).toContain(`"host":"host.docker.internal","port":${DATABASE_PORT},"allowed":false,"reason":"private_address"`)
  }, 60_000)

  it('gives the runner no route around the gateway', async () => {
    const gatewayAddress = run(['docker', 'container', 'inspect', '--format', `{{(index .NetworkSettings.Networks "${external}").Gateway}}`, name]).out.trim()
    const direct = `
const net = await import('net')
const targets = [[${JSON.stringify(gatewayAddress || '172.17.0.1')}, ${PLATFORM_PORT}], ['172.17.0.1', ${PLATFORM_PORT}], ['1.1.1.1', 443], ['169.254.169.254', 80]]
const results = []
for (const [host, port] of targets) {
  results.push(await new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 3000 })
    socket.once('connect', () => { socket.destroy(); resolve(host + '=connected') })
    socket.once('timeout', () => { socket.destroy(); resolve(host + '=timeout') })
    socket.once('error', (error) => resolve(host + '=' + (error.code ?? 'error')))
  }))
}
console.log(results.join(' '))
const dns = await import('dns/promises')
console.log('dns=' + await dns.lookup('example.com').then(() => 'resolved', (error) => error.code))`
    const result = await inRunner(direct)
    console.log(`docker-egress: from the runner without the gateway: ${result.out.trim().replace(/\n/g, ' ')}`)
    expect(result.out).not.toContain('=connected')
    expect(result.out).not.toContain('dns=resolved')
    expect(result.out).toContain('dns=')
  }, 60_000)

  it('relays a published port to the runner by name', async () => {
    const started = run([
      'docker', 'run', '-d', '--name', runner,
      ...dockerRunArgs({ seccompFile: DEFAULT_SECCOMP_FILE, network: name }),
      '-w', '/tmp',
      '--entrypoint', 'bun', testImage, '-e', `Bun.serve({ port: 9100, hostname: '0.0.0.0', fetch: () => new Response('runner-rpc-ok') }); console.log('serving')`,
    ])
    expect(started.code).toBe(0)
    let body = ''
    for (let attempt = 0; attempt < 50 && body !== 'runner-rpc-ok'; attempt++) {
      body = await fetch(`http://127.0.0.1:${relayPort}/`, { signal: AbortSignal.timeout(2000) }).then(r => r.text(), () => '')
      if (body !== 'runner-rpc-ok') await Bun.sleep(200)
    }
    expect(body).toBe('runner-rpc-ok')
    // The runner container itself has no published port
    expect(run(['docker', 'port', runner]).out.trim()).toBe('')
  }, 60_000)

  it('reuses a running gateway and starts a stopped one again', async () => {
    const before = run(['docker', 'container', 'inspect', '--format', '{{.Id}}', name]).out.trim()
    await startWorkspaceEgress({ workspaceId: id, image: testImage, externalNetwork: external, env, platformUrl })
    expect(run(['docker', 'container', 'inspect', '--format', '{{.Id}}', name]).out.trim()).toBe(before)
    expect(run(['docker', 'stop', '-t', '5', name]).code).toBe(0)
    await startWorkspaceEgress({ workspaceId: id, image: testImage, externalNetwork: external, env, platformUrl })
    expect(run(['docker', 'container', 'inspect', '--format', '{{.Id}} {{.State.Running}}', name]).out.trim()).toBe(`${before} true`)
    expect((await inRunner(FETCH(`http://host.docker.internal:${PLATFORM_PORT}/`))).out.trim()).toBe('status=200 reason= body=platform-ok')
  }, 120_000)

  it('refuses anything but development, an address for platform-api and a missing network', async () => {
    const base = { workspaceId: `${id}-x`, image: testImage, externalNetwork: external, platformUrl }
    await expect(startWorkspaceEgress({ ...base, env: { NEXGILE_ENV: 'test' } })).rejects.toThrow(/only with NEXGILE_ENV=development/)
    await expect(startWorkspaceEgress({ ...base, env: {} })).rejects.toThrow(/not unset/)
    await expect(startWorkspaceEgress({ ...base, env, platformUrl: 'http://172.17.0.1:4101' })).rejects.toThrow(DockerEgressError)
    await expect(startWorkspaceEgress({ ...base, env, externalNetwork: `${external}-missing` })).rejects.toThrow(/does not exist/)
    await expect(startWorkspaceEgress({ ...base, env, workspaceId: '../x' })).rejects.toThrow(/cannot name a Docker network/)
    expect(run(['docker', 'network', 'inspect', gatewayName(`${id}-x`)]).code).not.toBe(0)
  }, 60_000)

  it('removes the gateway and its network, and a second removal is fine', async () => {
    run(['docker', 'rm', '-f', runner])
    await stopWorkspaceEgress(id)
    expect(run(['docker', 'container', 'inspect', name]).code).not.toBe(0)
    expect(run(['docker', 'network', 'inspect', name]).code).not.toBe(0)
    await stopWorkspaceEgress(id)
  }, 60_000)
})

describe('platformEntry and gatewayName', () => {
  it('reads host:port from platformUrl', () => {
    expect(platformEntry('http://host.docker.internal:4101')).toBe('host.docker.internal:4101')
    expect(platformEntry('https://platform.internal')).toBe('platform.internal:443')
    expect(platformEntry('http://platform.internal/')).toBe('platform.internal:80')
  })
  it('refuses an address, another scheme or no URL', () => {
    for (const url of ['http://127.0.0.1:4101', 'http://[::1]:4101', 'ftp://host.docker.internal', 'host.docker.internal:4101', '']) {
      expect(() => platformEntry(url)).toThrow(DockerEgressError)
    }
  })
  it('names the network after the workspace and refuses a name Docker cannot take', () => {
    expect(gatewayName('ws_1')).toBe('nexgile-egress-ws_1')
    for (const bad of ['', '-x', 'a/b', 'a b', 'x'.repeat(64)]) expect(() => gatewayName(bad)).toThrow(DockerEgressError)
  })
})

describe('gatewayListening', () => {
  const line = (event: string, extra = '') => JSON.stringify({ level: 'info', msg: event, event, fields: { note: extra } })
  it('finds the gateway\'s egress.listening event among its JSON lines', () => {
    expect(gatewayListening(line('egress.listening'))).toBe(true)
    expect(gatewayListening(`warming up\n${line('egress.refused')}\n${line('egress.listening')}\n`)).toBe(true)
  })
  it('takes no other event, no line that only mentions it and no plain text', () => {
    expect(gatewayListening('')).toBe(false)
    expect(gatewayListening(line('egress.refused', 'egress.listening'))).toBe(false)
    expect(gatewayListening('error: bun is unable to write files: ReadOnlyFileSystem')).toBe(false)
    expect(gatewayListening('2026-11-30 info egress.listening port=3128')).toBe(false)
    expect(gatewayListening('{"event":"egress.listening"')).toBe(false)
  })
})
