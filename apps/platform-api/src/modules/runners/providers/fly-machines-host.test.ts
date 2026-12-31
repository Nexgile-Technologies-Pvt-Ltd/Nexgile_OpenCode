/**
 * ADR 0015: the Fly Machines binding of `RunnerHost`, against Fly.io's Machines API in memory (`fly-fake-api.ts`,
 * which answers the way Fly.io was measured to) and through `HostedRunnerProvider` with the real runner CA and
 * RUN-09's own docker-egress.ts: PLT-07's provider contract, the two Machines of a sandbox field by field, the
 * firewalls' texts, the network policies' fail-closed check, volumes and their names, secret files, every phase, and
 * the errors. What a Machine really does with its firewall is not here: docs/cloud/fly.md records that test, run on
 * Fly.io itself.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as dockerEgress from '../../../../../../infra/runner/security/docker-egress.ts'
import { loadConfig, TEST_MASTER_KEY } from '../../../config.ts'
import { providerFor } from '../index.ts'
import { runProviderContract } from '../provider-contract.ts'
import { runVolumeCopiesContract, type CopiesHarness } from '../volume-copies-contract.ts'
import { FakeFlyApi, FIREWALL_PATH, type FakeMachine, type FakeVolume } from './fly-fake-api.ts'
import {
  checkSandboxRequest,
  directEndpoints,
  FLY_DIR,
  FLY_RESOLVER,
  FLY_RUNTIME_CLASS,
  FLY_VOLUME_KEY_ID,
  FlyMachinesRunnerHost,
  flyRunnerDomain,
  flyVolumeName,
  GATEWAY_RETRIES,
  gatewayFirewall,
  gatewayHostName,
  gatewayNameOf,
  hostsFile,
  INIT_FILE,
  PIDS_LIMIT_ENV,
  policyProblem,
  RUNNER_COMMAND,
  RUNNER_WORKDIR,
  runnerFirewall,
  sandboxOf,
  workspaceOfFlyVolume,
  type FlyMachinesRunnerHostOptions,
} from './fly-machines-host.ts'
import { podSecurityFromProfile, type RunnerPodSecurity, type RunnerProfileShape } from './hosted-security.ts'
import { HostedProviderError, HostedRunnerProvider, sandboxNameOf, secretNameOf, tlsSecretNameOf, volumeNameOf } from './hosted.ts'
import { createRunnerCa, RunnerCaIssuer } from './runner-ca.ts'
import { RunnerHostError, type HostSandboxRequest } from './runner-host.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../../../../..')
const SECURITY_DIR = join(REPO_ROOT, 'infra/runner/security')
const security: RunnerPodSecurity = podSecurityFromProfile(JSON.parse(readFileSync(join(SECURITY_DIR, 'profile.json'), 'utf-8')) as RunnerProfileShape)
const INIT = readFileSync(join(SECURITY_DIR, INIT_FILE), 'utf-8')
const RUNNERS = 'nexgile-test-runners'
const EGRESS = 'nexgile-test-egress'
const REPO = `registry.fly.io/${RUNNERS}`
const DIGEST = `sha256:${'ab'.repeat(32)}`
const IMAGE = `${REPO}@${DIGEST}`
const DOMAIN = flyRunnerDomain(RUNNERS)
const PLATFORM_HOST = 'nexgile-test-api.internal'
const PLATFORM_IP = 'fdaa:0:9:a7b:1:0:0:2'
const MOUNT = '/run/nexgile-bootstrap'
const call = () => ({ signal: AbortSignal.timeout(5_000) })

const fakes: FakeFlyApi[] = []
const dirs: string[] = []
afterAll(() => {
  for (const f of fakes) f.close()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** The policies docs/cloud/fly.md sets on the two apps. */
function policies(fake: FakeFlyApi, egress: number[] = [3128, 8081]): void {
  const ports = (list: number[]) => list.map((port) => ({ protocol: 'tcp', port }))
  fake.policies.set(RUNNERS, [
    {
      id: 'p1',
      name: 'runner-ports',
      netpolSelector: { all: true },
      rules: [
        { action: 'allow', direction: 'egress', ports: ports(egress) },
        { action: 'allow', direction: 'ingress', ports: ports([9100, 9101]) },
      ],
    },
  ])
  fake.policies.set(EGRESS, [{ id: 'p2', name: 'gateway-ingress', netpolSelector: { all: true }, rules: [{ action: 'allow', direction: 'ingress', ports: ports([3128]) }] }])
}

function make(over: Partial<FlyMachinesRunnerHostOptions> = {}, o: { policies?: boolean } = {}) {
  const fake = new FakeFlyApi([RUNNERS, EGRESS])
  fakes.push(fake)
  if (o.policies !== false) policies(fake)
  return { fake, host: hostOn(fake, over) }
}

function hostOn(fake: FakeFlyApi, over: Partial<FlyMachinesRunnerHostOptions> = {}): FlyMachinesRunnerHost {
  return new FlyMachinesRunnerHost({
    apiUrl: fake.url,
    runnersApp: RUNNERS,
    tokenFile: fake.tokenFile(RUNNERS),
    egressApp: EGRESS,
    egressTokenFile: fake.tokenFile(EGRESS),
    region: 'iad',
    encryptionKeyId: FLY_VOLUME_KEY_ID,
    init: INIT,
    egress: { module: dockerEgress },
    resolve: async (host) => (host === PLATFORM_HOST ? [PLATFORM_IP] : []),
    fetch: fake.fetch,
    gatewayWaitMs: 3_000,
    stopMarginMs: 1_000,
    ...over,
  })
}

const ids = () => ({ ws: Bun.randomUUIDv7(), instance: Bun.randomUUIDv7(), org: Bun.randomUUIDv7() })

function sandboxRequest(over: Partial<HostSandboxRequest> = {}, id = ids()): HostSandboxRequest {
  const name = sandboxNameOf(id.instance)
  return {
    name,
    image: IMAGE,
    runtimeClass: FLY_RUNTIME_CLASS,
    resources: { cpus: 1, memoryMiB: 2048, pids: 1024, ephemeralGiB: 1 },
    env: { NEXGILE_ENV: 'test', TZ: 'UTC', NEXGILE_RPC_TLS_CA: `${MOUNT}/rpc-ca.crt`, NEXGILE_WORKSPACE_ID: id.ws, NEXGILE_PLATFORM_URL: `https://${PLATFORM_HOST}:8081`, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,registry.npmjs.org' },
    labels: { 'nexgile.managed': '1', 'nexgile.org': id.org, 'nexgile.workspace': id.ws, 'nexgile.instance': id.instance },
    dnsName: `${name}.${DOMAIN}`,
    ports: { rpc: 9100, health: 9101 },
    volume: { name: volumeNameOf(id.ws), mountPath: '/data' },
    secrets: { names: [tlsSecretNameOf(id.instance), secretNameOf(id.instance)], mountPath: MOUNT },
    security,
    ...over,
  }
}

const SECRET_TEXTS = { cert: 'CERT-pem-of-the-test', key: 'KEY-pem-of-the-test-0123456789', ca: 'CA-pem-of-the-test', credential: `nxr_boot_${'s'.repeat(40)}` } // gitleaks:allow: made-up PEM texts and boot credential that the tests check are never logged, not secrets (#839)

async function rejection(p: Promise<unknown>): Promise<RunnerHostError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(RunnerHostError)
  return err as RunnerHostError
}

/** The volume and the two secrets a request's sandbox needs. */
async function prepare(host: FlyMachinesRunnerHost, req: HostSandboxRequest): Promise<void> {
  const workspace = req.labels['nexgile.workspace'] ?? ''
  if (!(await host.getVolume(req.volume.name, call()))) await host.createVolume({ name: req.volume.name, sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: { 'nexgile.managed': '1', 'nexgile.workspace': workspace } }, call())
  const [tls, boot] = req.secrets.names as [string, string]
  await host.putSecretFiles({ name: tls, labels: req.labels, files: { 'rpc-tls.crt': SECRET_TEXTS.cert, 'rpc-tls.key': SECRET_TEXTS.key, 'rpc-ca.crt': SECRET_TEXTS.ca } }, call())
  await host.putSecretFiles({ name: boot, labels: req.labels, files: { 'runner-credential': SECRET_TEXTS.credential } }, call())
}

async function created(host: FlyMachinesRunnerHost, over: Partial<HostSandboxRequest> = {}) {
  const req = sandboxRequest(over)
  await prepare(host, req)
  await host.createSandbox(req, call())
  return req
}

async function running(host: FlyMachinesRunnerHost) {
  const req = await created(host)
  await host.startSandbox(req.name, call())
  expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
  return req
}

function pair(fake: FakeFlyApi, name: string): { runner: FakeMachine; gateway: FakeMachine } {
  return { runner: fake.machineNamed(RUNNERS, name) as FakeMachine, gateway: fake.machineNamed(EGRESS, gatewayNameOf(name)) as FakeMachine }
}

// ── The shared suite, through the adapter ─────────────────────────────────────────────────────────────────────────

