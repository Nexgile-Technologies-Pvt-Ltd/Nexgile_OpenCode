/**
 * OPS-17 on Oracle Cloud (decided on #570): OKE's nodes pull the runner image with a pull secret made from a
 * dedicated user's auth token (infra/tofu/modules/runner-hosts/oci/image-pulls.tf). The runners' namespace's default
 * service account names it, so the API server adds it to every runner and egress gateway pod, and the admission
 * policy in image-pull-policy.yaml.tftpl keeps it out of platform-api's reach: platform-api's Role writes and deletes
 * Secrets in that namespace and creates pods there, and RBAC cannot narrow either by name.
 *
 * Always: the template renders to a ValidatingAdmissionPolicy that fails closed, judges platform-api's service
 * account alone and refuses each case with a message; with OpenTofu installed, the rendering here is the one
 * `templatefile` makes, with the values image-pulls.tf passes.
 *
 * With NEXGILE_K8S_TESTS=1 and kubectl pointing at a throwaway cluster (Kubernetes 1.30 or later): the policy, its
 * binding, the default service account as image-pulls.tf makes it and platform-access.tf's Role are applied, and the
 * pods apps/platform-api's kubernetes binding creates (podManifest, gatewayPodManifest) and changed copies of them are
 * sent as platform-api's service account (impersonated) with --dry-run=server, so admission runs and nothing changes.
 * Without NEXGILE_K8S_TESTS those cases are skipped with the reason printed.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as egressModule from '../../infra/runner/security/docker-egress.ts'
import { gatewayPodManifest, podManifest, type PodSettings } from '../../apps/platform-api/src/modules/runners/providers/kubernetes-host.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from '../../apps/platform-api/src/modules/runners/providers/hosted-security.ts'
import { sandboxNameOf, secretNameOf, tlsSecretNameOf, volumeNameOf } from '../../apps/platform-api/src/modules/runners/providers/hosted.ts'
import type { HostSandboxRequest } from '../../apps/platform-api/src/modules/runners/providers/runner-host.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const OCI = join(ROOT, 'infra', 'tofu', 'modules', 'runner-hosts', 'oci')
const TEMPLATE = readFileSync(join(OCI, 'image-pull-policy.yaml.tftpl'), 'utf-8')
const IMAGE_PULLS_TF = readFileSync(join(OCI, 'image-pulls.tf'), 'utf-8')

const NAMESPACE = 'nexgile-runners'
const PLATFORM_NAMESPACE = 'nexgile-platform-api'
const PLATFORM_USER = `system:serviceaccount:${PLATFORM_NAMESPACE}:platform-api`
const POLICY = 'nexgile-image-pull-secret'
const SECRET = 'nexgile-image-pull'
const RUNTIME_CLASS = 'nexgile-runner'
const VARS = { policy: POLICY, user: PLATFORM_USER, namespace: NAMESPACE, secret: SECRET }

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
const POLICY_YAML = render(TEMPLATE, VARS)

type Policy = {
  kind: string
  metadata: { name: string }
  spec: {
    failurePolicy: string
    matchConstraints: { namespaceSelector: { matchLabels: Record<string, string> }; resourceRules: { resources: string[]; operations: string[] }[] }
    matchConditions: { expression: string }[]
    validations: { expression: string; message?: string; reason?: string }[]
  }
}

const tofu = spawnSync('tofu', ['version'], { encoding: 'utf-8' })

describe("runner-hosts/oci's image-pull-policy.yaml.tftpl renders", () => {
  const policy = Bun.YAML.parse(POLICY_YAML) as Policy

  test("to a ValidatingAdmissionPolicy that fails closed and judges platform-api's service account alone, in the runners' namespace", () => {
    expect(policy.kind).toBe('ValidatingAdmissionPolicy')
    expect(policy.metadata.name).toBe(POLICY)
    expect(policy.spec.failurePolicy).toBe('Fail')
    expect(policy.spec.matchConditions.map(c => c.expression)).toEqual([`request.userInfo.username == '${PLATFORM_USER}'`])
    expect(policy.spec.matchConstraints.namespaceSelector).toEqual({ matchLabels: { 'kubernetes.io/metadata.name': NAMESPACE } })
    expect(policy.spec.matchConstraints.resourceRules.map(r => [r.resources, r.operations])).toEqual([
      [['secrets'], ['CREATE', 'UPDATE', 'DELETE']],
      [['pods'], ['CREATE', 'UPDATE']],
    ])
  })

  test('with a message naming the secret on every rule, refused as Forbidden', () => {
    expect(policy.spec.validations).toHaveLength(3)
    for (const v of policy.spec.validations) expect({ message: v.message?.includes(SECRET), reason: v.reason }).toEqual({ message: true, reason: 'Forbidden' })
  })

  test('with the values image-pulls.tf passes', () => {
    expect(IMAGE_PULLS_TF).toContain(`policy    = "${POLICY}"`)
    expect(IMAGE_PULLS_TF).toContain('user      = "system:serviceaccount:${local.platform_namespace}:${local.platform_service_account}"')
    expect(IMAGE_PULLS_TF).toContain('namespace = kubernetes_namespace_v1.runners.metadata[0].name')
    expect(IMAGE_PULLS_TF).toContain('secret    = local.image_pull.secret')
    expect(IMAGE_PULLS_TF).toContain(`secret = "${SECRET}"`)
    expect(IMAGE_PULLS_TF).toContain(`policyName        = "${POLICY}"`)
  })

  test.skipIf(tofu.status !== 0)("exactly as OpenTofu's templatefile renders it", () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-image-pull-policy-'))
    try {
      writeFileSync(join(dir, 't.tftpl'), TEMPLATE)
      const expr = `templatefile("t.tftpl", { ${Object.entries(VARS).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} })`
      const r = spawnSync('tofu', ['console'], { cwd: dir, input: `jsonencode(${expr})\n`, encoding: 'utf-8', env: { ...process.env, TF_IN_AUTOMATION: '1' } })
      expect(r.status).toBe(0)
      expect(JSON.parse(JSON.parse(r.stdout.trim()))).toBe(POLICY_YAML)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── On a real API server ─────────────────────────────────────────────────────

const K8S = process.env.NEXGILE_K8S_TESTS === '1'
if (!K8S) console.log('runner-image-pull-policy: the cases on a real API server are skipped (set NEXGILE_K8S_TESTS=1 with kubectl pointing at a throwaway cluster)')

type Who = 'platform-api' | 'admin'
function kubectl(args: string[], input?: string, who: Who = 'admin') {
  const as = who === 'platform-api' ? ['--as', PLATFORM_USER] : []
  const r = spawnSync('kubectl', [...as, ...args], { encoding: 'utf-8', input, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status ?? 1, out: `${r.stdout}${r.stderr}` }
}
function must(r: { status: number; out: string }) {
  if (r.status !== 0) throw new Error(r.out)
  return r.out
}

/** platform-access.tf's Role in the runners' namespace and its binding, the policy's binding, the default service account as image-pulls.tf makes it, and the RuntimeClass pods name. */
const SETUP_YAML = `
apiVersion: v1
kind: ServiceAccount
metadata: { name: platform-api, namespace: ${PLATFORM_NAMESPACE} }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { name: nexgile-runner-provider, namespace: ${NAMESPACE} }
rules:
  - { apiGroups: [""], resources: [pods, configmaps], verbs: [get, list, create, delete] }
  - { apiGroups: [""], resources: [services], verbs: [get, create, delete] }
  - { apiGroups: [networking.k8s.io], resources: [networkpolicies], verbs: [get, create, update] }
  - { apiGroups: [""], resources: [secrets], verbs: [create, update, delete] }
  - { apiGroups: [""], resources: [persistentvolumeclaims], verbs: [get, create, delete] }
  - { apiGroups: [snapshot.storage.k8s.io], resources: [volumesnapshots], verbs: [get, list, create, delete] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: nexgile-runner-provider, namespace: ${NAMESPACE} }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: Role, name: nexgile-runner-provider }
subjects: [{ kind: ServiceAccount, name: platform-api, namespace: ${PLATFORM_NAMESPACE} }]
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: { name: ${POLICY} }
spec: { policyName: ${POLICY}, validationActions: [Deny] }
---
apiVersion: v1
kind: ServiceAccount
metadata: { name: default, namespace: ${NAMESPACE} }
automountServiceAccountToken: false
imagePullSecrets: [{ name: ${SECRET} }]
---
apiVersion: node.k8s.io/v1
kind: RuntimeClass
metadata: { name: ${RUNTIME_CLASS} }
handler: kata-qemu-runtime-rs
`

