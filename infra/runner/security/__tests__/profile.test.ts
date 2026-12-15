/**
 * RUN-09 M1: the runner security profile. profile.json validates against profile.schema.json, the generated
 * files are current, the seccomp profile is Docker's default plus one rule, and docker-run-args.ts and
 * pod-security.yaml say what profile.json says, field by field.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { RESOURCE_CLASSES, type RunnerSecuritySpec } from '../../../../apps/platform-api/src/modules/runners/provider.ts'
import { generatedFiles } from '../generate.ts'
import {
  FORBIDDEN_ARGS,
  PROVIDER_ONLY_ARGS,
  dockerHostProblems,
  dockerRunArgs,
  readDockerArgs,
  tmpfsSize,
} from '../docker-run-args.ts'
import {
  PROFILE_FILE,
  PROFILE_SCHEMA_FILE,
  RunnerSecurityProfileSchema,
  loadRunnerSecurityProfile,
  type RunnerSecurityProfile,
} from '../profile.ts'
import {
  DOCKER_DEFAULT_FILE,
  DOCKER_DEFAULT_SHA256,
  NAMESPACE_SYSCALLS,
  REFUSED_SYSCALLS,
  RUNNER_NAMESPACE_RULE,
  RUNNER_SECCOMP_FILE,
  type SeccompProfile,
  sha256,
  unconditionalAction,
} from '../seccomp.ts'

const DIR = join(import.meta.dir, '..')
const profile = loadRunnerSecurityProfile()
const rawProfile = JSON.parse(readFileSync(PROFILE_FILE, 'utf8')) as Record<string, unknown>
const schema = JSON.parse(readFileSync(PROFILE_SCHEMA_FILE, 'utf8')) as JsonSchema

// ---------------------------------------------------------------------------------------------------------
// A JSON Schema check for the keywords profile.schema.json uses (the test below fails if it uses another), so
// the file itself is checked without adding a validator dependency.
type JsonSchema = Record<string, unknown>
const SUPPORTED_KEYWORDS = new Set([
  '$schema', '$id', 'title', 'type', 'const', 'enum', 'properties', 'required', 'additionalProperties', 'items',
  'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'minLength', 'pattern',
])

function keywordsOf(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach(item => keywordsOf(item, out))
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      out.add(key)
      if (key === 'properties') Object.values(value as object).forEach(child => keywordsOf(child, out))
      else if (key !== 'const' && key !== 'enum' && key !== 'required') keywordsOf(value, out)
    }
  }
  return out
}

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (Number.isInteger(value)) return 'integer'
  return typeof value
}

function validate(s: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = []
  const type = s.type as string | undefined
  if (type) {
    const actual = typeOf(value)
    if (!(actual === type || (type === 'number' && actual === 'integer'))) return [`${path}: ${actual}, expected ${type}`]
  }
  if ('const' in s && JSON.stringify(s.const) !== JSON.stringify(value)) errors.push(`${path}: not ${JSON.stringify(s.const)}`)
  if (s.enum && !(s.enum as unknown[]).some(option => JSON.stringify(option) === JSON.stringify(value))) errors.push(`${path}: not one of the enum`)
  if (typeof value === 'number') {
    if (typeof s.minimum === 'number' && value < s.minimum) errors.push(`${path}: below ${s.minimum}`)
    if (typeof s.maximum === 'number' && value > s.maximum) errors.push(`${path}: above ${s.maximum}`)
    if (typeof s.exclusiveMinimum === 'number' && value <= s.exclusiveMinimum) errors.push(`${path}: not above ${s.exclusiveMinimum}`)
  }
  if (typeof value === 'string') {
    if (typeof s.minLength === 'number' && value.length < s.minLength) errors.push(`${path}: shorter than ${s.minLength}`)
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern, 'u').test(value)) errors.push(`${path}: does not match ${s.pattern}`)
  }
  if (Array.isArray(value)) {
    if (typeof s.minItems === 'number' && value.length < s.minItems) errors.push(`${path}: fewer than ${s.minItems} items`)
    if (typeof s.maxItems === 'number' && value.length > s.maxItems) errors.push(`${path}: more than ${s.maxItems} items`)
    if (s.items) value.forEach((item, i) => errors.push(...validate(s.items as JsonSchema, item, `${path}[${i}]`)))
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const props = (s.properties ?? {}) as Record<string, JsonSchema>
    for (const key of (s.required ?? []) as string[]) if (!(key in value)) errors.push(`${path}.${key}: missing`)
    for (const [key, child] of Object.entries(value)) {
      if (props[key]) errors.push(...validate(props[key]!, child, `${path}.${key}`))
      else if (s.additionalProperties === false) errors.push(`${path}.${key}: not allowed`)
    }
  }
  return errors
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** Each variant breaks one rule of the profile; zod and the schema file must both refuse it. */
const BAD_VARIANTS: Array<[string, (p: Record<string, any>) => void]> = [
  ['root user', p => { p.user.uid = 0 }],
  ['runAsNonRoot false', p => { p.user.runAsNonRoot = false }],
  ['a capability added', p => { p.capabilities.add = ['SYS_ADMIN'] }],
  ['capabilities not all dropped', p => { p.capabilities.drop = [] }],
  ['a capability listed besides ALL', p => { p.capabilities.drop = ['ALL', 'NET_RAW'] }],
  ['privileged', p => { p.privileged = true }],
  ['host network', p => { p.hostNetwork = true }],
  ['host PID', p => { p.hostPID = true }],
  ['host IPC', p => { p.hostIPC = true }],
  ['shared IPC', p => { p.ipc = 'shareable' }],
  ['privilege escalation', p => { p.noNewPrivileges = false }],
  ['writable root', p => { p.rootFilesystem = 'read-write' }],
  ['unconfined seccomp', p => { p.seccomp.file = 'unconfined' }],
  ['unconfined AppArmor', p => { p.apparmor.profile = 'unconfined' }],
  ['masked /proc (bubblewrap fails)', p => { p.procMount = 'default' }],
  ['service account token', p => { p.serviceAccountToken = true }],
  ['network open', p => { p.network.default = 'allow' }],
  ['an unknown reachable host', p => { p.network.reachable.push('internet') }],
  ['Yama off', p => { p.host.yamaPtraceScope = 0 }],
  ['AppArmor optional everywhere', p => { p.host.apparmor = 'optional' }],
  ['no tmpfs', p => { p.tmpfs = [] }],
  ['a tmpfs option outside the list', p => { p.tmpfs[0].options.push('suid') }],
  ['a field the schema does not know', p => { p.hostUsers = true }],
  ['volume elsewhere', p => { p.volume.path = '/' }],
  ['swap', p => { p.resources.swap = 'unlimited' }],
]

