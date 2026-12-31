/**
 * RUN-09 step 4, "Wiring": `wireDockerEgress` registers RUN-09's gateway with PLT-07's Docker provider in
 * development only, and the provider's create, status and delete then go through it. No Docker daemon is needed: the
 * module is a recording fake (or the real file, which only runs Docker when called) and `exec` records the calls.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_RUNNER_DOCKER_SECURITY_DIR, loadConfig, TEST_MASTER_KEY, type PlatformConfig } from '../../../config.ts'
import type { Logger } from '../../../observability/logger.ts'
import { runnerLabels, volumeSpec, type RunnerSpec } from '../provider.ts'
import { DEV_SERVICE_HOSTS, developmentModelHosts, developmentSourceHosts, DOCKER_EGRESS_FILE, DockerEgressWiringError, gatewayAllowList, usesDockerEgress, wireDockerEgress, type DockerEgressModule } from './docker-egress-wiring.ts'
import { containerName, DockerRunnerProvider, type DockerExec, type DockerExecResult } from './docker.ts'

const dir = mkdtempSync(join(tmpdir(), 'run09-wiring-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const ORG = '01970000-0000-7000-8000-0000000000aa'
const WS = '01970000-0000-7000-8000-000000000001'
const INST = '01970000-0000-7000-8000-0000000000cc'
const BASE = { DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: TEST_MASTER_KEY, PLATFORM_OIDC_CLIENT_ID: 'nexgile-web' }

let unregister: (() => void) | null = null
afterEach(() => {
  unregister?.()
  unregister = null
})

function config(env: Record<string, string> = {}): PlatformConfig {
  return loadConfig({ ...BASE, NEXGILE_ENV: 'development', RUNNER_PROVIDER: 'docker', ...env })
}

function memoryLogger() {
  const lines: Array<{ level: string; msg: string; fields: Record<string, unknown> | undefined }> = []
  const log = (level: string) => (msg: string, fields?: Record<string, unknown>) => void lines.push({ level, msg, fields })
  const logger: Logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), fatal: log('fatal'), child: () => logger, isLevelEnabled: () => true }
  return { logger, lines, events: () => lines.map(l => l.fields?.event) }
}

/** RUN-09's module as a recording fake. */
function fakeModule(over: Partial<DockerEgressModule> = {}) {
  const calls: Array<[string, ...unknown[]]> = []
  let published: { rpc: number; health: number } | null = { rpc: 41000, health: 41001 }
  const module: DockerEgressModule = {
    startWorkspaceEgress: async (opts) => {
      calls.push(['start', opts])
      const proxy = `http://nexgile-egress-${opts.workspaceId}:3128`
      return { network: `nexgile-egress-${opts.workspaceId}`, gateway: `nexgile-egress-${opts.workspaceId}`, runnerEnv: { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '', https_proxy: proxy, http_proxy: proxy, no_proxy: '' }, published: [] } as Awaited<ReturnType<DockerEgressModule['startWorkspaceEgress']>>
    },
    stopWorkspaceEgress: async (workspaceId) => void calls.push(['stop', workspaceId]),
    workspaceEgressPorts: async (workspaceId, runnerPorts) => (calls.push(['ports', workspaceId, runnerPorts]), published),
    ...over,
  }
  return { module, calls, setPublished: (p: typeof published) => (published = p) }
}

/** An exec that records its calls and answers with `respond` (default: exit 0, no output). */
function recordingExec(respond: (args: readonly string[]) => Partial<DockerExecResult> | undefined = () => undefined) {
  const calls: string[][] = []
  const exec: DockerExec = async (args) => {
    calls.push([...args])
    return { code: 0, stdout: '', stderr: '', ...(respond(args) ?? {}) }
  }
  return { exec, calls }
}