/** What a person writes (a stand-in token: the policy reads no value). */
const pullSecret = (token: string) => ({
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'kubernetes.io/dockerconfigjson',
  metadata: { name: SECRET, namespace: NAMESPACE },
  stringData: { '.dockerconfigjson': JSON.stringify({ auths: { 'iad.ocir.io': { username: 'ns/nexgile-staging-image-pull', password: token, auth: btoa(`ns/nexgile-staging-image-pull:${token}`) } } }) },
})

const security = podSecurityFromProfile(JSON.parse(readFileSync(join(ROOT, 'infra', 'runner', 'security', 'profile.json'), 'utf-8')) as RunnerProfileShape)
const SETTINGS: PodSettings = { namespace: NAMESPACE, service: 'nexgile-runners', clusterDomain: 'cluster.local', userNamespaces: false, nodeProfiles: 'runtime-default', hostPool: { key: 'nexgile.com/host-pool', value: 'runners' }, terminationGraceSeconds: 30 }

function sandboxRequest(): HostSandboxRequest {
  const id = { ws: Bun.randomUUIDv7(), instance: Bun.randomUUIDv7(), org: Bun.randomUUIDv7() }
  const name = sandboxNameOf(id.instance)
  return {
    name,
    image: `iad.ocir.io/axaxnpcrorw5/nexgile-staging/cloud-runner@sha256:${'ab'.repeat(32)}`,
    runtimeClass: RUNTIME_CLASS,
    resources: { cpus: 1, memoryMiB: 2048, pids: 1024, ephemeralGiB: 1 },
    env: { NEXGILE_ENV: 'test', TZ: 'UTC', NEXGILE_RPC_TLS_CA: '/run/nexgile-bootstrap/rpc-ca.crt', NEXGILE_WORKSPACE_ID: id.ws },
    labels: { 'nexgile.managed': '1', 'nexgile.org': id.org, 'nexgile.workspace': id.ws, 'nexgile.instance': id.instance },
    dnsName: `${name}.nexgile-runners.${NAMESPACE}.svc.cluster.local`,
    ports: { rpc: 9100, health: 9101 },
    volume: { name: volumeNameOf(id.ws), mountPath: '/data' },
    secrets: { names: [secretNameOf(id.instance), tlsSecretNameOf(id.instance)], mountPath: '/run/nexgile-bootstrap' },
    security,
  }
}