describe('profile.json and profile.schema.json', () => {
  it('validates against the zod schema and against the schema file', () => {
    expect(() => RunnerSecurityProfileSchema.parse(rawProfile)).not.toThrow()
    expect(validate(schema, rawProfile)).toEqual([])
    expect(rawProfile.$schema).toBe('./profile.schema.json')
  })

  it('has a schema file that uses only the keywords this test checks', () => {
    expect([...keywordsOf(schema)].filter(key => !SUPPORTED_KEYWORDS.has(key))).toEqual([])
  })

  for (const [name, change] of BAD_VARIANTS) {
    it(`refuses a profile with ${name}, in zod and in the schema file`, () => {
      const variant = clone(rawProfile) as Record<string, any>
      change(variant)
      expect(RunnerSecurityProfileSchema.safeParse(variant).success).toBe(false)
      expect(validate(schema, variant).length).toBeGreaterThan(0)
    })
  }

  it('keeps the generated files current (bun infra/runner/security/generate.ts)', () => {
    for (const { file, text } of generatedFiles()) {
      expect(readFileSync(file, 'utf8'), file).toBe(text)
    }
  })
})

describe('seccomp-runner.json', () => {
  const upstreamText = readFileSync(DOCKER_DEFAULT_FILE, 'utf8')
  const upstream = JSON.parse(upstreamText) as SeccompProfile
  const runner = JSON.parse(readFileSync(RUNNER_SECCOMP_FILE, 'utf8')) as SeccompProfile

  it('starts from the recorded copy of Docker\'s default profile', () => {
    expect(sha256(upstreamText)).toBe(DOCKER_DEFAULT_SHA256)
    expect(profile.seccomp.base).toBe('github.com/moby/profiles/seccomp v0.2.4 (Docker Engine 29.9.3)')
  })

  it('is the upstream profile with one added rule and nothing else changed', () => {
    expect(runner.defaultAction).toBe(upstream.defaultAction)
    expect(runner.defaultErrnoRet).toBe(upstream.defaultErrnoRet)
    expect(runner.archMap).toEqual(upstream.archMap!)
    expect(runner.syscalls.slice(0, upstream.syscalls.length)).toEqual(upstream.syscalls)
    expect(runner.syscalls.slice(upstream.syscalls.length)).toEqual([RUNNER_NAMESPACE_RULE])
    expect(RUNNER_NAMESPACE_RULE.names).toEqual([...NAMESPACE_SYSCALLS])
  })

  it('upstream refuses a user namespace to a container without capabilities, which is why the rule exists', () => {
    for (const name of ['unshare', 'setns', 'mount', 'pivot_root', 'chroot']) expect(unconditionalAction(upstream, name).action, name).toBe('SCMP_ACT_ERRNO')
    // clone is allowed upstream only with no namespace flag: 0x7E020000 masks CLONE_NEWUSER too
    const masked = upstream.syscalls.find(rule => rule.names.includes('clone') && rule.args?.length && !rule.includes?.arches)!
    expect(masked.args![0]).toMatchObject({ index: 0, op: 'SCMP_CMP_MASKED_EQ', value: 0x7e020000 })
    expect(0x7e020000 & 0x10000000).toBe(0x10000000)
  })

  for (const arch of ['amd64', 'arm64']) {
    it(`allows the namespace syscalls and keeps the rest refused for a runner on ${arch}`, () => {
      for (const name of NAMESPACE_SYSCALLS) expect(unconditionalAction(runner, name, arch).action, name).toBe('SCMP_ACT_ALLOW')
      for (const name of REFUSED_SYSCALLS) {
        expect(unconditionalAction(runner, name, arch), name).toEqual({ action: 'SCMP_ACT_ERRNO', errnoRet: 1 })
      }
      // clone3 stays ENOSYS, so glibc and bubblewrap fall back to clone (its flags cannot be filtered)
      expect(unconditionalAction(runner, 'clone3', arch)).toEqual({ action: 'SCMP_ACT_ERRNO', errnoRet: 38 })
    })
  }

  it('gives no syscall two unconditional rules with different actions', () => {
    const names = new Set(runner.syscalls.flatMap(rule => rule.names))
    for (const name of names) for (const arch of ['amd64', 'arm64']) expect(() => unconditionalAction(runner, name, arch), name).not.toThrow()
  })
})