const contractHarness = async (): Promise<CopiesHarness | { skip: string }> => {
  if (process.platform === 'darwin') return { skip: 'the fake gives each Machine a 127.77.x.y address (macOS has 127.0.0.1 only)' }
  const fake = new FakeFlyApi([RUNNERS, EGRESS], { health: true })
  fakes.push(fake)
  // Fly.io moves the data of a fork after its answer
  fake.forkReads = 3
  // the contract's runners name http://127.0.0.1:1 as their platform
  policies(fake, [3128, 1])
  const host = hostOn(fake)
  const dir = mkdtempSync(join(tmpdir(), 'fly-runner-ca-'))
  dirs.push(dir)
  const ca = createRunnerCa({ commonName: 'test runner CA' })
  writeFileSync(join(dir, 'ca.crt'), ca.certPem)
  writeFileSync(join(dir, 'ca.key'), ca.keyPem)
  const provider = new HostedRunnerProvider({
    host,
    env: 'test',
    runnerPlatformUrl: 'http://127.0.0.1:1',
    imageRepository: REPO,
    encryptionKeyId: FLY_VOLUME_KEY_ID,
    runtimeClass: FLY_RUNTIME_CLASS,
    security,
    tls: new RunnerCaIssuer({ certFile: join(dir, 'ca.crt'), keyFile: join(dir, 'ca.key') }),
    runnerDomain: host.runnerDomain,
    callTimeoutMs: 3_000,
    deleteConfirmMs: 5_000,
    pollMs: 20,
  })
  const volumeOf = (ref: string) => {
    const id = fake.machineNamed(RUNNERS, ref)?.config.mounts?.[0]?.volume
    const volume = id ? fake.volumes.get(id) : undefined
    if (!volume) throw new Error(`no volume is mounted by ${ref}`)
    return volume
  }
  return {
    provider,
    image: IMAGE,
    runningWithinMs: 5_000,
    volume: {
      write: async (ref, path, text) => void volumeOf(ref).files.set(`workspace/${path}`, text),
      read: async (ref, path) => volumeOf(ref).files.get(`workspace/${path}`) ?? null,
    },
  }
}

runProviderContract('hosted (fly-machines binding, fake Machines API)', contractHarness)
runVolumeCopiesContract('hosted (fly-machines binding, fake Machines API)', contractHarness)

// ── Names ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('names', () => {
  test("the runner domain is the name Fly.io's DNS answers for a Machine's metadata", () => {
    expect(DOMAIN).toBe(`nexgile_sandbox.kv._metadata.${RUNNERS}.internal`)
    expect(gatewayNameOf('nexgile-runner-x')).toBe('nexgile-runner-x-egress')
    expect(gatewayHostName('nexgile-runner-x')).toBe('nexgile-runner-x-egress.gateway.internal')
  })

  test("a workspace's volume name fits a Fly volume's 30 characters and gives the id back", () => {
    for (let i = 0; i < 50; i++) {
      const id = Bun.randomUUIDv7()
      const name = flyVolumeName(volumeNameOf(id)) as string
      expect(name).toMatch(/^ws_[a-z2-7]{26}$/)
      expect(name.length).toBe(29)
      expect(workspaceOfFlyVolume(name)).toBe(id)
    }
    expect(flyVolumeName(volumeNameOf('0d000000-0000-7000-8000-00000000000d'))).toBe('ws_buaaaaaaabyabaaaaaaaaaaabu')
    for (const other of ['data', 'nexgile-ws-not-an-id', `nexgile-ws-${Bun.randomUUIDv7()}-x`, '']) expect(flyVolumeName(other)).toBeNull()
    for (const other of ['ws_short', 'pgdata', `ws_${'a'.repeat(25)}1`, `ws_${'7'.repeat(26)}`]) expect(workspaceOfFlyVolume(other)).toBeNull()
  })
})

// ── The firewalls ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('the firewalls', () => {
  const GW = 'fdaa:0:2:a7b:5:0:0:2'
  const RUNNER = 'fdaa:0:1:a7b:6:0:0:2'

  test("a runner's rules: out to its gateway's port and its direct hosts only, in from platform-api only, everything else refused", () => {
    const text = runnerFirewall({ gateway: { address: GW, port: 3128 }, direct: [{ address: PLATFORM_IP, port: 8081 }], callers: [PLATFORM_IP], ports: { rpc: 9100, health: 9101 } })
    const lines = text.split('\n').map((l) => l.trim())
    expect(lines[0]).toBe('flush ruleset')
    for (const chain of ['input', 'output', 'forward']) expect(text).toContain(`type filter hook ${chain} priority 0; policy drop;`)
    // every accept of the output chain, in order: loopback, answers, neighbour discovery, the gateway, the platform
    const output = text.slice(text.indexOf('chain output'), text.indexOf('chain forward'))
    expect(output.split('\n').map((l) => l.trim()).filter((l) => l.includes('accept'))).toEqual([
      'oif "lo" accept',
      'ct state established,related accept',
      'icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-solicit } accept',
      `ip6 daddr ${GW} tcp dport 3128 accept`,
      `ip6 daddr ${PLATFORM_IP} tcp dport 8081 accept`,
    ])
    expect(output).toContain('    reject\n')
    const input = text.slice(text.indexOf('chain input'), text.indexOf('chain output'))
    expect(input).toContain(`ip6 saddr ${PLATFORM_IP} tcp dport { 9100, 9101 } accept`)
    expect(input.match(/dport/g)?.length).toBe(1)
    // no DNS, no echo, no UDP at all
    for (const never of ['udp', '53', 'echo-request', FLY_RESOLVER]) expect(text).not.toContain(never)
    // an IPv4 address gets the IPv4 form
    expect(runnerFirewall({ gateway: { address: '10.0.0.5', port: 3128 }, direct: [], callers: ['10.0.0.9'], ports: { rpc: 9100, health: 9101 } })).toContain('ip daddr 10.0.0.5 tcp dport 3128 accept')
  })

  test("a gateway's rules: in from its runner only; out to the internet and Fly.io's resolver, never to a private address", () => {
    const text = gatewayFirewall({ runner: RUNNER, port: 3128 })
    const input = text.slice(text.indexOf('chain input'), text.indexOf('chain output'))
    expect(input).toContain(`ip6 saddr ${RUNNER} tcp dport 3128 accept`)
    expect(input.match(/dport/g)?.length).toBe(1)
    const output = text.slice(text.indexOf('chain output'), text.indexOf('chain forward')).split('\n').map((l) => l.trim())
    const at = (needle: string) => output.findIndex((l) => l.startsWith(needle))
    // the resolver is let through before the private ranges are refused, and those before the general accept
    expect(at(`ip6 daddr ${FLY_RESOLVER} meta l4proto { tcp, udp } th dport 53 accept`)).toBeGreaterThan(0)
    expect(at('ip6 daddr { fc00::/7, fe80::/10, ff00::/8 } reject')).toBeGreaterThan(at(`ip6 daddr ${FLY_RESOLVER}`))
    expect(at('ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/3 } reject')).toBeGreaterThan(at('ip6 daddr { fc00::/7'))
    expect(at('meta l4proto { tcp, udp } accept')).toBeGreaterThan(at('ip daddr { 0.0.0.0/8'))
    expect(output[at('meta l4proto { tcp, udp } accept') + 1]).toBe('reject')
  })

  test("AGT-8: a Specs agent workspace's runner reaches its gateway's browse port too, and its gateway takes it from that runner only", () => {
    const base = { gateway: { address: GW, port: 3128 }, direct: [], callers: [PLATFORM_IP], ports: { rpc: 9100, health: 9101 } }
    const runner = runnerFirewall({ ...base, gateway: { ...base.gateway, browsePort: 3129 } })
    const out = runner.slice(runner.indexOf('chain output'), runner.indexOf('chain forward'))
    expect(out).toContain(`ip6 daddr ${GW} tcp dport 3128 accept`)
    expect(out).toContain(`ip6 daddr ${GW} tcp dport 3129 accept`)
    expect(out.match(/dport/g)?.length).toBe(2)
    // Any other runner: as before, the gateway's port only
    expect(runnerFirewall(base)).not.toContain('3129')
    expect(runnerFirewall({ ...base, gateway: { ...base.gateway, browsePort: null } })).toBe(runnerFirewall(base))
    const gateway = gatewayFirewall({ runner: RUNNER, port: 3128, browsePort: 3129 })
    const input = gateway.slice(gateway.indexOf('chain input'), gateway.indexOf('chain output'))
    expect(input).toContain(`ip6 saddr ${RUNNER} tcp dport 3129 accept`)
    expect(input.match(/dport/g)?.length).toBe(2)
    expect(gatewayFirewall({ runner: RUNNER, port: 3128 })).not.toContain('3129')
  })

  test('only addresses and ports reach a rule: anything else is refused, never written', () => {
    const base = { gateway: { address: GW, port: 3128 }, direct: [], callers: [PLATFORM_IP], ports: { rpc: 9100, health: 9101 } }
    for (const bad of ['fdaa::1 accept; ip6 daddr ::/0', 'example.com', '', '10.0.0.1/0', `${GW}\n    accept`]) {
      expect(() => runnerFirewall({ ...base, gateway: { address: bad, port: 3128 } })).toThrow('a firewall rule needs an address')
      expect(() => runnerFirewall({ ...base, callers: [bad] })).toThrow('a firewall rule needs an address')
      expect(() => gatewayFirewall({ runner: bad, port: 3128 })).toThrow('a firewall rule needs an address')
    }
    for (const bad of [0, 65_536, 3128.5, Number.NaN]) expect(() => runnerFirewall({ ...base, gateway: { address: GW, port: bad } })).toThrow('a firewall rule needs a port')
    expect(() => runnerFirewall({ ...base, callers: [] })).toThrow("needs platform-api's address")
  })

  test('host entries: one line for each address, names only', () => {
    expect(hostsFile([{ host: 'a.internal', addresses: [GW] }, { host: 'b.internal', addresses: [GW, PLATFORM_IP] }, { host: '10.0.0.1', addresses: ['10.0.0.1'] }])).toBe(`${GW} a.internal b.internal\n${PLATFORM_IP} b.internal\n`)
  })

  test('the direct hosts are the platform, JWKS and collector URLs, each once with its port', () => {
    expect(directEndpoints({ NEXGILE_PLATFORM_URL: 'https://Api.Internal:8081/x', NEXGILE_RUNNER_JWKS_URL: 'https://api.internal:8081/jwks', NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://otel.internal', OTHER_URL: 'https://elsewhere.example' })).toEqual([
      { key: 'NEXGILE_PLATFORM_URL', host: 'api.internal', port: 8081 },
      { key: 'NEXGILE_RUNNER_OTLP_ENDPOINT', host: 'otel.internal', port: 80 },
    ])
  })
})

// ── The files the binding stands on ───────────────────────────────────────────────────────────────────────────────

