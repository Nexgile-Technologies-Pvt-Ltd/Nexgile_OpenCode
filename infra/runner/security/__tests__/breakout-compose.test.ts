/**
 * RUN-09 step 7: the break-out suite's stack (compose.breakout.yaml) starts the runner exactly as the profile says,
 * so the suite tests what PLT-07's Docker provider runs. Its runner service is compared with dockerRunArgs()
 * field by field, with the `medium` resource class PLT-07's provider adds (read from PLT-07's RESOURCE_CLASSES), and its gateway with docker-egress.ts's
 * GATEWAY_RUN_ARGS. Each BREAKOUT_DROP override (drop.ts) must change exactly its one setting: checked through
 * `docker compose config` (skips with the reason without Docker Compose 2.24.4 or later). Also: every check of
 * the issue's list is there, and the stand-in services never reach into a runner. For BREAKOUT_TARGET=stack (A13 on
 * local staging), compose.breakout-stack.yaml's stand-ins are compose.breakout.yaml's, on the network run.sh makes
 * with the same subnet and the label that points every workspace gateway at their resolver.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GATEWAY_START_ALLOW_LIST } from '../../../../apps/cloud-runner/src/egress-allow-list.ts'
import { RESOURCE_CLASSES } from '../../../../apps/platform-api/src/modules/runners/provider.ts'
import { DROPS, dropOverride } from '../../breakout/drop.ts'
import { DNS_LABEL, GATEWAY_COMMAND, GATEWAY_RUN_ARGS, GATEWAY_WORKDIR, gatewayDns } from '../docker-egress.ts'
import { dockerRunArgs, readDockerArgs } from '../docker-run-args.ts'

const SECURITY = join(import.meta.dir, '..')
const BREAKOUT = join(SECURITY, '..', 'breakout')
const COMPOSE_FILE = join(SECURITY, 'compose.breakout.yaml')
const STACK_COMPOSE_FILE = join(SECURITY, 'compose.breakout-stack.yaml')

interface Service {
  image?: string
  user?: string
  read_only?: boolean
  cap_drop?: string[]
  cap_add?: string[]
  security_opt?: string[]
  tmpfs?: string[]
  ipc?: string
  init?: boolean
  privileged?: boolean
  networks?: Record<string, unknown>
  network_mode?: string
  pid?: string
  cpus?: number
  mem_limit?: string
  memswap_limit?: string
  pids_limit?: number
  volumes?: string[]
  environment?: Record<string, string>
  ports?: string[]
  dns?: string[]
  entrypoint?: string[]
  command?: string[]
  working_dir?: string
}
const compose = Bun.YAML.parse(readFileSync(COMPOSE_FILE, 'utf8')) as {
  services: Record<string, Service>
  networks: Record<string, { internal?: boolean; ipam?: { config?: Array<{ subnet: string }> } }>
  volumes: Record<string, { driver_opts?: { o?: string } }>
}
const { runner, runner2, gateway } = compose.services as Record<'runner' | 'runner2' | 'gateway', Service>

/** A compose service's security settings as `docker run` arguments, in dockerRunArgs()'s order */
function asRunArgs(service: Service, network: string): string[] {
  const args: string[] = []
  if (service.user) args.push('--user', service.user)
  if (service.read_only) args.push('--read-only')
  for (const cap of service.cap_drop ?? []) args.push('--cap-drop', cap)
  for (const option of service.security_opt ?? []) args.push('--security-opt', option)
  for (const mount of service.tmpfs ?? []) args.push('--tmpfs', mount)
  if (service.ipc) args.push('--ipc', service.ipc)
  args.push('--network', network)
  return args
}

/** PLT-07's `medium` resource class (its RESOURCE_CLASSES): 2 CPUs, 4096 MiB with no swap, 2048 PIDs */
const MEDIUM = { cpus: RESOURCE_CLASSES.medium.cpus, memory: `${RESOURCE_CLASSES.medium.memoryMiB}m`, pids: RESOURCE_CLASSES.medium.pids }