describe('dockerRunArgs', () => {
  const args = dockerRunArgs({ seccompFile: '/opt/nexgile/security/seccomp-runner.json', network: 'nexgile-egress-ws1' })
  const reading = readDockerArgs(args)

  it('says what profile.json says, field by field', () => {
    expect(reading.user).toEqual({ uid: profile.user.uid, gid: profile.user.gid })
    expect(reading.readOnly).toBe(profile.rootFilesystem === 'read-only')
    expect(reading.capDrop).toEqual(profile.capabilities.drop)
    expect(reading.capAdd).toEqual(profile.capabilities.add)
    expect(reading.noNewPrivileges).toBe(profile.noNewPrivileges)
    expect(reading.privileged).toBe(profile.privileged)
    expect(reading.seccompFile).toBe('/opt/nexgile/security/seccomp-runner.json')
    expect(reading.apparmor).toBe(profile.apparmor.profile)
    expect(reading.systempathsUnconfined).toBe(profile.procMount === 'unmasked')
    expect(reading.tmpfs).toEqual(profile.tmpfs.map(({ path, options, sizeBytes, uid, gid }) => ({
      path, options, sizeBytes, ...(uid === undefined ? {} : { uid }), ...(gid === undefined ? {} : { gid }),
    })))
    expect(reading.ipc).toBe(profile.ipc)
    expect(reading.network).toBe('nexgile-egress-ws1')
    expect(reading.pid).toBeNull()
    expect(reading.mounts).toEqual([])
  })

  it('writes every tmpfs option out, so Docker adds no noexec to /tmp', () => {
    expect(args).toContain('/tmp:rw,exec,nosuid,nodev,size=1g')
    expect(args).toContain('/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001')
  })

  it('holds no resource limit, volume, privilege, added capability or root user', () => {
    for (const flag of PROVIDER_ONLY_ARGS) expect(args.some(arg => arg === flag || arg.startsWith(`${flag}=`)), flag).toBe(false)
    const joined = ` ${args.join(' ')} `
    for (const forbidden of FORBIDDEN_ARGS) expect(joined.includes(` ${forbidden} `), forbidden).toBe(false)
    expect(joined).not.toMatch(/--user (0|root)(:| )/)
    // The one thing left unconfined is /proc's masking (profile.json procMount); seccomp and AppArmor are not
    expect(args.filter(arg => arg.includes('unconfined'))).toEqual(['systempaths=unconfined'])
  })

  it('is what PLT-07\'s RunnerSecuritySpec takes as { profile: "runner", dockerArgs }, with none of its provider\'s own flags', () => {
    // The provider's form: no network, which the provider sets (docker-provider.test.ts runs it through the provider)
    const spec: RunnerSecuritySpec = { profile: 'runner', dockerArgs: dockerRunArgs({ seccompFile: '/etc/nexgile/seccomp-runner.json' }) }
    expect(spec.profile).toBe('runner')
    if (spec.profile !== 'runner') return
    const flags = spec.dockerArgs.filter(a => a.startsWith('--')).map(a => a.split('=')[0])
    // What PLT-07's Docker provider adds from the resource class, the volume and its network, never RUN-09
    for (const own of ['--cpus', '--memory', '--memory-swap', '--pids-limit', '--mount', '--volume', '--name', '--label', '--network', '--net', '-p', '--publish']) expect(flags).not.toContain(own)
    expect(RESOURCE_CLASSES.medium).toEqual({ cpus: 2, memoryMiB: 4096, diskGiB: 20, pids: 2048 })
  })

  it('without a network is the same arguments less --network', () => {
    const withNetwork = dockerRunArgs({ seccompFile: '/s.json', network: 'nexgile-egress-ws' })
    expect(dockerRunArgs({ seccompFile: '/s.json' })).toEqual(withNetwork.slice(0, -2))
    expect(withNetwork.slice(-2)).toEqual(['--network', 'nexgile-egress-ws'])
  })

  it('is frozen, needs a seccomp file and takes no network but the runner\'s own', () => {
    expect(Object.isFrozen(args)).toBe(true)
    expect(() => dockerRunArgs({ seccompFile: '', network: 'n' })).toThrow('seccompFile is required')
    for (const network of ['', 'host', 'none', 'container:other-runner']) {
      expect(() => dockerRunArgs({ seccompFile: '/s.json', network }), network).toThrow('network must be')
    }
  })

  it('reads --flag=value forms too', () => {
    expect(readDockerArgs(['--user=10001:10001', '--read-only=true', '--network=n1', '--security-opt=apparmor=x', '--tmpfs=/t:rw,size=2m'])).toMatchObject({
      user: { uid: 10001, gid: 10001 }, readOnly: true, network: 'n1', apparmor: 'x', tmpfs: [{ path: '/t', options: ['rw'], sizeBytes: 2 * 1024 ** 2 }],
    })
    expect(readDockerArgs(['--privileged', '--cap-add', 'SYS_ADMIN', '-v', '/:/host'])).toMatchObject({ privileged: true, capAdd: ['SYS_ADMIN'], mounts: ['/:/host'] })
  })

  it('writes tmpfs sizes as Docker takes them', () => {
    expect([tmpfsSize(1024 ** 3), tmpfsSize(1024 ** 2), tmpfsSize(4096), tmpfsSize(1000)]).toEqual(['1g', '1m', '4k', '1000'])
  })
})