describe('the init script and the images', () => {
  test("the binding runs the runner image's own entrypoint and working folder", () => {
    const dockerfile = readFileSync(join(REPO_ROOT, 'infra/Dockerfile.runner'), 'utf-8')
    const entrypoint = /^ENTRYPOINT (\[.*\])$/m.exec(dockerfile)?.[1]
    expect(JSON.parse(entrypoint ?? '[]')).toEqual([...RUNNER_COMMAND])
    expect([...dockerfile.matchAll(/^WORKDIR (\S+)$/gm)].at(-1)?.[1]).toBe(RUNNER_WORKDIR)
    expect([...dockerfile.matchAll(/^USER (\d+):(\d+)$/gm)].at(-1)?.slice(1).map(Number)).toEqual([security.runAsUser, security.runAsGroup])
    // the init loads the firewall with nft, which the image must carry
    expect(dockerfile).toMatch(/apt-get install .*\bnftables\b/)
  })

  test("platform-api's image carries the init script beside the runner profile", () => {
    const dockerfile = readFileSync(join(REPO_ROOT, 'infra/Dockerfile.api'), 'utf-8')
    expect(dockerfile).toContain(`infra/runner/security/${INIT_FILE}`)
  })

  test('the init script: a firewall or nothing, then the secrets into memory, a read-only root, and the command as the user with no capability', () => {
    expect(INIT.startsWith('#!/bin/sh\n')).toBe(true)
    expect(INIT).not.toContain('\r')
    expect(INIT).toContain('set -eu')
    const at = (needle: string) => {
      const i = INIT.indexOf(needle)
      expect(i).toBeGreaterThan(-1)
      return i
    }
    const firewall = at('nft -f "$dir/firewall.nft"')
    // the rules are checked after they load, and nothing of the Machine's work comes before them
    expect(at("grep -q 'policy drop'")).toBeGreaterThan(firewall)
    expect(at('mount -t tmpfs')).toBeGreaterThan(firewall)
    expect(at('mount -o remount,bind,ro /')).toBeGreaterThan(at('mount -t tmpfs'))
    const drop = at('exec setpriv --reuid "$uid" --regid "$gid" --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all -- "$@"')
    expect(drop).toBeGreaterThan(at('mount -o remount,bind,ro /'))
    expect(INIT.slice(drop).trim().split('\n').length).toBe(1)
    // a runner asks no resolver
    expect(INIT).toContain('nameserver 127.0.0.1')
    expect(() => hostOn(new FakeFlyApi([RUNNERS, EGRESS]), { init: 'echo not the script' })).toThrow("is not the Machines' init script")
  })
})

// ── Requests ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe('what a sandbox request may ask', () => {
  const refuses = (over: Partial<HostSandboxRequest>, message: string) => expect(() => checkSandboxRequest(sandboxRequest(over), DOMAIN)).toThrow(message)

  test('the adapter\'s request passes; a weaker or wider one is refused before any call', () => {
    expect(() => checkSandboxRequest(sandboxRequest(), DOMAIN)).not.toThrow()
    refuses({ image: `${REPO}:latest` }, 'by digest only')
    refuses({ runtimeClass: 'runc' }, `runtimeClass must be ${FLY_RUNTIME_CLASS}`)
    refuses({ resources: { cpus: 3, memoryMiB: 2048, pids: 1024, ephemeralGiB: 1 } }, 'cpus must be 1, 2, 4, 8 or 16')
    refuses({ resources: { cpus: 1, memoryMiB: 4096, pids: 1024, ephemeralGiB: 1 } }, 'memoryMiB must be a multiple of 256')
    refuses({ dnsName: 'nexgile-runner-x.elsewhere.internal' }, 'dnsName must be')
    refuses({ volume: { name: 'data', mountPath: '/data' } }, 'the volume must be named nexgile-ws-<workspace id>')
    refuses({ ports: { rpc: 9100, health: 9100 } }, 'the RPC and health ports must differ')
    refuses({ secrets: { names: ['nexgile-boot-x'], mountPath: '/data/secrets' } }, 'the secrets mount path overlaps /data')
    refuses({ secrets: { names: ['nexgile-boot-x'], mountPath: `${FLY_DIR}/x` } }, `the secrets mount path overlaps ${FLY_DIR}`)
    refuses({ security: { ...security, runAsUser: 0 } }, 'runAsUser')
    refuses({ labels: { 'nexgile.managed': 'yes please; rm -rf' } }, 'labels hold ids only')
    const req = sandboxRequest()
    for (const key of ['HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'NEXGILE_RPC_HOST', PIDS_LIMIT_ENV]) refuses({ env: { ...req.env, [key]: 'x' } }, `${key} is set by the binding`)
    refuses({ env: { ...req.env, NEXGILE_ENV: 'elsewhere' } }, 'NEXGILE_ENV must be one of')
  })

  test('a refused request creates nothing', async () => {
    const { fake, host } = make()
    const req = sandboxRequest({ image: `${REPO}:latest` })
    await prepare(host, req)
    const before = fake.calls.length
    expect((await rejection(host.createSandbox(req, call()))).code).toBe('invalid')
    expect(fake.calls.length).toBe(before)
    expect(fake.machines.size).toBe(0)
  })
})

// ── The network policies ──────────────────────────────────────────────────────────────────────────────────────────

describe("Fly.io's network policies: no sandbox without them", () => {
  const rule = (direction: string, ports: number[], protocol = 'tcp') => ({ action: 'allow', direction, ports: ports.map((port) => ({ protocol, port })) })

  test('policyProblem: every Machine covered, TCP to the allowed ports and nothing more', () => {
    const good = [{ netpolSelector: { all: true }, rules: [rule('egress', [3128, 8081]), rule('ingress', [9100, 9101])] }]
    expect(policyProblem(good, 'egress', [3128, 8081])).toBeNull()
    expect(policyProblem(good, 'ingress', [9100, 9101])).toBeNull()
    expect(policyProblem([], 'egress', [3128])).toContain('has no network policy')
    // a policy for some Machines only does not cover a new one
    expect(policyProblem([{ netpolSelector: { all: false }, rules: [rule('egress', [3128])] }], 'egress', [3128])).toContain('has no network policy')
    // only the other direction is covered
    expect(policyProblem([{ netpolSelector: { all: true }, rules: [rule('ingress', [9100])] }], 'egress', [3128])).toContain('has no network policy')
    expect(policyProblem([{ netpolSelector: { all: true }, rules: [rule('egress', [3128, 5432])] }], 'egress', [3128])).toContain('allows egress beyond TCP 3128')
    expect(policyProblem([{ netpolSelector: { all: true }, rules: [rule('egress', [3128], 'udp')] }], 'egress', [3128])).toContain('allows egress beyond TCP 3128')
    // a second policy that opens more is seen too
    expect(policyProblem([...good, { netpolSelector: { all: false }, rules: [rule('egress', [22])] }], 'egress', [3128, 8081])).toContain('allows egress beyond')
  })

  test('createSandbox and startSandbox refuse while a policy is missing or wider, and make no Machine', async () => {
    for (const setup of [
      (_: FakeFlyApi) => {},
      (f: FakeFlyApi) => {
        policies(f)
        f.policies.set(EGRESS, [])
      },
      (f: FakeFlyApi) => policies(f, [3128, 8081, 5432]),
    ]) {
      const { fake, host } = make({}, { policies: false })
      setup(fake)
      const req = sandboxRequest()
      await prepare(host, req)
      const err = await rejection(host.createSandbox(req, call()))
      expect(err.code).toBe('unavailable')
      expect(err.message).toContain('no sandbox is created without it')
      expect(fake.machines.size).toBe(0)
    }
  })

  test('a policy that is taken away later stops the next start (the check is read again after a minute)', async () => {
    let now = 1_000_000
    const { fake, host } = make({ now: () => now })
    const req = await created(host)
    fake.policies.set(RUNNERS, [])
    now += 61_000
    expect((await rejection(host.startSandbox(req.name, call()))).code).toBe('unavailable')
    expect(pair(fake, req.name).runner.state).toBe('created')
  })
})

// ── Volumes ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe('volumes', () => {
  const volume = (ws: string, over: Record<string, unknown> = {}) => ({ name: volumeNameOf(ws), sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: { 'nexgile.managed': '1', 'nexgile.workspace': ws }, ...over })

  test('create, get, delete: an encrypted Fly volume named after the workspace, in the region', async () => {
    const { fake, host } = make()
    const ws = Bun.randomUUIDv7()
    expect(await host.getVolume(volumeNameOf(ws), call())).toBeNull()
    const made = await host.createVolume(volume(ws), call())
    expect(made).toEqual({ name: volumeNameOf(ws), sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: { 'nexgile.managed': '1', 'nexgile.workspace': ws } })
    expect(fake.calls.find((c) => c.method === 'POST' && c.path === '/volumes')?.body).toEqual({ name: flyVolumeName(volumeNameOf(ws)), region: 'iad', size_gb: 10, encrypted: true })
    expect(await host.getVolume(volumeNameOf(ws), call())).toEqual(made)
    expect((await rejection(host.createVolume(volume(ws), call()))).code).toBe('conflict')
    await host.deleteVolume(volumeNameOf(ws), call())
    expect(await host.getVolume(volumeNameOf(ws), call())).toBeNull()
    expect((await rejection(host.deleteVolume(volumeNameOf(ws), call()))).code).toBe('not_found')
  })

  test('a volume the binding cannot name or check is refused', async () => {
    const { host } = make()
    const ws = Bun.randomUUIDv7()
    expect((await rejection(host.createVolume({ ...volume(ws), name: 'data' }, call()))).code).toBe('invalid')
    expect((await rejection(host.createVolume(volume(ws, { labels: { 'nexgile.managed': '1', 'nexgile.workspace': Bun.randomUUIDv7() } }), call()))).message).toContain('must be the id in its name')
    expect((await rejection(host.createVolume(volume(ws, { encryptionKeyId: 'a-key-of-ours' }), call()))).message).toContain("encrypted by Fly.io's own key")
    expect((await rejection(host.createVolume(volume(ws, { sizeGiB: 0 }), call()))).code).toBe('invalid')
    expect(await host.getVolume('pgdata', call())).toBeNull()
  })

  test('two creates of one name: Fly.io keeps both, the binding keeps the older and removes its own', async () => {
    const { fake, host } = make()
    const ws = Bun.randomUUIDv7()
    const flyName = flyVolumeName(volumeNameOf(ws)) as string
    // another platform-api instance creates the same volume between this one's check and its create
    const realFetch = fake.fetch
    let raced = false
    const racing = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (!raced && init?.method === 'POST' && String(input).endsWith('/volumes')) {
        raced = true
        await realFetch(input, { ...init, body: JSON.stringify({ name: flyName, region: 'iad', size_gb: 10, encrypted: true }) })
      }
      return realFetch(input, init)
    }) as typeof fetch
    const second = hostOn(fake, { fetch: racing })
    expect((await rejection(second.createVolume(volume(ws), call()))).code).toBe('conflict')
    const left = [...fake.volumes.values()].filter((v) => v.name === flyName)
    expect(left.length).toBe(1)
    expect(await host.getVolume(volumeNameOf(ws), call())).not.toBeNull()
  })

  test('a volume that a sandbox mounts is not deleted', async () => {
    const { host } = make()
    const req = await created(host)
    expect((await rejection(host.deleteVolume(req.volume.name, call()))).code).toBe('conflict')
    await host.deleteSandbox(req.name, call())
    await host.deleteVolume(req.volume.name, call())
  })
})