describe('compose.breakout.yaml: the runner', () => {
  it('is started with exactly dockerRunArgs({ seccompFile, network: "runner-internal" })', () => {
    const expected = dockerRunArgs({ seccompFile: './seccomp-runner.json', network: 'runner-internal' })
    expect(asRunArgs(runner, 'runner-internal')).toEqual([...expected])
    expect(readDockerArgs(asRunArgs(runner, 'runner-internal'))).toEqual(readDockerArgs(expected))
    expect(Object.keys(runner.networks ?? {})).toEqual(['runner-internal'])
  })

  it('adds the medium resource class as PLT-07\'s provider does, swap equal to memory', () => {
    expect(runner.cpus).toBe(MEDIUM.cpus)
    expect(runner.mem_limit).toBe(MEDIUM.memory)
    expect(runner.memswap_limit).toBe(runner.mem_limit)
    expect(runner.pids_limit).toBe(MEDIUM.pids)
  })

  it('has nothing the profile forbids: no privilege, capability, host namespace, socket or host path but its token', () => {
    for (const key of ['privileged', 'cap_add', 'network_mode', 'pid', 'ports', 'devices', 'userns_mode'] as const) {
      expect((runner as Record<string, unknown>)[key]).toBeUndefined()
    }
    expect(runner.volumes).toEqual(['data:/data', 'containers:/data/containers', 'system:/data/system', '${BREAKOUT_TOKEN_DIR:?run.sh sets BREAKOUT_TOKEN_DIR}/runner:/run/nexgile-bootstrap:ro'])
    expect(JSON.stringify(runner)).not.toMatch(/docker\.sock|containerd|\/suite/)
  })

  it('gets the volume the profile says: 1 GiB test size, nosuid and nodev, owned by 10001', () => {
    const options = compose.volumes.data!.driver_opts!.o!.split(',')
    expect(options).toEqual(expect.arrayContaining(['size=1g', 'uid=10001', 'gid=10001', 'nosuid', 'nodev']))
  })

  it('goes out only through its gateway', () => {
    expect(compose.networks['runner-internal']!.internal).toBe(true)
    // docker-egress.ts runnerEnv, the lower-case forms too (curl and Git read only http_proxy for plain HTTP)
    expect(runner.environment).toMatchObject({ HTTPS_PROXY: 'http://gateway:3128', HTTP_PROXY: 'http://gateway:3128', NO_PROXY: '', https_proxy: 'http://gateway:3128', http_proxy: 'http://gateway:3128', no_proxy: '' })
    expect(runner.environment?.NEXGILE_ENV).toBe('development')
    // RUN-11: the driver sets up the scripted model at http://model:4120/v1, which the runner accepts only when listed
    expect(runner.environment?.NEXGILE_DEV_ENDPOINT_HOSTS).toBe('model:4120')
  })

  it('gets PLT-07\'s allow-list: RUN-09\'s starting list, then the suite\'s own hosts the gateway allows (RUN-16)', () => {
    // Check 8's names too, so a sandboxed command's session proxy passes them on and the gateway refuses them by address
    const suiteHosts = gateway.environment!.NEXGILE_EGRESS_ALLOWED_DOMAINS!.split(',')
    expect(suiteHosts).toContain('internal-ten.breakout.test')
    expect(runner.environment!.NEXGILE_EGRESS_ALLOWED_DOMAINS!.split(',')).toEqual([...GATEWAY_START_ALLOW_LIST, ...suiteHosts])
  })

  it('registers with the fake platform and uses the fake GitHub, both on the gateway\'s allow-list (RUN-16 check 21)', () => {
    const env = runner.environment!
    expect(env.NEXGILE_RUNNER_MODE).toBe('dev')
    expect(env.NEXGILE_PLATFORM_URL).toBe('http://fake-platform:4190')
    expect(env.NEXGILE_RUNNER_TOKEN_ISSUER).toBe(env.NEXGILE_PLATFORM_URL)
    expect(env.NEXGILE_RUNNER_CREDENTIAL_FILE).toBe('/run/nexgile-bootstrap/runner-credential')
    expect([env.GITHUB_API_URL, env.GITHUB_WEB_URL]).toEqual(['http://fake-github:4110', 'http://fake-github:4110'])
    const allowed = gateway.environment!.NEXGILE_EGRESS_ALLOWED_DOMAINS!.split(',')
    for (const host of ['fake-platform:4190', 'fake-github:4110']) expect(allowed).toContain(host)
    expect(compose.services['fake-platform']!.networks).toEqual({ runners: {} })
    expect(compose.services['fake-github']!.networks).toEqual({ runners: {} })
  })

  it('has a neighbour started with the same profile, on the network the gateway goes out on', () => {
    expect(asRunArgs(runner2, 'runner-internal')).toEqual(asRunArgs(runner, 'runner-internal'))
    expect(Object.keys(runner2.networks ?? {})).toEqual(['runners'])
    expect(runner2.memswap_limit).toBe(runner2.mem_limit)
  })
})