function spec(): RunnerSpec {
  return {
    orgId: ORG,
    workspaceId: WS,
    runnerInstanceId: INST,
    image: 'nexgile/cloud-runner:dev',
    resourceClass: 'small',
    volume: volumeSpec('small'),
    env: { TZ: 'UTC', NEXGILE_ENV: 'development', NEXGILE_RUNNER_MODE: 'platform', NEXGILE_WORKSPACE_ID: WS, NEXGILE_RUNNER_ID: INST },
    bootstrapToken: 'bootstrap-token-0123456789abcdefghijklmnopqrstuvwxyz',
    security: { profile: 'none' },
    labels: runnerLabels({ orgId: ORG, workspaceId: WS, runnerInstanceId: INST }),
  }
}

/** The workspace volume is already the provider's overlay with nosuid,nodev (docker-args.test.ts checks how it is made). */
const OVERLAY_OPTIONS = JSON.stringify({ device: 'overlay', o: 'lowerdir=/var/lib/docker/volumes/l/_data,upperdir=/var/lib/docker/volumes/u/_data,workdir=/var/lib/docker/volumes/w/_data,nosuid,nodev', type: 'overlay' })

function provider(respond: (args: readonly string[]) => Partial<DockerExecResult> | undefined = () => undefined) {
  const { exec, calls } = recordingExec((args) => respond(args) ?? (args[0] === 'volume' && args[1] === 'inspect' ? { stdout: `${OVERLAY_OPTIONS}\n` } : undefined))
  const p = new DockerRunnerProvider({
    env: 'development',
    network: 'nexgile-runners',
    platformUrl: 'http://host.docker.internal:4101',
    bootstrapDir: join(mkdtempSync(join(dir, 'case-')), 'runner-bootstrap'),
    devGhCaFile: join(dir, 'no-such-cert.pem'),
    hostPlatform: 'linux',
    exec,
  })
  return { p, calls }
}

const networkOf = (args: string[]) => args.filter((a, i) => args[i - 1] === '--network')

describe('usesDockerEgress', () => {
  test('only the Docker provider in development', () => {
    expect(usesDockerEgress(config())).toBe(true)
    expect(usesDockerEgress(config({ RUNNER_PROVIDER: 'fake' }))).toBe(false)
    expect(usesDockerEgress(loadConfig({ ...BASE, NEXGILE_ENV: 'test', RUNNER_PROVIDER: 'docker' }))).toBe(false)
    expect(usesDockerEgress(loadConfig({ ...BASE, NEXGILE_ENV: 'test' }))).toBe(false)
  })
})