// ── A sandbox's two Machines ──────────────────────────────────────────────────────────────────────────────────────

describe('createSandbox', () => {
  test('the gateway first and not launched, then the runner with the gateway\'s address, then the gateway learns its runner', async () => {
    const { fake, host } = make()
    const req = sandboxRequest()
    await prepare(host, req)
    const from = fake.calls.length
    const made = await host.createSandbox(req, call())
    expect(made).toMatchObject({ name: req.name, phase: 'created', labels: req.labels })
    const writes = fake.calls.slice(from).filter((c) => c.method !== 'GET')
    const { runner, gateway } = pair(fake, req.name)
    expect(writes.map((c) => `${c.method} ${c.app} ${c.path}`)).toEqual([`POST ${EGRESS} /machines`, `POST ${RUNNERS} /machines`, `POST ${EGRESS} /machines/${gateway.id}`])
    for (const c of writes) expect(c.body.skip_launch).toBe(true)
    // the first gateway has no firewall yet: started like that, its init would run nothing
    expect(writes[0]?.body.config.files.map((f: { guest_path: string }) => f.guest_path)).toEqual([`${FLY_DIR}/init.sh`, `${FLY_DIR}/tmpfs`])
    expect(writes[0]?.body).toMatchObject({ name: gatewayNameOf(req.name), region: 'iad' })
    expect(writes[1]?.body).toMatchObject({ name: req.name, region: 'iad' })
    expect(fake.fileOf(gateway, FIREWALL_PATH)).toBe(gatewayFirewall({ runner: runner.private_ip, port: 3128 }))
    expect(gateway.config.metadata).toEqual({ nexgile_sandbox: req.name, nexgile_role: 'gateway', nexgile_runner_ip: runner.private_ip })
  })

  test("the runner's Machine, field by field", async () => {
    const { fake, host } = make()
    const req = await created(host)
    const { runner, gateway } = pair(fake, req.name)
    const c = runner.config
    expect(c.image).toBe(IMAGE)
    expect(c.guest).toEqual({ cpu_kind: 'shared', cpus: 1, memory_mb: 2048 })
    expect(c.restart).toEqual({ policy: 'no' })
    expect(c.auto_destroy).toBe(false)
    // root only for the init, which drops to the image's user before the runner's code
    expect(c.processes).toEqual([{ user: 'root', exec: ['/bin/sh', `${FLY_DIR}/init.sh`, 'runner', String(security.runAsUser), String(security.runAsGroup), RUNNER_WORKDIR, MOUNT, '--', ...RUNNER_COMMAND] }])
    const volumeId = [...fake.volumes.values()].find((v) => v.name === flyVolumeName(req.volume.name))?.id
    expect(c.mounts).toEqual([{ volume: volumeId as string, path: '/data' }])
    // the request's variables, the proxy on the gateway's name, the listeners on 6PN
    expect(c.env).toMatchObject({ ...req.env, NEXGILE_RPC_HOST: '::', NEXGILE_HEALTH_HOST: '::', TINI_SUBREAPER: '1', [PIDS_LIMIT_ENV]: '1024', NODE_EXTRA_CA_CERTS: `${MOUNT}/rpc-ca.crt` })
    expect(c.env).toMatchObject(Object.fromEntries(Object.entries(dockerEgress.runnerProxyEnv(gatewayHostName(req.name), [PLATFORM_HOST]))))
    expect(c.env?.HTTPS_PROXY).toBe(`http://${gatewayHostName(req.name)}:3128`)
    expect(c.env?.NO_PROXY).toContain(PLATFORM_HOST)
    expect(fake.fileOf(runner, `${FLY_DIR}/init.sh`)).toBe(INIT)
    expect(fake.fileOf(runner, `${FLY_DIR}/tmpfs`)).toBe(security.tmpfs.map((t) => `${t.path} ${t.sizeBytes}\n`).join(''))
    expect(fake.fileOf(runner, FIREWALL_PATH)).toBe(runnerFirewall({ gateway: { address: gateway.private_ip, port: 3128 }, direct: [{ address: PLATFORM_IP, port: 8081 }], callers: [PLATFORM_IP], ports: req.ports }))
    expect(fake.fileOf(runner, `${FLY_DIR}/hosts`)).toBe(`${gateway.private_ip} ${gatewayHostName(req.name)}\n${PLATFORM_IP} ${PLATFORM_HOST}\n`)
    expect(fake.fileOf(runner, `${MOUNT}/rpc-tls.key`)).toBe(SECRET_TEXTS.key)
    expect(fake.fileOf(runner, `${MOUNT}/runner-credential`)).toBe(SECRET_TEXTS.credential)
    expect(c.metadata).toEqual({
      nexgile_sandbox: req.name,
      nexgile_role: 'runner',
      nexgile_labels: JSON.stringify(req.labels),
      nexgile_secrets: JSON.stringify({ [req.secrets.names[0] as string]: ['rpc-tls.crt', 'rpc-tls.key', 'rpc-ca.crt'], [req.secrets.names[1] as string]: ['runner-credential'] }),
      nexgile_peers: JSON.stringify({ gateway: gateway.private_ip, direct: [{ host: PLATFORM_HOST, port: 8081, addresses: [PLATFORM_IP] }], ports: req.ports }),
    })
    // no secret text in the metadata, which Fly.io's DNS and dashboard show
    for (const text of Object.values(SECRET_TEXTS)) expect(JSON.stringify(c.metadata)).not.toContain(text)
  })

  test('SCN-2: the runner of a search, whose gateway knows only its own list, still reaches the platform; what is no runner does not', async () => {
    for (const [mode, direct] of [['platform', [{ address: PLATFORM_IP, port: 8081 }]], ['', []]] as const) {
      const { fake, host } = make()
      const req = await created(host, { env: { ...sandboxRequest().env, NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_RUNNER_MODE: mode } })
      const { runner, gateway } = pair(fake, req.name)
      expect([mode, fake.fileOf(runner, FIREWALL_PATH)]).toEqual([mode, runnerFirewall({ gateway: { address: gateway.private_ip, port: 3128 }, direct: [...direct], callers: [PLATFORM_IP], ports: req.ports })])
      expect(gateway.config.env).toMatchObject({ NEXGILE_EGRESS_ONLY_LISTED: '1' })
    }
  })

  test("the gateway's Machine: the runner's image in gateway mode, small, started again a few times only", async () => {
    const { fake, host } = make({ egressImageRepository: `registry.fly.io/${EGRESS}` })
    const req = await created(host)
    const { gateway } = pair(fake, req.name)
    const c = gateway.config
    expect(c.image).toBe(`registry.fly.io/${EGRESS}@${DIGEST}`)
    expect(c.guest).toEqual({ cpu_kind: 'shared', cpus: 1, memory_mb: 256 })
    expect(c.restart).toEqual({ policy: 'on-failure', max_retries: GATEWAY_RETRIES })
    expect(c.processes).toEqual([{ user: 'root', exec: ['/bin/sh', `${FLY_DIR}/init.sh`, 'gateway', String(security.runAsUser), String(security.runAsGroup), dockerEgress.GATEWAY_WORKDIR, '-', '--', 'bun', ...dockerEgress.GATEWAY_COMMAND] }])
    expect(c.mounts).toBeUndefined()
    expect(c.env).toMatchObject({ NEXGILE_EGRESS_HOST: '::', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com,registry.npmjs.org' })
    // no secret of the runner reaches the gateway
    expect(c.files?.map((f) => f.guest_path)).toEqual([`${FLY_DIR}/init.sh`, `${FLY_DIR}/tmpfs`, FIREWALL_PATH])
    for (const text of Object.values(SECRET_TEXTS)) expect(JSON.stringify(c)).not.toContain(Buffer.from(text).toString('base64'))
  })

  test('needs its volume and its secrets; the secret files leave this process once Fly.io has them', async () => {
    const { host } = make()
    const noVolume = sandboxRequest()
    expect((await rejection(host.createSandbox(noVolume, call()))).message).toContain('a secret does not exist')
    const req = sandboxRequest()
    await prepare(host, req)
    await host.deleteVolume(req.volume.name, call())
    expect((await rejection(host.createSandbox(req, call()))).message).toContain('the volume does not exist')
    const again = await created(host)
    // the same secret names are not there for a second sandbox
    expect((await rejection(host.createSandbox({ ...sandboxRequest(), secrets: again.secrets }, call()))).message).toContain('a secret does not exist')
  })

  test('a second create of the name is a conflict and makes nothing', async () => {
    const { fake, host } = make()
    const req = await created(host)
    await prepare(host, req)
    expect((await rejection(host.createSandbox(req, call()))).code).toBe('conflict')
    expect([...fake.machines.values()].map((m) => m.app).sort()).toEqual([EGRESS, RUNNERS].sort())
  })

  test('a refusal of the runner removes the gateway that was made for it; after an outage the gateway that is left is replaced by the next create', async () => {
    const { fake, host } = make()
    /** A binding whose first create of a runner's Machine is answered `status`. */
    const failingOnce = (status: number, error: string) => {
      let seen = 0
      return hostOn(fake, {
        fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (init?.method === 'POST' && String(input).endsWith(`/apps/${RUNNERS}/machines`) && seen++ === 0) return new Response(JSON.stringify({ error }), { status })
          return fake.fetch(input, init)
        }) as typeof fetch,
      })
    }
    const refused = sandboxRequest()
    const full = failingOnce(422, 'insufficient capacity in region')
    await prepare(full, refused)
    expect((await rejection(full.createSandbox(refused, call()))).code).toBe('quota')
    expect(fake.machineNamed(EGRESS, gatewayNameOf(refused.name))).toBeUndefined()
    expect(fake.machines.size).toBe(0)

    const outage = sandboxRequest()
    const down = failingOnce(500, 'upstream')
    await prepare(down, outage)
    expect((await rejection(down.createSandbox(outage, call()))).code).toBe('unavailable')
    const left = fake.machineNamed(EGRESS, gatewayNameOf(outage.name))
    expect(left).toBeDefined()
    expect(fake.machineNamed(RUNNERS, outage.name)).toBeUndefined()
    // no sandbox yet for the adapter, which tries again: the gateway without a runner goes, and a new pair is made
    expect(await host.getSandbox(outage.name, call())).toBeNull()
    await prepare(host, outage)
    await host.createSandbox(outage, call())
    const now = pair(fake, outage.name)
    expect(now.gateway.id).not.toBe(left?.id)
    expect(now.gateway.config.metadata?.nexgile_runner_ip).toBe(now.runner.private_ip)
    expect([...fake.machines.values()].filter((m) => m.app === EGRESS).length).toBe(1)
  })
})