describe('dockerHostProblems', () => {
  const both = { SecurityOptions: ['name=seccomp,profile=builtin', 'name=apparmor', 'name=cgroupns'] }
  const noAppArmor = { SecurityOptions: ['name=seccomp,profile=builtin', 'name=cgroupns'] }

  it('accepts a host with seccomp and AppArmor in every environment', () => {
    for (const env of ['development', 'test', 'staging', 'production']) expect(dockerHostProblems(both, env), env).toEqual([])
  })

  it('accepts a host without AppArmor only in development, since Docker would ignore the profile', () => {
    expect(dockerHostProblems(noAppArmor, 'development')).toEqual([])
    for (const env of ['test', 'staging', 'production']) {
      expect(dockerHostProblems(noAppArmor, env), env).toEqual([`the Docker host has no AppArmor, which NEXGILE_ENV=${env} requires (load apparmor-runner with load-apparmor.sh)`])
    }
  })

  it('needs Yama\'s ptrace_scope of 1 or more outside development, when the caller read it', () => {
    for (const env of ['test', 'staging', 'production']) {
      expect(dockerHostProblems(both, env, profile, { yamaPtraceScope: 1 }), env).toEqual([])
      expect(dockerHostProblems(both, env, profile, { yamaPtraceScope: 0 })[0], env).toContain('kernel.yama.ptrace_scope is 0')
      expect(dockerHostProblems(both, env, profile, { yamaPtraceScope: null })[0], env).toContain('missing (no Yama)')
    }
    expect(dockerHostProblems(both, 'development', profile, { yamaPtraceScope: null })).toEqual([])
    expect(dockerHostProblems(both, 'production')).toEqual([])
  })

  it('refuses a host without seccomp', () => {
    expect(dockerHostProblems({ SecurityOptions: ['name=apparmor'] }, 'development')).toEqual(['the Docker host has no seccomp'])
    expect(dockerHostProblems({ SecurityOptions: null }, 'production')).toHaveLength(2)
  })
})