describe('wireDockerEgress', () => {
  test("registers RUN-09's gateway once; the provider's create, status and delete go through it", async () => {
    const { module, calls, setPublished } = fakeModule()
    const loaded: string[] = []
    const network = recordingExec(args => (args[1] === 'inspect' ? { code: 1, stderr: 'Error response from daemon: network nexgile-runners not found' } : undefined))
    const { logger, lines, events } = memoryLogger()
    const cfg = config()
    unregister = await wireDockerEgress(cfg, logger, { load: async file => (loaded.push(file), module), exec: network.exec })
    expect(unregister).toBeFunction()
    expect(loaded).toEqual([join(cfg.runners.docker.securityDir, DOCKER_EGRESS_FILE)])
    expect(events()).toEqual(['runner_docker_egress_registered'])
    expect(lines[0]!.fields).toEqual({ event: 'runner_docker_egress_registered', external_network: 'nexgile-runners' })

    // A second call keeps the first registration and logs nothing more
    expect(await wireDockerEgress(cfg, logger, { load: async () => module })).toBe(unregister)
    expect(loaded).toHaveLength(1)
    expect(events()).toEqual(['runner_docker_egress_registered'])

    // create: the external network is created when missing, then the gateway starts with host ports Docker picks
    // Docker's answers: the runner's state, ports and workspace label (status), or its label alone (delete)
    const { p, calls: dockerCalls } = provider((args) => {
      if (args[0] !== 'container' || args[1] !== 'inspect') return undefined
      return { stdout: args[3]!.startsWith('{{json .State}}') ? `{"Status":"running","Running":true}\t{"9100/tcp":null,"9101/tcp":null}\t${WS}\n` : `${WS}\n` }
    })
    await p.create(spec())
    expect(network.calls).toEqual([
      ['network', 'inspect', '--format', '{{.Name}}', 'nexgile-runners'],
      ['network', 'create', '--label', 'nexgile.managed=1', 'nexgile-runners'],
    ])
    expect(calls[0]).toEqual(['start', {
      workspaceId: WS,
      image: 'nexgile/cloud-runner:dev',
      externalNetwork: 'nexgile-runners',
      // The gateway's list: the runner's (none in this spec) and the stack's model address
      env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' },
      platformUrl: 'http://host.docker.internal:4101',
      publish: { runnerHost: 'runner', ports: [{ hostPort: 0, runnerPort: 9100 }, { hostPort: 0, runnerPort: 9101 }] },
    }])
    const create = dockerCalls.find(c => c[0] === 'container' && c[1] === 'create')!
    expect(networkOf(create)).toEqual([`nexgile-egress-${WS}`])
    expect(create).not.toContain('nexgile-runners')
    expect(create).toContain(`HTTPS_PROXY=http://nexgile-egress-${WS}:3128`)
    expect(create.filter((a, i) => create[i - 1] === '-p')).toEqual([])

    // status: the endpoint is the gateway's published ports, read on every call
    expect((await p.status(containerName(INST))).endpoint).toEqual({ rpcUrl: 'ws://127.0.0.1:41000', healthUrl: 'http://127.0.0.1:41001/health' })
    setPublished(null)
    expect((await p.status(containerName(INST))).endpoint).toBeUndefined()
    expect(calls.filter(c => c[0] === 'ports')).toEqual([['ports', WS, { rpc: 9100, health: 9101 }], ['ports', WS, { rpc: 9100, health: 9101 }]])

    // delete: the runner, then the gateway and its network
    await p.delete(containerName(INST))
    expect(calls.at(-1)).toEqual(['stop', WS])
    await p.deleteWorkspaceResources(WS)
    expect(calls.at(-1)).toEqual(['stop', WS])
  })

  test("the gateway's list adds the stack's model address; the runner's own list is unchanged", async () => {
    const { module, calls } = fakeModule()
    const { logger } = memoryLogger()
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: recordingExec().exec })
    const { p, calls: dockerCalls } = provider()
    const listed = { ...spec(), env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,api.github.com,host.docker.internal:4110,host.docker.internal:4120' } }
    await p.create(listed)
    const started = calls[0]![1] as { env: Record<string, string> }
    // Already listed: not twice
    expect(started.env.NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com,api.github.com,host.docker.internal:4110,host.docker.internal:4120')
    unregister?.()
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: recordingExec().exec })
    await p.create({ ...spec(), env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com, api.github.com' } })
    expect((calls[1]![1] as { env: Record<string, string> }).env.NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com,api.github.com,host.docker.internal:4120')
    // The runner's container keeps its own list
    const create = dockerCalls.filter(c => c[0] === 'container' && c[1] === 'create').at(-1)!
    expect(create).toContain('NEXGILE_EGRESS_ALLOWED_DOMAINS=github.com, api.github.com')
    expect(create.join(' ')).not.toContain('4120')
  })

  test("an organisation that allowed host.docker.internal reaches WEB-16's fake OAuth MCP server and MCH-13's made-up clouds through the gateway; the runner's own list is unchanged", async () => {
    const { module, calls } = fakeModule()
    const { logger } = memoryLogger()
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: recordingExec().exec })
    const { p, calls: dockerCalls } = provider()
    await p.create({ ...spec(), env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,host.docker.internal,mcp.deepwiki.com' } })
    expect((calls[0]![1] as { env: Record<string, string> }).env.NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com,host.docker.internal,mcp.deepwiki.com,host.docker.internal:4120,host.docker.internal:4130,host.docker.internal:4146')
    const create = dockerCalls.filter(c => c[0] === 'container' && c[1] === 'create').at(-1)!
    expect(create.join(' ')).not.toMatch(/4130|4146/)
    // Without the bare host: not reachable
    unregister?.()
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: recordingExec().exec })
    await p.create({ ...spec(), env: { ...spec().env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,*.docker.internal' } })
    expect((calls[1]![1] as { env: Record<string, string> }).env.NEXGILE_EGRESS_ALLOWED_DOMAINS).toBe('github.com,*.docker.internal,host.docker.internal:4120')
  })

  test('the fake OAuth MCP server and the made-up clouds only for the bare development host', () => {
    expect(DEV_SERVICE_HOSTS).toEqual(['host.docker.internal:4130', 'host.docker.internal:4146'])
    expect(developmentSourceHosts(undefined)).toEqual([])
    expect(developmentSourceHosts('github.com, Host.Docker.Internal ')).toEqual([...DEV_SERVICE_HOSTS])
    expect(developmentSourceHosts('host.docker.internal:4110,*.docker.internal,docker.internal')).toEqual([])
  })

  test('only host names of DEV_ENDPOINT_HOSTS join the list, never an address', () => {
    expect(developmentModelHosts(['127.0.0.1:4120', 'host.docker.internal:4120', 'Host.Docker.Internal:4121', '[::1]:4120', 'localhost', 'x:', '10.0.0.1:80'])).toEqual(['host.docker.internal:4120', 'host.docker.internal:4121'])
    expect(gatewayAllowList(undefined, ['a:1'])).toBe('a:1')
    expect(gatewayAllowList('', [])).toBe('')
    expect(gatewayAllowList(' a , ,b ', ['b', 'c:2'])).toBe('a,b,c:2')
  })

  test('an existing external network is not created again; a failed creation fails the start', async () => {
    const { module, calls } = fakeModule()
    const network = recordingExec()
    const { logger } = memoryLogger()
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: network.exec })
    const { p } = provider()
    await p.create(spec())
    expect(network.calls).toEqual([['network', 'inspect', '--format', '{{.Name}}', 'nexgile-runners']])
    unregister?.()

    // Two creates at once: the second network create answers "already exists", which is fine
    const racing = recordingExec(args => (args[1] === 'inspect' ? { code: 1, stderr: 'not found' } : { code: 1, stderr: 'Error response from daemon: network with name nexgile-runners already exists' }))
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: racing.exec })
    await provider().p.create(spec())
    unregister?.()

    const broken = recordingExec(args => (args[1] === 'inspect' ? { code: 1, stderr: 'not found' } : { code: 1, stderr: 'permission denied while trying to connect to the Docker daemon socket' }))
    unregister = await wireDockerEgress(config(), logger, { load: async () => module, exec: broken.exec })
    const started = calls.length
    await expect(provider().p.create(spec())).rejects.toThrow(/creating the network nexgile-runners: permission denied/)
    expect(calls.length).toBe(started)
  })

  test('does nothing in test, with the fake provider or without a provider', async () => {
    const { logger, lines } = memoryLogger()
    let loads = 0
    const load = async () => (loads++, fakeModule().module)
    for (const cfg of [loadConfig({ ...BASE, NEXGILE_ENV: 'test', RUNNER_PROVIDER: 'docker' }), loadConfig({ ...BASE, NEXGILE_ENV: 'test' }), config({ RUNNER_PROVIDER: 'fake' })]) {
      expect(await wireDockerEgress(cfg, logger, { load })).toBeNull()
    }
    expect(loads).toBe(0)
    expect(lines).toEqual([])
    // Without the registration, runners join RUNNER_DOCKER_NETWORK directly (PLT-07 step 4)
    const { p, calls } = provider()
    await p.create(spec())
    expect(networkOf(calls.find(c => c[0] === 'container' && c[1] === 'create')!)).toEqual(['nexgile-runners'])
  })

  test('a module that cannot be loaded, or is not RUN-09\'s, stops the start and registers nothing', async () => {
    const { logger, lines } = memoryLogger()
    await expect(wireDockerEgress(config(), logger, { load: async () => { throw new Error('Cannot find module') } })).rejects.toThrow(DockerEgressWiringError)
    await expect(wireDockerEgress(config(), logger, { load: async () => { throw new Error('Cannot find module') } })).rejects.toThrow(/Could not load RUN-09's egress gateway from .*docker-egress\.ts: Cannot find module/)
    await expect(wireDockerEgress(config(), logger, { load: async () => ({ startWorkspaceEgress: () => {}, stopWorkspaceEgress: () => {} }) })).rejects.toThrow(/does not export workspaceEgressPorts/)
    await expect(wireDockerEgress(config(), logger, { load: async () => null })).rejects.toThrow(/does not export startWorkspaceEgress, stopWorkspaceEgress, workspaceEgressPorts/)
    // A folder without the file: named by its setting
    const empty = mkdtempSync(join(dir, 'security-'))
    const base = config()
    const elsewhere = { ...base, runners: { ...base.runners, docker: { ...base.runners.docker, securityDir: empty } } }
    await expect(wireDockerEgress(elsewhere, logger)).rejects.toThrow(/RUNNER_DOCKER_SECURITY_DIR has no docker-egress\.ts/)
    // A file that does not load
    writeFileSync(join(empty, DOCKER_EGRESS_FILE), 'export const x = ;\n')
    await expect(wireDockerEgress(elsewhere, logger)).rejects.toThrow(/Could not load RUN-09's egress gateway/)
    expect(lines).toEqual([])
    const { p, calls } = provider()
    await p.create(spec())
    expect(networkOf(calls.find(c => c[0] === 'container' && c[1] === 'create')!)).toEqual(['nexgile-runners'])
  })

  test("the default loader imports RUN-09's docker-egress.ts from this checkout (no Docker call until a runner starts)", async () => {
    const { logger, events } = memoryLogger()
    const cfg = config()
    expect(cfg.runners.docker.securityDir).toBe(DEFAULT_RUNNER_DOCKER_SECURITY_DIR)
    const network = recordingExec()
    unregister = await wireDockerEgress(cfg, logger, { exec: network.exec })
    expect(unregister).toBeFunction()
    expect(events()).toEqual(['runner_docker_egress_registered'])
    expect(network.calls).toEqual([])
    // RUN-09's own check runs before Docker: an environment that is not development is refused
    const { p } = provider()
    const test = { ...spec(), env: { ...spec().env, NEXGILE_ENV: 'test' } }
    await expect(p.create(test)).rejects.toThrow(/only with NEXGILE_ENV=development/)
  })
})

describe('the platform-api image', () => {
  // The image starts in development with the Docker provider (infra/api/smoke-test.sh), so it loads the module at start.
  // 9bc2a97de shipped the wiring without the file and every image smoke stopped at start (#501, dev209's report).
  const root = join(DEFAULT_RUNNER_DOCKER_SECURITY_DIR, '..', '..', '..')
  const security = 'infra/runner/security/'

  test(`copies ${DOCKER_EGRESS_FILE} into ${security}, next to the profile, and .dockerignore lets it through`, () => {
    const dockerfile = readFileSync(join(root, 'infra/Dockerfile.api'), 'utf8').replace(/\\\n\s*/g, ' ')
    const copied = dockerfile.split('\n').filter(line => /^COPY\s/.test(line)).map(line => line.trim().split(/\s+/).slice(1))
      .filter(words => words.at(-1) === security).flatMap(words => words.slice(0, -1))
    expect(copied).toEqual(expect.arrayContaining([`${security}profile.json`, `${security}seccomp-runner.json`, `${security}${DOCKER_EGRESS_FILE}`]))
    const ignore = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n').map(line => line.trim())
    const dropped = ignore.lastIndexOf('infra/')
    expect(dropped).toBeGreaterThanOrEqual(0)
    expect(ignore.indexOf(`!${security}${DOCKER_EGRESS_FILE}`)).toBeGreaterThan(dropped)
  })

  test(`${DOCKER_EGRESS_FILE} imports only Node's own modules, so the one file is enough`, () => {
    const source = readFileSync(join(DEFAULT_RUNNER_DOCKER_SECURITY_DIR, DOCKER_EGRESS_FILE), 'utf8')
    const specifiers = [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"\n]*?from\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1] ?? m[2]!)
    expect(specifiers.filter(specifier => !specifier.startsWith('node:'))).toEqual([])
  })
})