// ── Start, phases, stop, delete ───────────────────────────────────────────────────────────────────────────────────

describe('a sandbox through its life', () => {
  test('start: the gateway, then the runner; running with the health address on 6PN', async () => {
    const { fake, host } = make()
    const req = await created(host)
    const from = fake.calls.length
    await host.startSandbox(req.name, call())
    const { runner, gateway } = pair(fake, req.name)
    // The runner was made without a launch and not changed since: Fly.io would refuse its start (412), so its
    // configuration goes once more, without a launch, before the start. The gateway was changed by the create.
    const posts = fake.calls.slice(from).filter((c) => c.method === 'POST')
    expect(posts.map((c) => `${c.app} ${c.path}`)).toEqual([`${EGRESS} /machines/${gateway.id}/start`, `${RUNNERS} /machines/${runner.id}`, `${RUNNERS} /machines/${runner.id}/start`])
    expect(posts[1]?.body).toMatchObject({ skip_launch: true, config: { image: IMAGE } })
    expect(fake.fileOf(runner, `${MOUNT}/runner-credential`)).toBe(SECRET_TEXTS.credential)
    const s = await host.getSandbox(req.name, call())
    expect(s).toMatchObject({ name: req.name, phase: 'running', labels: req.labels, healthAddress: `[${runner.private_ip}]:9101` })
    expect(s?.startedAt).toMatch(/^2026-/)
    // a second start changes nothing
    const again = fake.calls.length
    await host.startSandbox(req.name, call())
    expect(fake.calls.slice(again).filter((c) => c.method !== 'GET')).toEqual([])
    expect((await rejection(host.startSandbox(sandboxNameOf(Bun.randomUUIDv7()), call()))).code).toBe('not_found')
  })

  test('a Machine that was made and never changed is not asked to start as it is: Fly.io refuses that', async () => {
    const { fake, host } = make()
    const req = await created(host)
    const { runner, gateway } = pair(fake, req.name)
    expect([runner.state, gateway.state]).toEqual(['created', 'stopped'])
    // what Fly.io answered on staging on 17 December 2026, 30 times in 42 s, until the Machine was updated
    const refused = await fake.fetch(`${fake.url}/v1/apps/${RUNNERS}/machines/${runner.id}/start`, { method: 'POST', headers: { authorization: fake.tokenOf(RUNNERS) } })
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([412, "failed_precondition: unable to start machine from current state: 'created'"])
    await host.startSandbox(req.name, call())
    expect([runner.state, gateway.state]).toEqual(['started', 'started'])
    // a gateway that is made again by a start is new in the same way
    await host.stopSandbox(req.name, 5, call())
    fake.machines.delete(gateway.id)
    await host.startSandbox(req.name, call())
    const again = pair(fake, req.name)
    expect(again.gateway.id).not.toBe(gateway.id)
    expect([again.runner.state, again.gateway.state]).toEqual(['started', 'started'])
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
  })

  test("Fly.io's in-between state after an update is waited out, not taken for a start", async () => {
    const { fake, host } = make()
    fake.settleReads = 2
    const req = await created(host)
    // the gateway was just updated with its runner's address: it reads `replacing` twice
    await host.startSandbox(req.name, call())
    const { runner, gateway } = pair(fake, req.name)
    expect([runner.state, gateway.state]).toEqual(['started', 'started'])
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
  })

  test('a gateway that does not come up keeps the runner from starting', async () => {
    const { fake, host } = make({ gatewayWaitMs: 1_200 })
    const req = await created(host)
    const { runner, gateway } = pair(fake, req.name)
    // its firewall is gone: the init ends with 78, as on Fly.io
    gateway.config.files = gateway.config.files?.filter((f) => f.guest_path !== FIREWALL_PATH)
    const err = await rejection(host.startSandbox(req.name, call()))
    expect(err.code).toBe('unavailable')
    expect(err.message).toContain('its egress gateway did not start')
    expect(runner.state).toBe('created')
  })

  test('running only with its gateway, at the addresses its firewall names', async () => {
    const { fake, host } = make()
    const phaseOf = async (name: string) => {
      const s = await host.getSandbox(name, call())
      return [s?.phase, s?.reason]
    }
    const stopped = await running(host)
    await fake.fetch(`${fake.url}/v1/apps/${EGRESS}/machines/${pair(fake, stopped.name).gateway.id}/stop`, { method: 'POST', headers: { authorization: fake.tokenOf(EGRESS) } })
    expect(await phaseOf(stopped.name)).toEqual(['failed', 'egress-gateway.stopped'])

    const moved = await running(host)
    fake.move(pair(fake, moved.name).gateway.id)
    expect(await phaseOf(moved.name)).toEqual(['failed', 'egress-gateway.moved'])

    const runnerMoved = await running(host)
    fake.move(pair(fake, runnerMoved.name).runner.id)
    expect(await phaseOf(runnerMoved.name)).toEqual(['failed', 'egress-gateway.peer'])

    const gone = await running(host)
    fake.machines.delete(pair(fake, gone.name).gateway.id)
    expect(await phaseOf(gone.name)).toEqual(['failed', 'egress-gateway.missing'])
  })

  test('platform-api at another address than the firewall names: failed, not a runner that looks healthy and reaches nothing', async () => {
    let platform = PLATFORM_IP
    let now = 5_000_000
    const { host } = make({ resolve: async () => [platform], now: () => now })
    const req = await running(host)
    platform = 'fdaa:0:9:a7b:77:0:0:2'
    now += 31_000
    expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'failed', reason: 'network.platform-moved' })
  })

  test('how a runner ended: stopped on request, failed on its own exit, out of memory; kept after its secret files are removed', async () => {
    const { fake, host } = make()
    const asked = await running(host)
    await host.stopSandbox(asked.name, 5, call())
    expect(await host.getSandbox(asked.name, call())).toMatchObject({ phase: 'stopped', exitCode: 0 })

    const crashed = await running(host)
    fake.exit(pair(fake, crashed.name).runner.id, { code: 3 })
    expect(await host.getSandbox(crashed.name, call())).toMatchObject({ phase: 'failed', reason: 'exited', exitCode: 3 })
    // the adapter's stop then takes the secret files out of the configuration: an update, which starts the events anew
    await host.stopSandbox(crashed.name, 5, call())
    await host.deleteSecretFiles(crashed.secrets.names[1] as string, call())
    const runner = pair(fake, crashed.name).runner
    expect(runner.events.some((e) => e.type === 'exit')).toBe(false)
    expect(await host.getSandbox(crashed.name, call())).toMatchObject({ phase: 'failed', reason: 'exited', exitCode: 3 })

    const oom = await running(host)
    fake.exit(pair(fake, oom.name).runner.id, { code: 137, oom: true })
    expect(await host.getSandbox(oom.name, call())).toMatchObject({ phase: 'failed', reason: 'oom-killed', exitCode: 137 })
  })

  test('stop: the runner first, then its gateway; a stopped sandbox starts again', async () => {
    const { fake, host } = make()
    const req = await running(host)
    const { runner, gateway } = pair(fake, req.name)
    const from = fake.calls.length
    await host.stopSandbox(req.name, 20, call())
    const posts = fake.calls.slice(from).filter((c) => c.method === 'POST')
    expect(posts.slice(0, 2).map((c) => `${c.app} ${c.path}`)).toEqual([`${RUNNERS} /machines/${runner.id}/stop`, `${EGRESS} /machines/${gateway.id}/stop`])
    expect(posts[0]?.body).toEqual({ signal: 'SIGTERM', timeout: '20s' })
    expect([runner.state, gateway.state]).toEqual(['stopped', 'stopped'])
    await host.stopSandbox(req.name, 20, call())
    await host.startSandbox(req.name, call())
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
    expect((await rejection(host.stopSandbox(sandboxNameOf(Bun.randomUUIDv7()), 5, call()))).code).toBe('not_found')
  })

  test('delete: both Machines, running or not; then the sandbox is absent and its volume is free', async () => {
    const { fake, host } = make()
    const req = await running(host)
    await host.deleteSandbox(req.name, call())
    expect(await host.getSandbox(req.name, call())).toBeNull()
    expect([...fake.machines.values()].length).toBe(0)
    expect([...fake.volumes.values()][0]?.attached_machine_id).toBeNull()
    expect((await rejection(host.deleteSandbox(req.name, call()))).code).toBe('not_found')
  })

  test('list: every sandbox of the labels, with its phase', async () => {
    const { host } = make()
    const a = await running(host)
    const b = await created(host)
    const all = await host.listSandboxes({ 'nexgile.managed': '1' }, call())
    expect(all.map((s) => [s.name, s.phase]).sort()).toEqual([[a.name, 'running'], [b.name, 'created']].sort())
    expect((await host.listSandboxes({ 'nexgile.workspace': a.labels['nexgile.workspace'] as string }, call())).map((s) => s.name)).toEqual([a.name])
    expect(await host.listSandboxes({ 'nexgile.workspace': Bun.randomUUIDv7() }, call())).toEqual([])
  })

  test("a scope: several platform-api share the two apps, each sees its own runners and no other's; without one, the runners that carry none", async () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    policies(fake)
    const [ada, bob, staging] = [hostOn(fake, { scope: 'd-ada' }), hostOn(fake, { scope: 'd-bob' }), hostOn(fake)]
    const hers = await running(ada)
    const his = await created(bob)
    const plain = await created(staging)
    const names = async (host: FlyMachinesRunnerHost) => (await host.listSandboxes({ 'nexgile.managed': '1' }, call())).map((x) => x.name)
    expect(await names(ada)).toEqual([hers.name])
    expect(await names(bob)).toEqual([his.name])
    expect(await names(staging)).toEqual([plain.name])
    // both Machines of a sandbox carry the scope, and a Machine without one carries no such key
    const scopes = [...fake.machines.values()].map((m) => [m.config?.metadata?.nexgile_sandbox, m.config?.metadata?.nexgile_role, m.config?.metadata?.nexgile_scope ?? null])
    expect(scopes.filter(([name]) => name === hers.name).map(([, role, scope]) => [role, scope]).sort()).toEqual([['gateway', 'd-ada'], ['runner', 'd-ada']])
    expect(scopes.filter(([name]) => name === plain.name).map(([, , scope]) => scope)).toEqual([null, null])
    // a sandbox is still read and removed by its name, whoever asks: the names are of one runner instance each
    await ada.deleteSandbox(hers.name, call())
    expect(await names(ada)).toEqual([])
    expect(await names(bob)).toEqual([his.name])
    expect(() => hostOn(fake, { scope: 'Not A Scope' })).toThrow('the scope must be')
  })

  test("given addresses: a platform-api outside Fly.io's network names its host's addresses, and no lookup is made for it", async () => {
    const asked: string[] = []
    const { fake, host } = make({
      addresses: { [PLATFORM_HOST]: ['fdaa:0:9:a7b:77:0:0:2'] },
      resolve: async (name) => {
        asked.push(name)
        throw new Error('this machine cannot ask Fly.io')
      },
    })
    const req = await running(host)
    expect(asked).toEqual([])
    const runner = [...fake.machines.values()].find((m) => m.config?.metadata?.nexgile_role === 'runner')
    const firewall = Buffer.from(runner?.config?.files?.find((f) => f.guest_path.endsWith('/firewall.nft'))?.raw_value ?? '', 'base64').toString('utf8')
    expect(firewall).toContain('ip6 saddr fdaa:0:9:a7b:77:0:0:2 tcp dport')
    expect(firewall).not.toContain(PLATFORM_IP)
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
    expect(() => hostOn(fake, { addresses: { [PLATFORM_HOST]: ['relay.internal'] } })).toThrow('must be IP addresses')
  })
})