type Pod = { metadata: { name: string }; spec: Record<string, any> }
const runnerPod = () => podManifest(sandboxRequest(), SETTINGS) as Pod
const gatewayPod = () => gatewayPodManifest(sandboxRequest(), SETTINGS, { module: egressModule }) as Pod
const change = (pod: Pod, edit: (spec: Record<string, any>) => void): Pod => {
  const copy = structuredClone(pod)
  edit(copy.spec)
  return copy
}

const create = (body: unknown, who: Who = 'platform-api') => kubectl(['create', '--dry-run=server', '--filename', '-', '--output', 'json'], JSON.stringify(body), who)
const replace = (body: unknown, who: Who = 'platform-api') => kubectl(['replace', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(body), who)

describe.skipIf(!K8S)('on a real API server', () => {
  beforeAll(async () => {
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=true'])
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE]) must(kubectl(['create', 'namespace', ns]))
    // The namespace's default service account comes from the controller manager; image-pulls.tf takes it over.
    for (let i = 0; i < 30 && kubectl(['get', 'serviceaccount', 'default', '--namespace', NAMESPACE]).status !== 0; i++) await Bun.sleep(500)
    must(kubectl(['apply', '--filename', '-'], POLICY_YAML))
    must(kubectl(['apply', '--filename', '-'], SETUP_YAML))
    must(kubectl(['create', '--filename', '-'], JSON.stringify(pullSecret('stand-in-token-1'))))
    // A binding takes effect within a second or two: wait until a refused case is refused.
    for (let i = 0; i < 40 && replace(pullSecret('x')).status === 0; i++) await Bun.sleep(500)
  }, 120_000)

  afterAll(() => {
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'validatingadmissionpolicybinding', POLICY, '--ignore-not-found'])
    kubectl(['delete', 'validatingadmissionpolicy', POLICY, '--ignore-not-found'])
    kubectl(['delete', 'runtimeclass', RUNTIME_CLASS, '--ignore-not-found'])
  })

  const admitted = (r: { status: number; out: string }) => expect({ status: r.status, out: r.status === 0 ? '' : r.out.trim() }).toEqual({ status: 0, out: '' })
  const refused = (r: { status: number; out: string }, why: string) => {
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('Error from server (Forbidden)')
    expect(r.out).toContain(`ValidatingAdmissionPolicy '${POLICY}' with binding '${POLICY}' denied request`)
    expect(r.out).toContain(why)
  }

  test('the API server type-checks every expression of the policy', async () => {
    const read = () => JSON.parse(kubectl(['get', 'validatingadmissionpolicy', POLICY, '--output', 'json']).out) as { metadata: { generation: number }; status?: { observedGeneration?: number } }
    let policy = read()
    for (let i = 0; i < 30 && policy.status?.observedGeneration !== policy.metadata.generation; i++) {
      await Bun.sleep(1000)
      policy = read()
    }
    expect(policy.status).toEqual({ observedGeneration: policy.metadata.generation, typeChecking: {} })
  }, 60_000)

  describe('the pull secret', () => {
    test('platform-api never writes, replaces or deletes it', () => {
      refused(replace(pullSecret('stand-in-token-2')), `platform-api never writes or deletes the image pull secret ${SECRET}.`)
      refused(kubectl(['delete', 'secret', SECRET, '--namespace', NAMESPACE, '--dry-run=server'], undefined, 'platform-api'), 'never writes or deletes')
      kubectl(['delete', 'secret', 'nexgile-image-pull-copy', '--namespace', NAMESPACE, '--ignore-not-found'])
      admitted(create({ ...pullSecret('t'), metadata: { name: 'nexgile-image-pull-copy', namespace: NAMESPACE } }))
    })

    test('nor reads it: its Role has no get, list or watch on Secrets', () => {
      for (const verb of ['get', 'list', 'watch']) expect(kubectl(['auth', 'can-i', verb, `secret/${SECRET}`, '--namespace', NAMESPACE], undefined, 'platform-api').out.trim().split('\n')[0]).toBe('no')
    })

    test("still writes a runner's own Secrets (the binding's bootstrap token and TLS key)", () => {
      admitted(create({ apiVersion: 'v1', kind: 'Secret', metadata: { name: secretNameOf(Bun.randomUUIDv7()), namespace: NAMESPACE }, stringData: { token: 'x' } }))
    })

    test('a person (any identity but platform-api) writes it', () => {
      expect(kubectl(['replace', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(pullSecret('stand-in-token-3'))).status).toBe(0)
    })
  })

  describe("platform-api's pods", () => {
    test('a runner pod and a gateway pod, as the binding makes them, are admitted and get the pull secret from the default service account, still with no token', () => {
      for (const pod of [runnerPod(), gatewayPod()]) {
        const r = create(pod)
        expect({ status: r.status, out: r.status === 0 ? '' : r.out.trim() }).toEqual({ status: 0, out: '' })
        const made = JSON.parse(r.out) as Pod
        expect({ pod: made.metadata.name, pullSecrets: made.spec.imagePullSecrets, token: made.spec.automountServiceAccountToken, account: made.spec.serviceAccountName })
          .toEqual({ pod: made.metadata.name, pullSecrets: [{ name: SECRET }], token: false, account: 'default' })
        expect(JSON.stringify(made.spec.volumes ?? [])).not.toContain('kube-api-access')
      }
    })

    test('one that mounts the pull secret, as a volume or a projected source, is refused', () => {
      const why = `A pod platform-api creates mounts no volume of the image pull secret ${SECRET}.`
      refused(create(change(runnerPod(), s => s.volumes.push({ name: 'pull', secret: { secretName: SECRET } }))), why)
      refused(create(change(runnerPod(), s => s.volumes.push({ name: 'pull', projected: { sources: [{ secret: { name: SECRET } }] } }))), why)
      refused(create(change(gatewayPod(), s => (s.volumes = [...(s.volumes ?? []), { name: 'pull', secret: { secretName: SECRET } }]))), why)
      // The runner's own projected volume with the pull secret added as one more source.
      refused(create(change(runnerPod(), s => s.volumes.find((v: any) => v.projected).projected.sources.push({ secret: { name: SECRET } }))), why)
    })

    test('one that reads it into its environment, in a container or an init container, is refused', () => {
      const why = `A pod platform-api creates reads no environment variable from the image pull secret ${SECRET}.`
      refused(create(change(runnerPod(), s => s.containers[0].env.push({ name: 'X', valueFrom: { secretKeyRef: { name: SECRET, key: '.dockerconfigjson' } } }))), why)
      refused(create(change(runnerPod(), s => (s.containers[0].envFrom = [{ secretRef: { name: SECRET } }]))), why)
      refused(create(change(gatewayPod(), s => s.containers[0].env.push({ name: 'X', valueFrom: { secretKeyRef: { name: SECRET, key: '.dockerconfigjson' } } }))), why)
      refused(create(change(runnerPod(), s => (s.initContainers = [{ name: 'init', image: s.containers[0].image, securityContext: s.containers[0].securityContext, env: [{ name: 'X', valueFrom: { secretKeyRef: { name: SECRET, key: '.dockerconfigjson' } } }] }]))), why)
    })

    test("reading another Secret is not this policy's to refuse", () => {
      admitted(create(change(runnerPod(), s => s.containers[0].env.push({ name: 'X', valueFrom: { secretKeyRef: { name: 'some-other-secret', key: 'k' } } }))))
      admitted(create(change(runnerPod(), s => (s.containers[0].envFrom = [{ secretRef: { name: 'some-other-secret' } }]))))
      admitted(create(change(runnerPod(), s => s.volumes.push({ name: 'other', secret: { secretName: 'some-other-secret' } }))))
    })

    test('the same pod from any other identity is not judged here', () => {
      admitted(create(change(runnerPod(), s => s.volumes.push({ name: 'pull', secret: { secretName: SECRET } })), 'admin'))
    })
  })
})