describe('pod-security.yaml', () => {
  const docs = Bun.YAML.parse(readFileSync(join(DIR, 'pod-security.yaml'), 'utf8')) as Array<Record<string, any>>
  const pod = docs.find(doc => doc.kind === 'Pod')!
  const policy = docs.find(doc => doc.kind === 'NetworkPolicy')!
  const container = pod.spec.containers[0]
  const contexts = [pod.spec.securityContext, container.securityContext]

  it('says what profile.json says, field by field', () => {
    expect(docs.map(doc => doc.kind)).toEqual(['Pod', 'NetworkPolicy'])
    expect(pod.spec.hostUsers).toBe(!profile.podUserNamespace)
    expect(pod.spec.hostNetwork).toBe(profile.hostNetwork)
    expect(pod.spec.hostPID).toBe(profile.hostPID)
    expect(pod.spec.hostIPC).toBe(profile.hostIPC)
    expect(pod.spec.automountServiceAccountToken).toBe(profile.serviceAccountToken)
    for (const context of contexts) {
      expect(context.runAsUser).toBe(profile.user.uid)
      expect(context.runAsGroup).toBe(profile.user.gid)
      expect(context.runAsNonRoot).toBe(profile.user.runAsNonRoot)
      expect(context.seccompProfile).toEqual({ type: 'Localhost', localhostProfile: profile.seccomp.localhostProfile })
      expect(context.appArmorProfile).toEqual({ type: 'Localhost', localhostProfile: profile.apparmor.profile })
    }
    const c = container.securityContext
    expect(c.readOnlyRootFilesystem).toBe(profile.rootFilesystem === 'read-only')
    expect(c.allowPrivilegeEscalation).toBe(!profile.noNewPrivileges)
    expect(c.privileged).toBe(profile.privileged)
    expect(c.capabilities).toEqual({ drop: profile.capabilities.drop })
    expect(c.procMount).toBe(profile.procMount === 'unmasked' ? 'Unmasked' : 'Default')
  })

  it('mounts each tmpfs as a memory emptyDir of the profile\'s size, and /data without defining it', () => {
    const quantity = (text: string) => {
      const match = /^(\d+)(Ki|Mi|Gi)$/.exec(text)!
      return Number(match[1]) * { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3 }[match[2] as 'Ki' | 'Mi' | 'Gi']
    }
    const mounts = new Map<string, string>(container.volumeMounts.map((m: { name: string; mountPath: string }) => [m.mountPath, m.name]))
    for (const tmpfs of profile.tmpfs) {
      const volume = pod.spec.volumes.find((v: { name: string }) => v.name === mounts.get(tmpfs.path))
      expect(volume?.emptyDir?.medium, tmpfs.path).toBe('Memory')
      expect(quantity(volume.emptyDir.sizeLimit), tmpfs.path).toBe(tmpfs.sizeBytes)
    }
    expect(mounts.get(profile.volume.path)).toBe('data')
    expect(pod.spec.volumes.some((v: { name: string }) => v.name === 'data')).toBe(false)
    expect(container.volumeMounts).toHaveLength(profile.tmpfs.length + 1)
  })

  it('sets no resource limit (the provider does) and mounts nothing of the host', () => {
    expect(container.resources).toBeUndefined()
    expect(pod.spec.volumes.some((v: Record<string, unknown>) => 'hostPath' in v || 'projected' in v || 'secret' in v)).toBe(false)
  })

  it('lets runner pods reach only the profile\'s hosts, with no DNS, and only platform-api in', () => {
    expect(policy.spec.policyTypes).toEqual(['Ingress', 'Egress'])
    expect(policy.spec.podSelector.matchLabels).toEqual({ 'app.kubernetes.io/name': pod.metadata.labels['app.kubernetes.io/name'] })
    const egressNames = policy.spec.egress.map((rule: any) => rule.to[0].podSelector.matchLabels['app.kubernetes.io/name'])
    const expected: Record<RunnerSecurityProfile['network']['reachable'][number], string> = {
      'egress-gateway': 'nexgile-egress-gateway',
      'platform-api-internal': 'nexgile-platform-api',
      'otlp-collector': 'nexgile-otel-collector',
    }
    expect(egressNames).toEqual(profile.network.reachable.map(name => expected[name]))
    const text = JSON.stringify(policy)
    expect(text).not.toContain('ipBlock')
    // No resolver: a cluster's DNS forwards what it does not hold (a way out) and answers for every internal name
    expect(text).not.toContain('kube-dns')
    expect(policy.spec.egress.flatMap((rule: any) => rule.ports.map((p: { port: number }) => p.port))).not.toContain(53)
    expect(pod.spec.dnsPolicy).toBe('None')
    expect(pod.spec.dnsConfig).toEqual({ nameservers: ['127.0.0.1'], options: [{ name: 'attempts', value: '1' }, { name: 'timeout', value: '1' }, { name: 'use-vc' }] })
    expect(pod.spec.hostAliases).toBeUndefined() // per pod: the provider's
    expect(policy.spec.ingress).toHaveLength(1)
    expect(policy.spec.ingress[0].from[0].podSelector.matchLabels['app.kubernetes.io/name']).toBe('nexgile-platform-api')
  })
})