// ── A host that Fly.io cannot ask ─────────────────────────────────────────────────────────────────────────────────

/**
 * Staging, 17 December 2026: about one read in 200 came back as Fly.io's answer for a Machine whose host it could not
 * ask (200 after 5 s, `host_status: "unreachable"`, no `config`), for Machines that ran well. The binding took the
 * runner for gone or its gateway for missing, and platform-api replaced two healthy runners within six minutes.
 */
describe('a Machine whose host Fly.io could not ask is neither gone nor failed', () => {
  const quick = { unreadPauseMs: 5 }

  test('getSandbox reads again: one such answer, of the runner or of its gateway, changes nothing', async () => {
    const { fake, host } = make(quick)
    const req = await running(host)
    const { runner, gateway } = pair(fake, req.name)
    for (const machine of [gateway, runner]) {
      fake.unreachable(machine.id, 1)
      const from = fake.calls.length
      expect(await host.getSandbox(req.name, call())).toMatchObject({ phase: 'running', labels: req.labels, healthAddress: `[${runner.private_ip}]:9101` })
      // the Machine was listed twice, its pair once
      expect(fake.calls.slice(from).filter((c) => c.method === 'GET').length).toBe(3)
    }
    fake.unreachable(runner.id, 2)
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
    // an answer without the metadata Fly.io keeps: Fly.io's own filter chose the Machine by the sandbox's name
    fake.unreachable(gateway.id, 1, { bare: true })
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
    fake.unreachable(runner.id, 3, { bare: true })
    expect((await rejection(host.getSandbox(req.name, call()))).code).toBe('unavailable')
  })

  test('still not asked after three reads: the call fails as unavailable; never absent, never failed', async () => {
    const { fake, host } = make(quick)
    const req = await running(host)
    const { runner, gateway } = pair(fake, req.name)
    for (const machine of [gateway, runner]) {
      fake.unreachable(machine.id, 3)
      const err = await rejection(host.getSandbox(req.name, call()))
      expect(err.code).toBe('unavailable')
      expect(err.message).toContain(`Fly.io cannot reach the host of Machine ${machine.id}`)
      // and the next read, answered by the host, is the sandbox as it is
      expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
    }
  })

  test('through the adapter: status fails, so the reconciler keeps the workspace as it is (it restarts what is not running)', async () => {
    const { fake, host } = make(quick)
    const req = await running(host)
    const dir = mkdtempSync(join(tmpdir(), 'fly-runner-ca-'))
    dirs.push(dir)
    const ca = createRunnerCa({ commonName: 'test runner CA' })
    writeFileSync(join(dir, 'ca.crt'), ca.certPem)
    writeFileSync(join(dir, 'ca.key'), ca.keyPem)
    const provider = new HostedRunnerProvider({
      host,
      env: 'test',
      runnerPlatformUrl: `https://${PLATFORM_HOST}:8081`,
      imageRepository: REPO,
      encryptionKeyId: FLY_VOLUME_KEY_ID,
      runtimeClass: FLY_RUNTIME_CLASS,
      security,
      tls: new RunnerCaIssuer({ certFile: join(dir, 'ca.crt'), keyFile: join(dir, 'ca.key') }),
      runnerDomain: host.runnerDomain,
      callTimeoutMs: 3_000,
      pollMs: 20,
    })
    expect((await provider.status(req.name)).phase).toBe('running')
    fake.unreachable(pair(fake, req.name).gateway.id, 3)
    const err = await provider.status(req.name).then(
      (s) => s,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(HostedProviderError)
    expect((err as HostedProviderError).code).toBe('unavailable')
    expect((await provider.status(req.name)).phase).toBe('running')
  })

  test('nothing is started, stopped or deleted on such an answer', async () => {
    const { fake, host } = make(quick)
    const req = await running(host)
    const { runner, gateway } = pair(fake, req.name)
    for (const act of [() => host.stopSandbox(req.name, 5, call()), () => host.deleteSandbox(req.name, call()), () => host.startSandbox(req.name, call())]) {
      fake.unreachable(gateway.id, 3)
      const from = fake.calls.length
      expect((await rejection(act())).code).toBe('unavailable')
      expect(fake.calls.slice(from).filter((c) => c.method !== 'GET')).toEqual([])
      fake.unreachable(gateway.id, 0)
    }
    expect([runner.state, gateway.state]).toEqual(['started', 'started'])
    expect(fake.machines.size).toBe(2)
  })

  test('a second create is not made over a runner that was not asked', async () => {
    const { fake, host } = make(quick)
    const req = await created(host)
    await prepare(host, req)
    fake.unreachable(pair(fake, req.name).runner.id, 3)
    expect((await rejection(host.createSandbox(req, call()))).code).toBe('unavailable')
    expect((await rejection(host.createSandbox(req, call()))).code).toBe('conflict')
    expect(fake.machines.size).toBe(2)
  })

  test('the list keeps the sandbox, by what Fly.io holds of it, without a phase of now', async () => {
    const { fake, host } = make(quick)
    const a = await running(host)
    const b = await running(host)
    fake.unreachable(pair(fake, a.name).runner.id, 1)
    fake.unreachable(pair(fake, b.name).gateway.id, 1)
    const all = await host.listSandboxes({ 'nexgile.managed': '1' }, call())
    expect(all.map((s) => [s.name, s.phase, s.labels['nexgile.instance']]).sort()).toEqual([[a.name, 'starting', a.labels['nexgile.instance']], [b.name, 'starting', b.labels['nexgile.instance']]].sort())
    expect((await host.listSandboxes({ 'nexgile.managed': '1' }, call())).map((s) => s.phase)).toEqual(['running', 'running'])
  })

  test("sandboxOf: old news of either Machine is 'starting', whatever state Fly.io last knew", () => {
    const base = { id: 'r', name: 'nexgile-runner-x', private_ip: 'fdaa::2', events: [] }
    const metadata = { nexgile_sandbox: 'nexgile-runner-x', nexgile_role: 'runner', nexgile_labels: '{"nexgile.managed":"1"}' }
    for (const state of ['started', 'stopped', 'created', 'failed']) {
      expect(sandboxOf('nexgile-runner-x', { ...base, state, host_status: 'unreachable', config: null, incomplete_config: { metadata } }, null)).toEqual({ name: 'nexgile-runner-x', phase: 'starting', labels: { 'nexgile.managed': '1' } })
      expect(sandboxOf('nexgile-runner-x', { ...base, state, host_status: 'unknown', config: { metadata } }, null)?.phase).toBe('starting')
    }
    const gateway = { id: 'g', name: 'nexgile-runner-x-egress', state: 'started', private_ip: 'fdaa::3', host_status: 'unreachable', config: null }
    expect(sandboxOf('nexgile-runner-x', { ...base, state: 'started', host_status: 'ok', config: { metadata } }, gateway)?.phase).toBe('starting')
    // gone is still gone
    expect(sandboxOf('nexgile-runner-x', { ...base, state: 'destroyed', host_status: 'unreachable', config: null }, null)).toBeNull()
  })

  test('a start waits for the gateway through such an answer', async () => {
    const { fake, host } = make(quick)
    const req = await created(host)
    const { gateway } = pair(fake, req.name)
    // the first read of the gateway by its id (the wait after its start) is one Fly.io answers without asking the host
    let reads = 0
    const flaky = hostOn(fake, {
      ...quick,
      fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if ((init?.method ?? 'GET') === 'GET' && url.endsWith(`/machines/${gateway.id}`) && reads++ === 0) fake.unreachable(gateway.id, 1)
        return fake.fetch(input, init)
      }) as typeof fetch,
    })
    await flaky.startSandbox(req.name, call())
    expect(reads).toBeGreaterThan(1)
    expect((await host.getSandbox(req.name, call()))?.phase).toBe('running')
  })

  test("a secret's files: not called deleted while a runner that may hold them was not asked", async () => {
    const { fake, host } = make(quick)
    const req = await running(host)
    const other = await running(host)
    const boot = req.secrets.names[1] as string
    const { runner } = pair(fake, req.name)
    // the Machine that lists the secret was not asked: nothing is removed, and the call fails
    fake.unreachable(runner.id, 1)
    expect((await rejection(host.deleteSecretFiles(boot, call()))).code).toBe('unavailable')
    expect(fake.execs).toEqual([])
    // an unknown secret while another runner was not asked: Fly.io keeps the list of what that one holds, so it is
    // known not to be there; only an answer without the metadata leaves it open
    fake.unreachable(pair(fake, other.name).runner.id, 1)
    expect((await rejection(host.deleteSecretFiles('nexgile-boot-unknown', call()))).code).toBe('not_found')
    fake.unreachable(pair(fake, other.name).runner.id, 1, { bare: true })
    expect((await rejection(host.deleteSecretFiles('nexgile-boot-unknown', call()))).code).toBe('unavailable')
    expect((await rejection(host.deleteSecretFiles('nexgile-boot-unknown', call()))).code).toBe('not_found')
    await host.deleteSecretFiles(boot, call())
    expect(fake.execs).toEqual([{ machine: runner.id, command: ['rm', '-f', '--', `${MOUNT}/runner-credential`] }])
  })

  test("a volume whose host was not asked is not deleted: whether it is attached is the host's to say", async () => {
    const { fake, host } = make(quick)
    const workspace = Bun.randomUUIDv7()
    const name = volumeNameOf(workspace)
    await host.createVolume({ name, sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: { 'nexgile.managed': '1', 'nexgile.workspace': workspace } }, call())
    const volume = [...fake.volumes.values()][0] as FakeVolume
    volume.host_status = 'unreachable'
    expect((await rejection(host.deleteVolume(name, call()))).code).toBe('unavailable')
    expect(await host.getVolume(name, call())).toMatchObject({ name, sizeGiB: 10 })
    // listed without its name: it may be any volume, so none is called absent and none is made
    const kept = volume.name
    volume.name = ''
    expect((await rejection(host.getVolume(name, call()))).code).toBe('unavailable')
    expect((await rejection(host.createVolume({ name, sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: { 'nexgile.managed': '1', 'nexgile.workspace': workspace } }, call()))).code).toBe('unavailable')
    expect(fake.volumes.size).toBe(1)
    volume.name = kept
    volume.host_status = 'ok'
    await host.deleteVolume(name, call())
    expect(await host.getVolume(name, call())).toBeNull()
  })
})