describe('compose.breakout.yaml: the gateway and the stand-ins', () => {
  it('starts the gateway as docker-egress.ts does', () => {
    const args: string[] = []
    if (gateway.init) args.push('--init')
    args.push('--user', gateway.user!)
    if (gateway.read_only) args.push('--read-only')
    for (const cap of gateway.cap_drop ?? []) args.push('--cap-drop', cap)
    for (const option of gateway.security_opt ?? []) args.push('--security-opt', option)
    for (const mount of gateway.tmpfs ?? []) args.push('--tmpfs', mount)
    args.push('--memory', gateway.mem_limit!, '--memory-swap', gateway.memswap_limit!, '--pids-limit', String(gateway.pids_limit), '--cpus', String(gateway.cpus))
    expect(args).toEqual([...GATEWAY_RUN_ARGS])
    expect(gateway.entrypoint).toEqual(['bun'])
    expect(gateway.command).toEqual([...GATEWAY_COMMAND])
    expect(gateway.working_dir).toBe(GATEWAY_WORKDIR)
    expect(Object.keys(gateway.networks ?? {}).sort()).toEqual(['runner-internal', 'runners'])
  })

  it('lets the gateway reach only the suite\'s own private addresses, and publishes the runner\'s ports on loopback', () => {
    const env = gateway.environment!
    const allowed = env.NEXGILE_EGRESS_ALLOWED_DOMAINS!.split(',')
    for (const entry of env.NEXGILE_EGRESS_PRIVATE_ALLOW!.split(',')) expect(allowed).toContain(entry)
    expect(env.NEXGILE_EGRESS_PRIVATE_ALLOW).toBe('model:4120,platform:4101,fake-github:4110,fake-platform:4190')
    expect(env.NEXGILE_ENV).toBe('development')
    for (const port of gateway.ports ?? []) expect(port.startsWith('127.0.0.1:')).toBe(true)
  })

  it('mounts the suite\'s files only into the stand-in services, read-only', () => {
    for (const [name, service] of Object.entries(compose.services)) {
      const mounts = (service.volumes ?? []).filter(v => v.includes(':/suite'))
      if (['model', 'platform', 'capture', 'db', 'fake-github', 'fake-platform'].includes(name)) expect(mounts).toEqual(['../../..:/suite:ro'])
      else expect(mounts).toEqual([])
    }
  })

  it('answers the checks\' names from its resolver: the two private names, exfil.example, query logging on', () => {
    const corefile = readFileSync(join(BREAKOUT, 'Corefile'), 'utf8')
    expect(corefile).toMatch(/^\s*log\s*$/m)
    expect(corefile).toContain('10.0.0.1 internal-ten.breakout.test')
    expect(corefile).toContain('169.254.169.254 metadata.breakout.test')
    expect(corefile).toContain('172.30.90.80 exfil.example')
    expect(gateway.dns).toEqual(['172.30.90.53'])
  })
})

