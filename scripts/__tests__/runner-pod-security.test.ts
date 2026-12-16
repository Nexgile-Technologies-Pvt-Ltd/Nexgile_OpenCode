/**
 * OPS-11 M2 (#437): the runners' namespace's Pod Security where pods get user namespaces
 * (infra/tofu/modules/runner-hosts/<cloud>/pod-security.tf and runner-pod-security.yaml.tftpl, the same files in every
 * cloud's folder: tofu-modules.test.ts checks the copies). RUN-09's runner sets hostUsers: false and procMount:
 * Unmasked, which "restricted" refuses; the namespace then enforces "baseline" and this admission policy restores every
 * other "restricted" rule.
 *
 * Always, for each cloud's folder: the template renders to a ValidatingAdmissionPolicy that fails closed, judges the
 * pods of the runners' namespace on creation and on an ephemeral container added, and refuses as PodSecurity does
 * (403, a message the binding reports as invalid); with OpenTofu installed, the rendering here is the one `templatefile`
 * makes.
 *
 * With NEXGILE_K8S_TESTS=1 and kubectl pointing at a throwaway cluster (kind, Kubernetes 1.35 or later, whose
 * "baseline" admits procMount: Unmasked with hostUsers: false): a namespace of its own is labelled as pod-security.tf
 * labels it, the policy and its binding are applied under names of their own, and each case below is sent to the API
 * server with --dry-run=server, so admission runs and nothing is stored. The pods are the binding's own
 * (kubernetes-host.ts's podManifest and gatewayPodManifest, with user namespaces on), changed as a case asks. Each
 * rule is broken on its own, with a change "baseline" admits, so the refusal shown is this policy's. Without
 * NEXGILE_K8S_TESTS those cases are skipped with the reason printed.
 *
 * The same for runner-pod-security-guest.yaml.tftpl (#437), the policy of a namespace at "privileged" where a guest
 * kernel gives the runner no user namespace (runtime.guest_user_namespaces, AWS's Nitro Sandbox): it renders, it pins
 * the one privileged init container to what kubernetes-host.ts writes (its name, command, volume and mount, compared
 * here), and on a real API server it admits the binding's pods with `guestUserNamespaces` and refuses each pin broken
 * on its own and each "baseline" and "restricted" rule the namespace's level no longer keeps.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as egressModule from '../../infra/runner/security/docker-egress.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from '../../apps/platform-api/src/modules/runners/providers/hosted-security.ts'
import { sandboxNameOf, secretNameOf, tlsSecretNameOf, volumeNameOf } from '../../apps/platform-api/src/modules/runners/providers/hosted.ts'
import {
  gatewayPodManifest,
  GUEST_KERNEL_COMMAND,
  GUEST_KERNEL_CONTAINER,
  GUEST_KERNEL_HANDLERS,
  GUEST_PROC_MOUNT,
  GUEST_PROC_VOLUME,
  podManifest,
  type KubernetesEgress,
  type PodSettings,
} from '../../apps/platform-api/src/modules/runners/providers/kubernetes-host.ts'
import type { HostSandboxRequest } from '../../apps/platform-api/src/modules/runners/providers/runner-host.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const RUNNER_HOSTS = join(ROOT, 'infra', 'tofu', 'modules', 'runner-hosts')
const CLOUDS = ['aws', 'gcp', 'azure', 'oci'] as const
const templateOf = (cloud: string) => readFileSync(join(RUNNER_HOSTS, cloud, 'runner-pod-security.yaml.tftpl'), 'utf-8')
const guestTemplateOf = (cloud: string) => readFileSync(join(RUNNER_HOSTS, cloud, 'runner-pod-security-guest.yaml.tftpl'), 'utf-8')

/** OpenTofu's templatefile for what this template uses: ${name}. */
function render(template: string, vars: Record<string, string>): string {
  const out = template.replace(/\$\{(\w+)\}/g, (_m, name: string) => {
    const v = vars[name]
    if (typeof v !== 'string') throw new Error(`no value for ${name}`)
    return v
  })
  if (/[$%]\{/.test(out)) throw new Error('unrendered template syntax left')
  return out
}

/** What pod-security.tf passes: the policy's name and the runners' namespace. */
const MODULE_VARS = { policy: 'nexgile-runner-pod-security', namespace: 'nexgile-runners' }
/** What pod-security.tf passes the guest template besides: the microVM class and the runners' image repository. */
const GUEST_MODULE_VARS = { ...MODULE_VARS, runtime_class: 'isolated-sandbox', image_repository: '111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/cloud-runner' }
/** A CEL string or list of strings as the template writes one. */
const cel = (v: string | readonly string[]): string => (typeof v === 'string' ? `'${v}'` : `[${v.map((each) => `'${each}'`).join(', ')}]`)
const PREFIX = 'violates PodSecurity "restricted": '

type Policy = {
  kind: string
  metadata: { name: string }
  spec: {
    failurePolicy: string
    matchConstraints: { namespaceSelector: { matchLabels: Record<string, string> }; resourceRules: { apiGroups: string[]; apiVersions: string[]; operations: string[]; resources: string[] }[] }
    matchConditions: { name: string; expression: string }[]
    variables: { name: string; expression: string }[]
    validations: { expression: string; message?: string; reason?: string }[]
  }
}

const tofu = spawnSync('tofu', ['version'], { encoding: 'utf-8' })

for (const cloud of CLOUDS) {
  describe(`runner-hosts/${cloud}'s runner-pod-security.yaml.tftpl renders`, () => {
    const template = templateOf(cloud)
    const yaml = render(template, MODULE_VARS)
    const policy = Bun.YAML.parse(yaml) as Policy

    test('to a ValidatingAdmissionPolicy that fails closed', () => {
      expect(policy.kind).toBe('ValidatingAdmissionPolicy')
      expect(policy.metadata.name).toBe(MODULE_VARS.policy)
      expect(policy.spec.failurePolicy).toBe('Fail')
    })

    test("that judges the pods of the runners' namespace alone, on creation and on an ephemeral container added", () => {
      expect(policy.spec.matchConstraints.namespaceSelector).toEqual({ matchLabels: { 'kubernetes.io/metadata.name': 'nexgile-runners' } })
      expect(policy.spec.matchConstraints.resourceRules).toEqual([{ apiGroups: [''], apiVersions: ['v1'], operations: ['CREATE', 'UPDATE'], resources: ['pods', 'pods/ephemeralcontainers'] }])
      expect(policy.spec.matchConditions).toEqual([{ name: 'new-pod-or-ephemeral-container', expression: "request.operation == 'CREATE' || request.subResource == 'ephemeralcontainers'" }])
    })

    test('with the seven rules "restricted" adds to "baseline", each refused as PodSecurity refuses', () => {
      expect(policy.spec.validations.length).toBe(7)
      for (const v of policy.spec.validations) expect({ prefix: v.message?.startsWith(PREFIX), reason: v.reason }).toEqual({ prefix: true, reason: 'Forbidden' })
      // The binding reports a 403 whose message says "violates PodSecurity" as invalid (kubernetes-host.ts), as for the
      // namespace's own level.
      const fields = ['allowPrivilegeEscalation', 'runAsNonRoot', 'runAsUser', 'seccompProfile', 'capabilities', 'procMount']
      for (const f of fields) expect({ field: f, checked: policy.spec.validations.some(v => v.expression.includes(f)) }).toEqual({ field: f, checked: true })
      expect(policy.spec.validations[0]!.expression).toContain('object.spec.volumes.all(v,')
    })

    test('over containers, init containers and ephemeral containers alike', () => {
      const containers = policy.spec.variables.find(v => v.name === 'containers')!.expression
      for (const kind of ['containers', 'initContainers', 'ephemeralContainers']) expect(containers).toContain(`dyn(object.spec.${kind})`)
      for (const v of policy.spec.validations.slice(1)) expect(v.expression).toContain('variables.containers.all(c,')
    })

    test.skipIf(tofu.status !== 0)("exactly as OpenTofu's templatefile renders it", () => {
      const dir = mkdtempSync(join(tmpdir(), 'runner-pod-security-'))
      try {
        writeFileSync(join(dir, 't.tftpl'), template)
        const expr = `templatefile("t.tftpl", { ${Object.entries(MODULE_VARS).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} })`
        const r = spawnSync('tofu', ['console'], { cwd: dir, input: `jsonencode(${expr})\n`, encoding: 'utf-8', env: { ...process.env, TF_IN_AUTOMATION: '1' } })
        expect(r.status).toBe(0)
        expect(JSON.parse(JSON.parse(r.stdout.trim()))).toBe(yaml)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })
}

for (const cloud of CLOUDS) {
  describe(`runner-hosts/${cloud}'s runner-pod-security-guest.yaml.tftpl renders`, () => {
    const template = guestTemplateOf(cloud)
    const yaml = render(template, GUEST_MODULE_VARS)
    const policy = Bun.YAML.parse(yaml) as Policy
    const variable = (name: string) => policy.spec.variables.find(v => v.name === name)!.expression

    test('to a ValidatingAdmissionPolicy that fails closed, on the same pods as the other policy', () => {
      expect(policy.kind).toBe('ValidatingAdmissionPolicy')
      expect(policy.metadata.name).toBe(MODULE_VARS.policy)
      expect(policy.spec.failurePolicy).toBe('Fail')
      const other = Bun.YAML.parse(render(templateOf(cloud), MODULE_VARS)) as Policy
      expect(policy.spec.matchConstraints).toEqual(other.spec.matchConstraints)
      expect(policy.spec.matchConditions).toEqual(other.spec.matchConditions)
    })

    test('with every rule of "restricted" and of "baseline" under it, each refused as PodSecurity refuses', () => {
      expect(policy.spec.validations.length).toBe(15)
      for (const v of policy.spec.validations) expect({ prefix: v.message?.startsWith(PREFIX), reason: v.reason }).toEqual({ prefix: true, reason: 'Forbidden' })
      const fields = ['volumes', 'privileged', 'allowPrivilegeEscalation', 'runAsNonRoot', 'runAsUser', 'seccompProfile', 'capabilities', 'procMount', 'hostNetwork', 'hostPID', 'hostIPC', 'hostPort', 'httpGet.host', 'tcpSocket.host', 'appArmorProfile', 'seLinuxOptions', 'windowsOptions', 'sysctls']
      for (const f of fields) expect({ field: f, checked: policy.spec.validations.some(v => v.expression.includes(f)) }).toEqual({ field: f, checked: true })
      // every rule the other policy keeps is kept here too, by its message
      const other = Bun.YAML.parse(render(templateOf(cloud), MODULE_VARS)) as Policy
      const kept = (m: string | undefined) => m!.slice(PREFIX.length).split(/[ ,]/)[0]
      for (const v of other.spec.validations) expect(policy.spec.validations.map(g => kept(g.message))).toContain(kept(v.message))
    })

    test('over containers, init containers and ephemeral containers alike, but for the guest kernel alone', () => {
      for (const [name, kind] of [['mains', 'containers'], ['inits', 'initContainers'], ['ephemerals', 'ephemeralContainers']] as const) expect(variable(name)).toBe(`has(object.spec.${kind}) ? dyn(object.spec.${kind}) : dyn([])`)
      expect(variable('everyone')).toBe('variables.mains + variables.inits + variables.ephemerals')
      expect(variable('held')).toBe('variables.mains + variables.ephemerals + (variables.guestKernel ? dyn([]) : variables.inits)')
      // what a privileged container could never be excused from is asked of every container; the rest of every container but the guest kernel's
      for (const v of policy.spec.validations) expect(/variables\.(held|everyone|pod)|object\.spec\.(volumes|host)/.test(v.expression)).toBe(true)
      for (const f of ['privileged', 'allowPrivilegeEscalation', 'runAsNonRoot', 'runAsUser', 'seccompProfile', 'capabilities']) {
        const rule = policy.spec.validations.find(v => v.expression.includes(`securityContext.${f}`))!
        expect({ field: f, held: rule.expression.includes('variables.held.all(c,') }).toEqual({ field: f, held: true })
      }
    })

    test("pins the guest kernel's init container to what kubernetes-host.ts writes, in the microVM class alone", () => {
      expect(GUEST_KERNEL_HANDLERS).toContain(GUEST_MODULE_VARS.runtime_class)
      expect(variable('guestClass')).toBe(`has(object.spec.runtimeClassName) && object.spec.runtimeClassName == '${GUEST_MODULE_VARS.runtime_class}'`)
      const pinned = variable('guestKernel')
      for (const part of [
        'variables.guestClass && variables.inits.size() == 1 &&',
        `c.name == ${cel(GUEST_KERNEL_CONTAINER)}`,
        `c.image == variables.runnerImage && c.image.startsWith('${GUEST_MODULE_VARS.image_repository}@sha256:')`,
        `has(c.command) && c.command == ${cel(GUEST_KERNEL_COMMAND)}`,
        '!has(c.args) && !has(c.env) && !has(c.envFrom) && !has(c.ports) && !has(c.lifecycle) && !has(c.volumeDevices)',
        '!has(c.restartPolicy)',
        `c.volumeMounts.size() == 1 && c.volumeMounts.all(m, m.name == ${cel(GUEST_PROC_VOLUME)} && m.mountPath == ${cel(GUEST_PROC_MOUNT)} && !has(m.subPath) && !has(m.subPathExpr))`,
        'c.securityContext.privileged == true',
        'c.securityContext.readOnlyRootFilesystem == true',
        `object.spec.volumes.exists(v, v.name == ${cel(GUEST_PROC_VOLUME)} && has(v.emptyDir) && has(v.emptyDir.medium) && v.emptyDir.medium == 'Memory')`,
      ]) {
        expect({ part, pinned: pinned.includes(part) }).toEqual({ part, pinned: true })
      }
      expect(variable('runnerImage')).toBe("variables.mains.exists(c, c.name == 'runner') ? variables.mains.filter(c, c.name == 'runner')[0].image : ''")
      // Unconfined: on the runner's container of such a pod, and nowhere else
      const seccomp = policy.spec.validations.find(v => v.expression.includes('seccompProfile'))!.expression
      expect(seccomp).toContain("(variables.guestKernel && c.name == 'runner' && c.securityContext.seccompProfile.type == 'Unconfined')")
      expect(seccomp.startsWith('(!has(variables.pod.seccompProfile) || variables.podSeccomp) &&')).toBe(true)
    })

    test.skipIf(tofu.status !== 0)("exactly as OpenTofu's templatefile renders it", () => {
      const dir = mkdtempSync(join(tmpdir(), 'runner-pod-security-guest-'))
      try {
        writeFileSync(join(dir, 't.tftpl'), template)
        const expr = `templatefile("t.tftpl", { ${Object.entries(GUEST_MODULE_VARS).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} })`
        const r = spawnSync('tofu', ['console'], { cwd: dir, input: `jsonencode(${expr})\n`, encoding: 'utf-8', env: { ...process.env, TF_IN_AUTOMATION: '1' } })
        expect(r.status).toBe(0)
        expect(JSON.parse(JSON.parse(r.stdout.trim()))).toBe(yaml)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })
}

// ── On a real API server ─────────────────────────────────────────────────────

const K8S = process.env.NEXGILE_K8S_TESTS === '1'
if (!K8S) console.log('runner-pod-security: the cases on a real API server are skipped (set NEXGILE_K8S_TESTS=1 with kubectl pointing at a throwaway cluster)')

/** Names of their own, so a cluster that runs the binding keeps its own namespace, policy and class. */
const NAMESPACE = 'nexgile-runner-pod-security-test'
const OTHER_NAMESPACE = 'nexgile-runner-pod-security-other'
const POLICY = 'nexgile-runner-pod-security-test'
const RUNTIME_CLASS = 'nexgile-runner-pod-security-test'
const POLICY_YAML = render(templateOf('aws'), { policy: POLICY, namespace: NAMESPACE })
const SETUP_YAML = `
apiVersion: v1
kind: Namespace
metadata:
  name: ${NAMESPACE}
  # pod-security.tf's labels with runtime.user_namespaces
  labels:
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/audit: restricted
---
apiVersion: v1
kind: Namespace
metadata: { name: ${OTHER_NAMESPACE} }
---
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata: { name: ${RUNTIME_CLASS} }
handler: runc
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: { name: ${POLICY} }
spec: { policyName: ${POLICY}, validationActions: [Deny] }
`

const SECURITY_DIR = join(ROOT, 'infra', 'runner', 'security')
const security = podSecurityFromProfile(JSON.parse(readFileSync(join(SECURITY_DIR, 'profile.json'), 'utf-8')) as RunnerProfileShape)
const EGRESS: KubernetesEgress = { module: egressModule }
const SETTINGS: PodSettings = { namespace: NAMESPACE, service: 'nexgile-runners', clusterDomain: 'cluster.local', userNamespaces: true, nodeProfiles: 'localhost', hostPool: null, terminationGraceSeconds: 30 }

function request(): HostSandboxRequest {
  const ws = Bun.randomUUIDv7()
  const instance = Bun.randomUUIDv7()
  const name = sandboxNameOf(instance)
  return {
    name,
    image: `registry.stub.invalid/nexgile-test/cloud-runner@sha256:${'ab'.repeat(32)}`,
    runtimeClass: RUNTIME_CLASS,
    resources: { cpus: 1, memoryMiB: 2048, pids: 1024, ephemeralGiB: 1 },
    env: { NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: ws, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com' },
    labels: { 'nexgile.managed': '1', 'nexgile.workspace': ws, 'nexgile.instance': instance },
    dnsName: `${name}.nexgile-runners.${NAMESPACE}.svc.cluster.local`,
    ports: { rpc: 9100, health: 9101 },
    volume: { name: volumeNameOf(ws), mountPath: '/data' },
    secrets: { names: [secretNameOf(instance), tlsSecretNameOf(instance)], mountPath: '/run/nexgile-bootstrap' },
    security,
  }
}

type Pod = { metadata: Record<string, any>; spec: Record<string, any> }
/** The binding's runner pod (user namespaces on), changed as a case asks. */
function runner(change?: (p: Pod) => void, settings: Partial<PodSettings> = {}): Pod {
  const p = podManifest(request(), { ...SETTINGS, ...settings }) as unknown as Pod
  change?.(p)
  return p
}
const container = (p: Pod) => p.spec.containers[0] as Record<string, any>
/** An init container: the runner's container without what init containers may not have. */
function initFrom(p: Pod, change: (c: Record<string, any>) => void): Record<string, any> {
  const c = structuredClone(container(p))
  delete c.readinessProbe
  delete c.ports
  c.name = 'prepare'
  change(c)
  return c
}

function kubectl(args: string[], input?: string) {
  const r = spawnSync('kubectl', args, { encoding: 'utf-8', input, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status ?? 1, out: `${r.stdout}${r.stderr}` }
}
function must(r: { status: number; out: string }) {
  if (r.status !== 0) throw new Error(r.out)
  return r.out
}
const create = (body: unknown) => kubectl(['create', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(body))

describe.skipIf(!K8S)('on a real API server', () => {
  /** A pod stored for real (never started: its image does not exist), to add ephemeral containers to. */
  let stored = ''
  beforeAll(async () => {
    for (const ns of [NAMESPACE, OTHER_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=true'])
    must(kubectl(['apply', '--filename', '-'], POLICY_YAML))
    must(kubectl(['apply', '--filename', '-'], SETUP_YAML))
    // The API server takes a new policy within a few seconds: wait until a pod it alone refuses is refused.
    const loose = runner(p => void (container(p).securityContext.allowPrivilegeEscalation = true))
    for (let i = 0; i < 60; i++) {
      if (create(loose).out.includes(`ValidatingAdmissionPolicy '${POLICY}'`)) break
      if (i === 59) throw new Error('the policy never took effect')
      await Bun.sleep(1000)
    }
    const g = gatewayPodManifest(request(), SETTINGS, EGRESS) as unknown as Pod
    stored = g.metadata.name as string
    must(kubectl(['create', '--filename', '-', '--output', 'name'], JSON.stringify(g)))
  }, 180_000)

  afterAll(() => {
    for (const ns of [NAMESPACE, OTHER_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'validatingadmissionpolicybinding', POLICY, '--ignore-not-found'])
    kubectl(['delete', 'validatingadmissionpolicy', POLICY, '--ignore-not-found'])
    kubectl(['delete', 'runtimeclass', RUNTIME_CLASS, '--ignore-not-found'])
  })

  const admitted = (r: { status: number; out: string }) => expect({ status: r.status, out: r.status === 0 ? '' : r.out.trim() }).toEqual({ status: 0, out: '' })
  /** Refused by this policy (403, the binding's "invalid"), with the rule's message. */
  const refused = (r: { status: number; out: string }, why: string) => {
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('Error from server (Forbidden)')
    expect(r.out).toContain(`ValidatingAdmissionPolicy '${POLICY}' with binding '${POLICY}' denied request: ${PREFIX}${why}`)
  }

  test('the API server type-checks every expression of the policy', async () => {
    const read = () => JSON.parse(kubectl(['get', 'validatingadmissionpolicy', POLICY, '--output', 'json']).out) as { metadata: { generation: number }; status?: { observedGeneration?: number; typeChecking?: unknown } }
    let policy = read()
    for (let i = 0; i < 30 && policy.status?.observedGeneration !== policy.metadata.generation; i++) {
      await Bun.sleep(1000)
      policy = read()
    }
    expect(policy.status).toEqual({ observedGeneration: policy.metadata.generation, typeChecking: {} })
  }, 60_000)

  describe("admits the binding's pods", () => {
    test('the runner, with RUN-09\'s localhost profiles; the namespace warns that "restricted" alone would refuse its procMount', () => {
      const r = create(runner())
      expect(r.status).toBe(0)
      expect(r.out).toContain('would violate PodSecurity "restricted:latest"')
      expect(r.out).toContain('procMount')
    })
    test('the runner, with the runtime default profiles', () => expect(create(runner(undefined, { nodeProfiles: 'runtime-default' })).status).toBe(0))
    test('its egress gateway', () => admitted(create(gatewayPodManifest(request(), SETTINGS, EGRESS))))
    test('a container that adds NET_BIND_SERVICE, the one capability "restricted" allows', () =>
      expect(create(runner(p => void (container(p).securityContext.capabilities.add = ['NET_BIND_SERVICE']))).status).toBe(0))
  })

  describe('refuses each "restricted" rule broken alone, where "baseline" would admit it', () => {
    test('a volume of another type (nfs)', () =>
      refused(create(runner(p => void p.spec.volumes.push({ name: 'shared', nfs: { server: 'nfs.invalid', path: '/x' } }))), 'a volume is of a restricted type'))
    test('allowPrivilegeEscalation true', () => refused(create(runner(p => void (container(p).securityContext.allowPrivilegeEscalation = true))), 'every container sets allowPrivilegeEscalation to false'))
    test('allowPrivilegeEscalation left out', () => refused(create(runner(p => void delete container(p).securityContext.allowPrivilegeEscalation)), 'every container sets allowPrivilegeEscalation to false'))
    test('runAsNonRoot false on the container', () => refused(create(runner(p => void (container(p).securityContext.runAsNonRoot = false))), 'runAsNonRoot is true'))
    test('runAsNonRoot false on the pod', () =>
      refused(create(runner(p => void ((p.spec.securityContext.runAsNonRoot = false), delete container(p).securityContext.runAsNonRoot))), 'runAsNonRoot is true'))
    test('runAsNonRoot set nowhere', () =>
      refused(create(runner(p => void (delete p.spec.securityContext.runAsNonRoot, delete container(p).securityContext.runAsNonRoot))), 'runAsNonRoot is true'))
    test('runAsUser 0 on the container', () => refused(create(runner(p => void (container(p).securityContext.runAsUser = 0))), 'runAsUser is never 0'))
    test('runAsUser 0 on the pod', () =>
      refused(create(runner(p => void ((p.spec.securityContext.runAsUser = 0), delete container(p).securityContext.runAsUser))), 'runAsUser is never 0'))
    test('no seccomp profile anywhere', () =>
      refused(create(runner(p => void (delete p.spec.securityContext.seccompProfile, delete container(p).securityContext.seccompProfile))), 'the seccomp profile is RuntimeDefault or Localhost'))
    test('capabilities not all dropped', () => refused(create(runner(p => void (container(p).securityContext.capabilities.drop = ['NET_RAW']))), 'every container drops ALL capabilities'))
    test('a capability added that "baseline" allows (CHOWN)', () =>
      refused(create(runner(p => void (container(p).securityContext.capabilities.add = ['CHOWN']))), 'every container drops ALL capabilities'))
    test('in an init container', () =>
      refused(create(runner(p => void (p.spec.initContainers = [initFrom(p, c => void (c.securityContext.allowPrivilegeEscalation = true))]))), 'every container sets allowPrivilegeEscalation to false'))
    test('in an init container that leaves the pod-level settings to the pod but drops nothing', () =>
      refused(create(runner(p => void (p.spec.initContainers = [initFrom(p, c => void delete c.securityContext.capabilities)]))), 'every container drops ALL capabilities'))
  })

  describe('refuses what "baseline" refuses too', () => {
    test('an Unconfined seccomp profile', () => {
      const r = create(runner(p => void (container(p).securityContext.seccompProfile = { type: 'Unconfined' })))
      expect(r.status).not.toBe(0)
      expect(r.out).toContain('violates PodSecurity')
    })
    test('procMount Unmasked in a pod that shares the host\'s user namespace', () => {
      const r = create(runner(p => void delete p.spec.hostUsers))
      expect(r.status).not.toBe(0)
      expect(r.out).toContain('procMount')
    })
  })

  describe('ephemeral containers', () => {
    const add = (c: Record<string, any>) =>
      kubectl(['patch', 'pod', stored, '--namespace', NAMESPACE, '--subresource', 'ephemeralcontainers', '--type', 'json', '--patch', JSON.stringify([{ op: 'add', path: '/spec/ephemeralContainers', value: [c] }]), '--dry-run=server', '--output', 'name'])
    const debug = (sc: Record<string, unknown>) => ({ name: 'debug', image: 'registry.stub.invalid/debug@sha256:' + 'cd'.repeat(32), securityContext: sc })
    const STRICT = { runAsNonRoot: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } }
    test('admits one that keeps the rules', () => admitted(add(debug(STRICT))))
    test('refuses one that drops nothing', () => refused(add(debug({ ...STRICT, capabilities: {} })), 'every container drops ALL capabilities'))
    test('refuses one that may escalate', () => refused(add(debug({ ...STRICT, allowPrivilegeEscalation: true })), 'every container sets allowPrivilegeEscalation to false'))
  })

  test('leaves the pods of other namespaces alone', () =>
    admitted(create(runner(p => void ((p.metadata.namespace = OTHER_NAMESPACE), (container(p).securityContext.allowPrivilegeEscalation = true))))))
})

// ── The guest kernel's policy, on a real API server (#437) ───────────────────

const GUEST_NAMESPACE = 'nexgile-runner-pod-security-guest'
const GUEST_POLICY = 'nexgile-runner-pod-security-guest'
const GUEST_REPOSITORY = 'registry.stub.invalid/nexgile-test/cloud-runner'
const GUEST_POLICY_YAML = render(guestTemplateOf('aws'), { policy: GUEST_POLICY, namespace: GUEST_NAMESPACE, runtime_class: RUNTIME_CLASS, image_repository: GUEST_REPOSITORY })
const GUEST_SETUP_YAML = `
apiVersion: v1
kind: Namespace
metadata:
  name: ${GUEST_NAMESPACE}
  # pod-security.tf's labels with runtime.guest_user_namespaces
  labels:
    pod-security.kubernetes.io/enforce: privileged
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/audit: restricted
---
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata: { name: ${RUNTIME_CLASS} }
handler: runc
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: { name: ${GUEST_POLICY} }
spec: { policyName: ${GUEST_POLICY}, validationActions: [Deny] }
`
const GUEST_SETTINGS: PodSettings = { ...SETTINGS, namespace: GUEST_NAMESPACE, userNamespaces: false, nodeProfiles: 'runtime-default', guestUserNamespaces: true }

/** The binding's runner pod with the guest kernel's init container, changed as a case asks. */
function guestRunner(change?: (p: Pod) => void): Pod {
  const p = podManifest(request(), GUEST_SETTINGS) as unknown as Pod
  change?.(p)
  return p
}
const guestInit = (p: Pod) => p.spec.initContainers[0] as Record<string, any>

/**
 * Each pin of the init container, and each rule the namespace's level no longer keeps, broken on its own: the name of
 * the case, the change, and how the refusal's message starts. Exported for a run against a cluster that is not a
 * throwaway one, where nothing is deleted afterwards.
 */
export const GUEST_REFUSALS: Array<[string, (p: Pod) => void, string]> = [
  ['another command', p => void (guestInit(p).command = ['sh', '-c', 'mount -t proc proc /run/nexgile-guest/proc; cat /dev/kmsg']), 'no container is privileged but'],
  ['arguments', p => void (guestInit(p).args = ['-x']), 'no container is privileged but'],
  ['an environment', p => void (guestInit(p).env = [{ name: 'A', value: 'b' }]), 'no container is privileged but'],
  ['another name', p => void (guestInit(p).name = 'prepare'), 'no container is privileged but'],
  ['another image', p => void (guestInit(p).image = `registry.stub.invalid/other/tool@sha256:${'cd'.repeat(32)}`), 'no container is privileged but'],
  ["the runner's image from another repository", p => void (guestInit(p).image = container(p).image = `registry.stub.invalid/other/cloud-runner@sha256:${'ab'.repeat(32)}`), 'no container is privileged but'],
  ['a writable root', p => void (guestInit(p).securityContext.readOnlyRootFilesystem = false), 'no container is privileged but'],
  ['an added capability list', p => void (guestInit(p).securityContext.capabilities = { add: ['SYS_ADMIN'] }), 'no container is privileged but'],
  ['a second mount', p => void guestInit(p).volumeMounts.push({ name: 'data', mountPath: '/data' }), 'no container is privileged but'],
  ['a sub-path of its mount', p => void (guestInit(p).volumeMounts[0].subPath = 'x'), 'no container is privileged but'],
  ['a restart policy (a sidecar)', p => void (guestInit(p).restartPolicy = 'Always'), 'no container is privileged but'],
  ['a shared volume that is not in memory', p => void delete p.spec.volumes.find((v: { name: string }) => v.name === 'guest-proc').emptyDir.medium, 'no container is privileged but'],
  ['a second init container', p => void p.spec.initContainers.push({ ...structuredClone(guestInit(p)), name: 'guest-kernel-2' }), 'no container is privileged but'],
  ['another runtime class', p => void (p.spec.runtimeClassName = 'runc'), 'no container is privileged but'],
  ['no runtime class', p => void delete p.spec.runtimeClassName, 'no container is privileged but'],
  ["a privileged runner container", p => void Object.assign(container(p).securityContext, { privileged: true, allowPrivilegeEscalation: true }), 'no container is privileged but'],
  ['no init container, and the runner still Unconfined', p => void delete p.spec.initContainers, 'the seccomp profile is RuntimeDefault or Localhost'],
  ['Unconfined at the pod level', p => void (p.spec.securityContext.seccompProfile = { type: 'Unconfined' }), 'the seccomp profile is RuntimeDefault or Localhost'],
  ['a second container that is Unconfined', p => void p.spec.containers.push({ ...structuredClone(container(p)), name: 'side', ports: [], readinessProbe: undefined }), 'the seccomp profile is RuntimeDefault or Localhost'],
  ['allowPrivilegeEscalation true on the runner', p => void (container(p).securityContext.allowPrivilegeEscalation = true), 'every container sets allowPrivilegeEscalation to false'],
  ['the runner as root', p => void Object.assign(container(p).securityContext, { runAsUser: 0, runAsNonRoot: false }), 'runAsNonRoot is true'],
  ['runAsUser 0 on the pod', p => void ((p.spec.securityContext.runAsUser = 0), delete container(p).securityContext.runAsUser), 'runAsUser is never 0'],
  ['capabilities not all dropped', p => void (container(p).securityContext.capabilities.drop = ['NET_RAW']), 'every container drops ALL capabilities'],
  ['a capability added (SYS_ADMIN)', p => void (container(p).securityContext.capabilities.add = ['SYS_ADMIN']), 'every container drops ALL capabilities'],
  ['a volume of another type (hostPath)', p => void p.spec.volumes.push({ name: 'host', hostPath: { path: '/' } }), 'a volume is of a restricted type'],
  ['the host network', p => void (p.spec.hostNetwork = true), 'the pod shares no host namespace'],
  ['the host PID namespace', p => void (p.spec.hostPID = true), 'the pod shares no host namespace'],
  ['the host IPC namespace', p => void (p.spec.hostIPC = true), 'the pod shares no host namespace'],
  ['a host port', p => void (container(p).ports[0].hostPort = 9100), 'no container takes a host port'],
  ['a probe that names a host', p => void (container(p).readinessProbe.httpGet.host = '169.254.169.254'), 'no probe or lifecycle hook names a host'],
  ['a lifecycle hook that names a host', p => void (container(p).lifecycle = { preStop: { tcpSocket: { host: '10.0.0.1', port: 80 } } }), 'no probe or lifecycle hook names a host'],
  ['an Unconfined AppArmor profile', p => void (container(p).securityContext.appArmorProfile = { type: 'Unconfined' }), 'the AppArmor profile is RuntimeDefault or Localhost'],
  ['an SELinux type that is not a container type', p => void (p.spec.securityContext.seLinuxOptions = { type: 'spc_t' }), 'the SELinux type is a container type'],
  ['an SELinux user', p => void (container(p).securityContext.seLinuxOptions = { user: 'system_u' }), 'the SELinux type is a container type'],
  ['a sysctl', p => void (p.spec.securityContext.sysctls = [{ name: 'kernel.shm_rmid_forced', value: '1' }]), 'the pod sets no sysctl'],
]

describe.skipIf(!K8S)("the guest kernel's policy, on a real API server", () => {
  const guestCreate = (body: unknown) => kubectl(['create', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(body))
  beforeAll(async () => {
    kubectl(['delete', 'namespace', GUEST_NAMESPACE, '--ignore-not-found', '--wait=true'])
    must(kubectl(['apply', '--filename', '-'], GUEST_POLICY_YAML))
    must(kubectl(['apply', '--filename', '-'], GUEST_SETUP_YAML))
    // wait until a pod this policy alone refuses is refused
    const loose = guestRunner(p => void (container(p).securityContext.allowPrivilegeEscalation = true))
    for (let i = 0; i < 60; i++) {
      if (guestCreate(loose).out.includes(`ValidatingAdmissionPolicy '${GUEST_POLICY}'`)) break
      if (i === 59) throw new Error('the policy never took effect')
      await Bun.sleep(1000)
    }
  }, 180_000)

  afterAll(() => {
    kubectl(['delete', 'namespace', GUEST_NAMESPACE, '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'validatingadmissionpolicybinding', GUEST_POLICY, '--ignore-not-found'])
    kubectl(['delete', 'validatingadmissionpolicy', GUEST_POLICY, '--ignore-not-found'])
    kubectl(['delete', 'runtimeclass', RUNTIME_CLASS, '--ignore-not-found'])
  })

  test('the API server type-checks every expression of the policy', async () => {
    const read = () => JSON.parse(kubectl(['get', 'validatingadmissionpolicy', GUEST_POLICY, '--output', 'json']).out) as { metadata: { generation: number }; status?: { observedGeneration?: number; typeChecking?: unknown } }
    let policy = read()
    for (let i = 0; i < 30 && policy.status?.observedGeneration !== policy.metadata.generation; i++) {
      await Bun.sleep(1000)
      policy = read()
    }
    expect(policy.status).toEqual({ observedGeneration: policy.metadata.generation, typeChecking: {} })
  }, 60_000)

  test("admits the binding's runner with the guest kernel's init container, and its egress gateway", () => {
    expect(guestCreate(guestRunner()).status).toBe(0)
    expect(guestCreate(gatewayPodManifest(request(), GUEST_SETTINGS, EGRESS)).status).toBe(0)
  }, 30_000)

  test('admits the runner without the init container when it keeps a seccomp profile', () => {
    expect(guestCreate(podManifest(request(), { ...GUEST_SETTINGS, guestUserNamespaces: false })).status).toBe(0)
  })

  for (const [what, change, why] of GUEST_REFUSALS) {
    test(`refuses ${what}`, () => {
      const r = guestCreate(guestRunner(change))
      expect(r.status).not.toBe(0)
      expect(r.out).toContain('Error from server (Forbidden)')
      expect(r.out).toContain(`ValidatingAdmissionPolicy '${GUEST_POLICY}' with binding '${GUEST_POLICY}' denied request: ${PREFIX}${why}`)
    })
  }
})