// ── Secret files ──────────────────────────────────────────────────────────────────────────────────────────────────

describe('secret files', () => {
  test('deleted before a sandbox has them: gone from this process; unknown: not_found', async () => {
    const { fake, host } = make()
    const req = sandboxRequest()
    await prepare(host, req)
    await host.deleteSecretFiles(req.secrets.names[1] as string, call())
    expect((await rejection(host.createSandbox(req, call()))).message).toContain('a secret does not exist')
    expect((await rejection(host.deleteSecretFiles('nexgile-boot-unknown', call()))).code).toBe('not_found')
    expect(fake.machines.size).toBe(0)
  })

  test('deleted while the Machine runs: removed inside it at once, and from the stored configuration when it stops', async () => {
    const { fake, host } = make()
    const req = await running(host)
    const boot = req.secrets.names[1] as string
    const { runner } = pair(fake, req.name)
    await host.deleteSecretFiles(boot, call())
    expect(fake.execs).toEqual([{ machine: runner.id, command: ['rm', '-f', '--', `${MOUNT}/runner-credential`] }])
    expect(JSON.parse(runner.config.metadata?.nexgile_secrets ?? '{}')).toEqual({ [req.secrets.names[0] as string]: ['rpc-tls.crt', 'rpc-tls.key', 'rpc-ca.crt'] })
    // a running Machine's configuration is not rewritten (Fly.io would restart it)
    expect(runner.state).toBe('started')
    expect(fake.fileOf(runner, `${MOUNT}/runner-credential`)).toBe(SECRET_TEXTS.credential)
    await host.stopSandbox(req.name, 5, call())
    expect(fake.fileOf(runner, `${MOUNT}/runner-credential`)).toBeNull()
    expect(fake.fileOf(runner, `${MOUNT}/rpc-tls.key`)).toBe(SECRET_TEXTS.key)
    expect((await rejection(host.deleteSecretFiles(boot, call()))).code).toBe('not_found')
  })

  test('deleted from a Machine that does not run: out of the stored configuration, without a launch', async () => {
    const { fake, host } = make()
    const req = await created(host)
    const { runner } = pair(fake, req.name)
    for (const name of req.secrets.names) await host.deleteSecretFiles(name, call())
    expect(runner.config.files?.map((f) => f.guest_path)).toEqual([`${FLY_DIR}/init.sh`, `${FLY_DIR}/tmpfs`, FIREWALL_PATH, `${FLY_DIR}/hosts`])
    expect(runner.state).not.toBe('started')
    expect(fake.execs).toEqual([])
  })

  test('what a secret may be', async () => {
    const { host } = make()
    const put = (over: Record<string, unknown>) => rejection(host.putSecretFiles({ name: 'nexgile-boot-x', labels: {}, files: { a: 'x' }, ...over } as never, call()))
    expect((await put({ name: 'Not A Name' })).code).toBe('invalid')
    expect((await put({ files: {} })).code).toBe('invalid')
    expect((await put({ files: { '../etc/passwd': 'x' } })).code).toBe('invalid')
    expect((await put({ files: { a: 'x'.repeat(256 * 1024 + 1) } })).message).toContain('larger than 256 KiB')
  })
})

// ── The API client ────────────────────────────────────────────────────────────────────────────────────────────────

describe('the Machines API', () => {
  test("each app is called with its own token, read again when its file changes; a token never reaches an error", async () => {
    const { fake, host } = make()
    await created(host)
    expect([...(fake.authorizations.get(RUNNERS) ?? [])]).toEqual([fake.tokenOf(RUNNERS)])
    expect([...(fake.authorizations.get(EGRESS) ?? [])]).toEqual([fake.tokenOf(EGRESS)])
    const unknown = `FlyV1 fm2_unknown_${'u'.repeat(48)}`
    await Bun.sleep(20)
    fake.setToken(RUNNERS, `FlyV1 fm2_rotated_${'r'.repeat(48)}`)
    expect(await host.getVolume(volumeNameOf(Bun.randomUUIDv7()), call())).toBeNull()

    const other = make()
    const file = other.fake.tokenFile(RUNNERS)
    writeFileSync(file, `${unknown}\n`)
    // The file keeps one modification time through both writes, as a file system with coarse times (Windows) can
    // show it (#837): after a 401 the file is read again whatever its time says.
    const at = new Date(Date.now() - 60_000)
    utimesSync(file, at, at)
    const err = await rejection(other.host.getVolume(volumeNameOf(Bun.randomUUIDv7()), call()))
    expect(err.code).toBe('unauthorized')
    expect(err.message).not.toContain(unknown.slice(6))
    writeFileSync(file, '\n')
    utimesSync(file, at, at)
    expect((await rejection(other.host.getVolume(volumeNameOf(Bun.randomUUIDv7()), call()))).message).toContain("the API token's file holds no token")
  })

  test("Fly.io's answers become the host's error codes, and its texts are cut short with long tokens removed", async () => {
    const { fake, host } = make()
    const ws = () => volumeNameOf(Bun.randomUUIDv7())
    const cases: Array<[number, unknown, string]> = [
      [401, { error: 'unauthorized' }, 'unauthorized'],
      [403, { error: 'forbidden' }, 'unauthorized'],
      [408, { error: 'deadline exceeded' }, 'timeout'],
      [409, { error: 'already_exists' }, 'conflict'],
      [412, { error: 'failed_precondition' }, 'conflict'],
      [422, { error: 'organization machine limit reached' }, 'quota'],
      [422, { error: 'invalid config' }, 'invalid'],
      [500, { error: 'internal' }, 'unavailable'],
      [503, 'not json at all', 'unavailable'],
    ]
    for (const [status, body, code] of cases) {
      fake.fail('GET', /^\/volumes$/, status, body)
      expect((await rejection(host.getVolume(ws(), call()))).code).toBe(code as RunnerHostError['code'])
    }
    const secret = `fm2_${'Z'.repeat(60)}`
    fake.fail('GET', /^\/volumes$/, 500, { error: `token ${secret} was refused ${'x'.repeat(400)}` })
    const err = await rejection(host.getVolume(ws(), call()))
    expect(err.message).not.toContain(secret)
    expect(err.message.length).toBeLessThan(300)
    // a busy API is asked again while the caller waits
    fake.fail('GET', /^\/volumes$/, 429, { error: 'rate limited' }, 2)
    expect(await host.getVolume(ws(), call())).toBeNull()
  })

  test('a caller that gives up gets a timeout, and no answer is an outage', async () => {
    const { fake, host } = make()
    const gone = AbortSignal.abort()
    expect((await rejection(host.getVolume(volumeNameOf(Bun.randomUUIDv7()), { signal: gone }))).code).toBe('timeout')
    const down = hostOn(fake, { fetch: (async () => Promise.reject(new TypeError('connection refused'))) as unknown as typeof fetch })
    const err = await rejection(down.getVolume(volumeNameOf(Bun.randomUUIDv7()), call()))
    expect([err.code, err.message]).toEqual(['unavailable', expect.stringContaining('no answer from the Machines API')])
  })

  test('the binding refuses settings that cannot isolate', () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    expect(() => hostOn(fake, { egressApp: RUNNERS })).toThrow('the gateways need an app of their own')
    expect(() => hostOn(fake, { region: 'us-east-1' })).toThrow('the region must be a Fly.io region code')
    expect(() => hostOn(fake, { runnersApp: 'Not_An_App' })).toThrow('must be Fly.io app names')
    expect(() => hostOn(fake, { encryptionKeyId: '' })).toThrow('encryptionKeyId is required')
  })
})