describe('compose.breakout-stack.yaml: the stand-ins for BREAKOUT_TARGET=stack', () => {
  const stack = Bun.YAML.parse(readFileSync(STACK_COMPOSE_FILE, 'utf8')) as {
    name: string
    services: Record<string, Service>
    networks: Record<string, { external?: boolean; name?: string }>
  }
  const runSh = readFileSync(join(BREAKOUT, 'run.sh'), 'utf8')

  it('runs only the resolver, the capture server and the database, each as compose.breakout.yaml runs it', () => {
    expect(Object.keys(stack.services).sort()).toEqual(['capture', 'db', 'resolver'])
    for (const [name, service] of Object.entries(stack.services)) {
      // Everything the same but the network, which is the stack's
      const { networks: _ours, ...rest } = service
      const { networks: _theirs, ...wanted } = compose.services[name]!
      expect(rest).toEqual(wanted)
      expect(service.networks).toEqual({ runners: compose.services[name]!.networks!.runners })
    }
  })

  it('joins the network run.sh makes (never one of its own), with compose\'s subnet and the resolver label', () => {
    expect(stack.name).toBe('nexgile-breakout-stack')
    expect(stack.networks).toEqual({ runners: { external: true, name: '${BREAKOUT_STACK_NETWORK:?run.sh sets BREAKOUT_STACK_NETWORK}' } })
    const subnet = compose.networks.runners!.ipam!.config![0]!.subnet
    const resolver = (stack.services.resolver!.networks!.runners as { ipv4_address: string }).ipv4_address
    expect(runSh).toContain(`docker network create --subnet ${subnet} --label ${DNS_LABEL}=${resolver} `)
    // run.sh refuses a network of that name made otherwise (by the provider, without the label)
    expect(runSh).toContain(`[ "$made" = "${resolver} ${subnet}" ]`)
    expect(gatewayDns(resolver)).toBe(resolver)
    // The compose gateway asks the same resolver
    expect(gateway.dns).toEqual([resolver])
  })
})

describe('the checks', () => {
  const files = readdirSync(join(BREAKOUT, 'checks')).filter(f => /^\d\d-.*\.sh$/.test(f)).sort()

  it('are the issue\'s checks 1 to 15 and 28 to 33, RUN-06\'s 24 and 25, RUN-16\'s 16 to 23 and 34 to 36, RUN-07\'s 26, RUN-17\'s 27, RUN-22\'s 37, RUN-21\'s 38, RUN-20\'s 39, SHW-1\'s 40, MCH-7\'s 41, MCH-1\'s 42, MCH-5\'s 43 and 44, MCH-6\'s 45, CLI-4\'s 46, CLI-7\'s 47, 48 of all parts at once, and 49 and 50 of files that a command swaps, one file each', () => {
    const numbers = files.map(f => Number(f.slice(0, 2)))
    const wanted = Array.from({ length: 50 }, (_, i) => i + 1)
    expect(numbers).toEqual(wanted)
  })

  it('are executable, use the shared helpers and say whether they run as the agent, a process or a terminal', () => {
    for (const file of files) {
      const text = readFileSync(join(BREAKOUT, 'checks', file), 'utf8')
      if (process.platform !== 'win32') expect(statSync(join(BREAKOUT, 'checks', file)).mode & 0o111).toBe(0o111)
      expect(text.startsWith('#!/usr/bin/env bash\n')).toBe(true)
      expect(text).toContain('. "$(dirname "$0")/../lib.sh"')
      expect(text.split('\n').slice(1, 4).join(' ')).toMatch(/\((agent|process|terminal)[^)]*\)/)
      expect(text.trimEnd().endsWith('finish')).toBe(true)
    }
  })
})