describe('apparmor-runner', () => {
  const text = readFileSync(join(DIR, 'apparmor-runner'), 'utf8')
  const rules = text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))

  it('is the profile profile.json names, for abi 4.0, allowing user namespaces', () => {
    expect(rules).toContain(`profile ${profile.apparmor.profile} flags=(attach_disconnected,mediate_deleted) {`)
    expect(rules).toContain('abi <abi/4.0>,')
    expect(rules).toContain('userns,')
    expect(rules).toContain(`signal (send,receive) peer=${profile.apparmor.profile},`)
    expect(rules).toContain(`ptrace (trace,tracedby,read,readby) peer=${profile.apparmor.profile},`)
  })

  it('replaces docker-default\'s "deny mount," with bubblewrap\'s mounts and still refuses the risky file systems', () => {
    expect(rules).not.toContain('deny mount,')
    expect(rules).not.toContain('mount,')
    for (const fstype of ['overlay', 'fuse', 'sysfs', 'cgroup', 'cgroup2']) expect(rules, fstype).toContain(`deny mount fstype=${fstype},`)
    expect(rules).toContain('pivot_root,')
  })

  it('lets those mounts reach "/" itself, which "/**" does not match (bubblewrap first makes "/" a slave)', () => {
    const allowed = rules.filter(rule => /^(mount|remount) /.test(rule))
    expect(allowed.length).toBeGreaterThan(0)
    expect(allowed.some(rule => /^mount options in \([^)]*\brslave\b[^)]*\) -> \/\{,\*\*\},$/.test(rule))).toBe(true)
    // Every path in an allow rule is "/{,**}": a bare "/**" leaves "/" out (Ubuntu 24.04: "Failed to make / slave")
    for (const rule of allowed) {
      expect(rule, rule).toContain('/{,**}')
      expect(rule, rule).not.toMatch(/(^|\s)\/\*\*(,|\s|$)/)
    }
  })

  it('refuses by path what Docker masks in /proc and /sys, since the runner\'s /proc is unmasked', () => {
    // moby's default masked paths (oci/defaults.go)
    const masked = ['acpi', 'asound', 'interrupts', 'kcore', 'keys', 'latency_stats', 'timer_list', 'timer_stats', 'sched_debug', 'scsi']
    const procRules = rules.filter(rule => rule.startsWith('deny @{PROC}/'))
    for (const name of masked) expect(procRules.some(rule => new RegExp(`[/{,]${name}[},/ ]`).test(rule) && /rwklx,$/.test(rule)), name).toBe(true)
    expect(rules).toContain('deny /sys/firmware/** rwklx,')
    expect(rules).toContain('deny /sys/devices/virtual/powercap/** rwklx,')
  })
})