// ── Snapshots ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('named snapshots are not built on Fly.io', () => {
  test('a create is refused; there is none to get, list, delete, restore or copy', async () => {
    const { host } = make()
    const req = await created(host)
    const tags = { 'nexgile.managed': '1' }
    expect((await rejection(host.createSnapshot({ name: 'nexgile-snap-x', volumeName: req.volume.name, tags }, call()))).code).toBe('invalid')
    expect((await rejection(host.createSnapshot({ name: 'nexgile-snap-x', volumeName: volumeNameOf(Bun.randomUUIDv7()), tags }, call()))).code).toBe('not_found')
    expect(await host.listSnapshots(req.volume.name, call())).toEqual([])
    expect(await host.getSnapshot('nexgile-snap-x', call())).toBeNull()
    expect((await rejection(host.deleteSnapshot('nexgile-snap-x', call()))).code).toBe('not_found')
    expect((await rejection(host.restoreSnapshot({ snapshotName: 'nexgile-snap-x', volume: { name: req.volume.name, sizeGiB: 10, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: {} } }, call()))).code).toBe('not_found')
    expect((await rejection(host.copySnapshot({ snapshotName: 'nexgile-snap-x', region: 'ord', name: 'nexgile-snap-y' }, call()))).code).toBe('not_found')
  })
})

describe('index.ts builds the provider from the settings', () => {
  test("providerFor: the adapter on this binding, with the settings' platform URL, from the folder platform-api's image carries", () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    const dir = mkdtempSync(join(tmpdir(), 'fly-wiring-'))
    dirs.push(dir)
    const ca = createRunnerCa({ commonName: 'Nexgile runner CA (fly wiring test)' })
    writeFileSync(join(dir, 'ca.pem'), ca.certPem)
    writeFileSync(join(dir, 'ca-key.pem'), ca.keyPem)
    // The security folder as infra/Dockerfile.api copies it: these files and no other.
    const dockerfile = readFileSync(join(REPO_ROOT, 'infra/Dockerfile.api'), 'utf-8')
    const copied = [...dockerfile.matchAll(/infra\/runner\/security\/([A-Za-z0-9._-]+)(?=\s)/g)].map((m) => m[1]!)
    expect(copied.sort()).toEqual(['docker-egress.ts', INIT_FILE, 'profile.json', 'provider-hosts.json', 'seccomp-runner.json'])
    // .dockerignore shuts infra/ out of the build context: each file the image copies is let in by name
    const ignore = readFileSync(join(REPO_ROOT, '.dockerignore'), 'utf-8').split('\n').map((line) => line.trim())
    for (const file of copied) expect(ignore).toContain(`!infra/runner/security/${file}`)
    const securityDir = join(dir, 'security')
    mkdirSync(securityDir)
    for (const file of copied) copyFileSync(join(SECURITY_DIR, file), join(securityDir, file))
    const config = loadConfig({
      NEXGILE_ENV: 'staging',
      NEXGILE_CLOUD: 'fly',
      DATABASE_URL: 'postgres://nexgile_app:app-secret-pw@db.internal:5432/nexgile?sslmode=require',
      DATABASE_SYSTEM_URL: 'postgres://nexgile_system:system-secret-pw@db.internal:5432/nexgile?sslmode=require',
      PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
      PLATFORM_UNSUBSCRIBE_KEY: 'dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXU=',
      PLATFORM_SMTP_URL: 'smtps://smtp.example.com:465',
      PLATFORM_EMAIL_FROM: 'Nexgile <no-reply@example.com>',
      PLATFORM_MAX_RUNNING_RUNNERS: '4',
      PLATFORM_PUBLIC_URL: 'https://app.staging.example.com',
      PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
      PLATFORM_EDGE_SECRET: 'e'.repeat(32),
      PLATFORM_INTERNAL_PLAINTEXT_OK: '1',
      RUNNER_DOCKER_SECURITY_DIR: securityDir,
      RUNNER_IMAGE: IMAGE,
      RUNNER_FLY_API_TOKEN_FILE: fake.tokenFile(RUNNERS),
      RUNNER_FLY_EGRESS_API_TOKEN_FILE: fake.tokenFile(EGRESS),
      RUNNER_FLY_APP: RUNNERS,
      RUNNER_FLY_EGRESS_APP: EGRESS,
      RUNNER_FLY_REGION: 'iad',
      RUNNER_FLY_PLATFORM_URL: `https://${PLATFORM_HOST}:8081`,
      RUNNER_TLS_CA_FILE: join(dir, 'ca.pem'),
      RUNNER_TLS_CA_KEY_FILE: join(dir, 'ca-key.pem'),
    })
    const provider = providerFor(config)
    expect(provider).toBeInstanceOf(HostedRunnerProvider)
    expect([provider!.name, provider!.runnerPlatformUrl]).toEqual(['hosted:fly-machines', `https://${PLATFORM_HOST}:8081`])
  })
})

// ── Copies for threads (MCH-1) ────────────────────────────────────────────────────────────────────────────────────

describe('copies for threads', () => {
  const call = { signal: new AbortController().signal }
  const copyName = 'nexgile-copy-00112233445566778899'
  const labels = (id: string) => ({ 'nexgile.managed': '1', 'nexgile.workspace': id })
  const volume = (id: string, sizeGiB = 10) => ({ name: volumeNameOf(id), sizeGiB, encryptionKeyId: FLY_VOLUME_KEY_ID, labels: labels(id) })

  test('a copy keeps its scope in its name: another platform on the same app neither lists nor deletes it', async () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    const [ours, theirs, staging] = [hostOn(fake, { scope: 'dev-one' }), hostOn(fake, { scope: 'dev-two' }), hostOn(fake)]
    const id = crypto.randomUUID()
    await ours.createVolume(volume(id), call)
    await ours.createCopy({ name: copyName, volumeName: volumeNameOf(id) }, call)
    const flyName = [...fake.volumes.values()].find((v) => v.name.startsWith('cp_'))!.name
    expect(flyName).toMatch(/^cp_[a-z2-7]{9}_[a-z2-7]{16}$/)
    expect((await ours.listCopies(call)).map((copy) => copy.name)).toEqual([copyName])
    for (const other of [theirs, staging]) {
      expect(await other.listCopies(call)).toEqual([])
      expect(await other.getCopy(copyName, call)).toBeNull()
      await expect(other.deleteCopy(copyName, call)).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(fake.volumes.size).toBe(2)
    // A copy is no workspace's volume, so nothing that looks for those finds it
    expect(workspaceOfFlyVolume(flyName)).toBeNull()
  })

  test('a fork names no size, no snapshots stay behind, and the volume of a larger thread is extended, after a crash too', async () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    const host = hostOn(fake)
    const [workspace, thread] = [crypto.randomUUID(), crypto.randomUUID()]
    await host.createVolume(volume(workspace), call)
    await host.createCopy({ name: copyName, volumeName: volumeNameOf(workspace) }, call)
    fake.fail('PUT', /\/extend$/, 503, { error: 'unavailable' })
    await expect(host.createVolumeFromCopy({ copyName, volume: volume(thread, 40) }, call)).rejects.toMatchObject({ code: 'unavailable' })
    expect((await host.getVolume(volumeNameOf(thread), call))?.sizeGiB).toBe(10)
    await host.growVolume(volumeNameOf(thread), 40, call)
    await host.growVolume(volumeNameOf(thread), 20, call)
    expect((await host.getVolume(volumeNameOf(thread), call))?.sizeGiB).toBe(40)
    const posts = fake.calls.filter((c) => c.method === 'POST' && c.path === '/volumes').map((c) => c.body)
    expect(posts.slice(1).every((body) => body.size_gb === undefined && body.auto_backup_enabled === false && typeof body.source_volume_id === 'string')).toBe(true)
  })

  test('two calls for one copy at the same moment leave one', async () => {
    const fake = new FakeFlyApi([RUNNERS, EGRESS])
    fakes.push(fake)
    const host = hostOn(fake)
    const id = crypto.randomUUID()
    await host.createVolume(volume(id), call)
    const results = await Promise.allSettled([1, 2].map(() => host.createCopy({ name: copyName, volumeName: volumeNameOf(id) }, call)))
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
    expect([...fake.volumes.values()].filter((v) => v.name.startsWith('cp_'))).toHaveLength(1)
  })
})