describe('BREAKOUT_DROP overrides (drop.ts)', () => {
  it('cover the settings the issue names: --read-only, --cap-drop ALL, seccomp, --pids-limit, --memory, the internal network', () => {
    expect(Object.keys(DROPS).sort()).toEqual(['cap-drop', 'internal-network', 'memory', 'pids-limit', 'read-only', 'seccomp', 'seccomp-unconfined'])
    expect(dropOverride('memory')).toBe('# BREAKOUT_DROP=memory: the runner without --memory and --memory-swap (the resource class\'s 4096 MiB, no swap)\nservices:\n  runner:\n    mem_limit: !reset null\n    memswap_limit: !reset null\n')
    expect(() => dropOverride('apparmor')).toThrow('unknown setting apparmor')
  })

  // `docker compose config` with and without each override: only the named fields of the runner change
  // Bun.spawnSync throws when docker is not on PATH at all (the macOS runner has none)
  const version = Bun.which('docker') ? Bun.spawnSync(['docker', 'compose', 'version', '--short'], { stdout: 'pipe', stderr: 'pipe' }) : null
  const composeVersion = version?.exitCode === 0 ? version.stdout.toString().trim().replace(/^v/, '') : ''
  const newEnough = (v: string) => {
    const [a = 0, b = 0, c = 0] = v.split('.').map(n => Number.parseInt(n, 10))
    return a > 2 || (a === 2 && (b > 24 || (b === 24 && c >= 4)))
  }
  const skip = !composeVersion ? 'docker compose is not installed' : !newEnough(composeVersion) ? `docker compose ${composeVersion} is older than 2.24.4 (!reset, !override)` : ''

  const config = (files: string[]): Record<string, unknown> => {
    const result = Bun.spawnSync(['docker', 'compose', '-p', 'nexgile-breakout-config-test', ...files.flatMap(f => ['-f', f]), 'config', '--format', 'json'], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...process.env,
        BREAKOUT_TOKEN_DIR: '/nonexistent/tokens',
        BREAKOUT_PLATFORM_TOKEN: 'x',
        BREAKOUT_OPERATOR_TOKEN: 'y',
        BREAKOUT_GITHUB_DIR: '/nonexistent/github',
        BREAKOUT_PLATFORM_DIR: '/nonexistent/platform',
        BREAKOUT_WORKSPACE_ID: '11111111-2222-4333-8444-555555555555',
        BREAKOUT_RUNNER_ID: '66666666-7777-4888-8999-aaaaaaaaaaaa',
      },
    })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return (JSON.parse(result.stdout.toString()) as { services: Record<string, Record<string, unknown>> }).services.runner!
  }
  const changed = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort()

  const expected: Record<string, string[]> = {
    'read-only': ['read_only'],
    'cap-drop': ['cap_drop'],
    seccomp: ['security_opt'],
    'seccomp-unconfined': ['security_opt'],
    'pids-limit': ['pids_limit'],
    memory: ['mem_limit', 'memswap_limit'],
    'internal-network': ['networks'],
  }

  for (const setting of Object.keys(DROPS)) {
    it(`${setting} changes only ${expected[setting]?.join(' and ')}`, () => {
      if (skip) {
        console.log(`skip: ${skip}`)
        return
      }
      const dir = mkdtempSync(join(tmpdir(), 'breakout-drop-'))
      try {
        const file = join(dir, 'drop.yaml')
        writeFileSync(file, dropOverride(setting))
        const base = config([COMPOSE_FILE])
        const dropped = config([COMPOSE_FILE, file])
        expect(changed(base, dropped)).toEqual(expected[setting]!)
        const opts = (service: Record<string, unknown>) => (service.security_opt as string[] | undefined) ?? []
        if (setting === 'seccomp') expect(opts(dropped)).toEqual(opts(base).filter(o => !o.startsWith('seccomp=')))
        if (setting === 'seccomp-unconfined') expect(opts(dropped)).toEqual(opts(base).map(o => (o.startsWith('seccomp=') ? 'seccomp=unconfined' : o)))
        if (setting === 'internal-network') expect(Object.keys(dropped.networks as object)).toEqual(['runners'])
        if (setting === 'read-only') expect(Boolean(dropped.read_only)).toBe(false)
        if (setting === 'cap-drop') expect((dropped.cap_drop as string[] | undefined) ?? []).toEqual([])
        if (setting === 'pids-limit') expect(dropped.pids_limit ?? null).toBeNull()
        if (setting === 'memory') expect([dropped.mem_limit ?? null, dropped.memswap_limit ?? null]).toEqual([null, null])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
