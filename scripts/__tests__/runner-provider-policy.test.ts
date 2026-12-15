/**
 * OPS-11 M2: the admission policy that narrows platform-api's writes where its RBAC cannot
 * (infra/tofu/modules/runner-hosts/<cloud>/runner-provider-policy.yaml.tftpl and platform-access.tf, the same files in
 * every cloud's folder: tofu-modules.test.ts checks the copies). The ClusterRole patches persistent volumes and
 * snapshot contents anywhere, and the Role creates and updates any NetworkPolicy in the runners' namespace; the
 * policy admits only what apps/platform-api's kubernetes binding writes.
 *
 * Always, for each cloud's folder: the template renders to a ValidatingAdmissionPolicy whose every rule has a
 * message, with the binding's gateway port; with OpenTofu installed, the rendering here is the one `templatefile`
 * makes.
 *
 * With NEXGILE_K8S_TESTS=1 and kubectl pointing at a throwaway cluster (kind; the policy needs Kubernetes 1.30 or
 * later): the policy, its binding and platform-access.tf's Role and ClusterRoles are applied the way runner-hosts/aws
 * applies them, and every case below is sent to the API server as platform-api's service account (impersonated),
 * with --dry-run=server so admission runs and nothing changes. A cluster without the VolumeSnapshotContent CRD gets
 * a stand-in for the run (the real one's group, version, kind, scope and status subresource; its spec unchecked),
 * removed afterwards. Without NEXGILE_K8S_TESTS those cases are skipped with the reason printed.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as egressModule from '../../infra/runner/security/docker-egress.ts'
import { egressPolicyManifest, type KubernetesEgress } from '../../apps/platform-api/src/modules/runners/providers/kubernetes-host.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const RUNNER_HOSTS = join(ROOT, 'infra', 'tofu', 'modules', 'runner-hosts')
/** The runner-hosts folders that apply the policy (D2's clouds). */
const CLOUDS = ['aws', 'gcp', 'azure', 'oci'] as const
const templateOf = (cloud: string) => readFileSync(join(RUNNER_HOSTS, cloud, 'runner-provider-policy.yaml.tftpl'), 'utf-8')
/** runner-hosts' egress.gateway_port default in a folder's variables.tf, which must be docker-egress.ts's port (the binding's). */
const gatewayPortOf = (cloud: string) =>
  Number(readFileSync(join(RUNNER_HOSTS, cloud, 'variables.tf'), 'utf-8').match(/gateway_port\s+=\s+optional\(number, (\d+)\)/)?.[1])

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

const NAMESPACE = 'nexgile-runners'
const PLATFORM_NAMESPACE = 'nexgile-platform-api'
const PLATFORM_USER = `system:serviceaccount:${PLATFORM_NAMESPACE}:platform-api`
const POLICY = 'nexgile-runner-provider'
const RUNTIME_CLASS = 'nexgile-runner'
const GATEWAY_PORT = gatewayPortOf('aws')
const VARS = {
  policy: POLICY,
  user: PLATFORM_USER,
  namespace: NAMESPACE,
  gateway_port: String(GATEWAY_PORT),
  runner_policy: 'nexgile-runner',
  gateway_policy: 'nexgile-egress-gateway',
}
/** aws's copy, which the cases on a real API server apply (every folder's is the same). */
const POLICY_YAML = render(templateOf('aws'), VARS)
const EGRESS: KubernetesEgress = { module: egressModule }

type Policy = {
  kind: string
  metadata: { name: string }
  spec: {
    failurePolicy: string
    matchConditions: { expression: string }[]
    variables: { name: string; expression: string }[]
    validations: { expression: string; message?: string; reason?: string }[]
  }
}

const tofu = spawnSync('tofu', ['version'], { encoding: 'utf-8' })

for (const cloud of CLOUDS) {
  describe(`runner-hosts/${cloud}'s runner-provider-policy.yaml.tftpl renders`, () => {
    const template = templateOf(cloud)
    const gatewayPort = gatewayPortOf(cloud)
    const vars = { ...VARS, gateway_port: String(gatewayPort) }
    const yaml = render(template, vars)
    const policy = Bun.YAML.parse(yaml) as Policy

    test("to a ValidatingAdmissionPolicy that fails closed and judges platform-api's service account alone", () => {
      expect(policy.kind).toBe('ValidatingAdmissionPolicy')
      expect(policy.metadata.name).toBe(POLICY)
      expect(policy.spec.failurePolicy).toBe('Fail')
      expect(policy.spec.matchConditions.map(c => c.expression)).toEqual([`request.userInfo.username == '${PLATFORM_USER}'`])
    })

    test('with a message on every rule, refused as Forbidden', () => {
      expect(policy.spec.validations.length).toBeGreaterThan(5)
      for (const v of policy.spec.validations) expect({ message: Boolean(v.message), reason: v.reason }).toEqual({ message: true, reason: 'Forbidden' })
    })

    test("with the binding's gateway port", () => {
      expect(gatewayPort).toBe(egressModule.GATEWAY_PORT)
      expect(policy.spec.variables.find(v => v.name === 'egressSpec')!.expression).toContain(`'port': dyn(${egressModule.GATEWAY_PORT})`)
    })

    test.skipIf(tofu.status !== 0)("exactly as OpenTofu's templatefile renders it", () => {
      const dir = mkdtempSync(join(tmpdir(), 'runner-provider-policy-'))
      try {
        writeFileSync(join(dir, 't.tftpl'), template)
        const expr = `templatefile("t.tftpl", { ${Object.entries(vars).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} })`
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
if (!K8S) console.log('runner-provider-policy: the cases on a real API server are skipped (set NEXGILE_K8S_TESTS=1 with kubectl pointing at a throwaway cluster)')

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

const OTHER_NAMESPACE = 'nexgile-runner-policy-other'
const SNAPSHOT_CRD = 'volumesnapshotcontents.snapshot.storage.k8s.io'
const uid = () => crypto.randomUUID()
const CLAIM_UID = uid()
const SNAPSHOT_UID = uid()

/** platform-access.tf's Role, ClusterRoles and bindings, and the policy's binding, as runner-hosts/aws creates them. */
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
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: { name: nexgile-runner-volume-reclaim }
rules:
  - { apiGroups: [""], resources: [persistentvolumes], verbs: [get, patch] }
  - { apiGroups: [snapshot.storage.k8s.io], resources: [volumesnapshotcontents], verbs: [get, patch] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: { name: nexgile-runner-volume-reclaim }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: nexgile-runner-volume-reclaim }
subjects: [{ kind: ServiceAccount, name: platform-api, namespace: ${PLATFORM_NAMESPACE} }]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: { name: nexgile-runner-runtime-class }
rules:
  - { apiGroups: [node.k8s.io], resources: [runtimeclasses], resourceNames: [${RUNTIME_CLASS}], verbs: [get] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: { name: nexgile-runner-runtime-class }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: nexgile-runner-runtime-class }
subjects: [{ kind: ServiceAccount, name: platform-api, namespace: ${PLATFORM_NAMESPACE} }]
---
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: { name: ${POLICY} }
spec: { policyName: ${POLICY}, validationActions: [Deny] }
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: nexgile-runner, namespace: ${NAMESPACE} }
spec: { podSelector: { matchLabels: { app.kubernetes.io/name: nexgile-runner } }, policyTypes: [Ingress, Egress] }
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: nexgile-egress-gateway, namespace: ${NAMESPACE} }
spec: { podSelector: { matchLabels: { app.kubernetes.io/name: nexgile-egress-gateway } }, policyTypes: [Ingress, Egress] }
`

/** The real CRD's identity, for a cluster without the snapshot controller's CRDs. */
const SNAPSHOT_CRD_STAND_IN = `
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: ${SNAPSHOT_CRD}
  # A *.k8s.io group needs this annotation; "unapproved" says the stand-in is not the reviewed API.
  annotations: { api-approved.kubernetes.io: "unapproved, a test stand-in for the snapshot controller's CRD" }
spec:
  group: snapshot.storage.k8s.io
  scope: Cluster
  names: { kind: VolumeSnapshotContent, listKind: VolumeSnapshotContentList, plural: volumesnapshotcontents, singular: volumesnapshotcontent, shortNames: [vsc, vscs] }
  versions:
    - name: v1
      served: true
      storage: true
      subresources: { status: {} }
      schema:
        openAPIV3Schema:
          type: object
          required: [spec]
          properties:
            spec: { type: object, x-kubernetes-preserve-unknown-fields: true }
            status: { type: object, x-kubernetes-preserve-unknown-fields: true }
`

/** A retained persistent volume bound (claimRef) to a claim in `namespace`, or to none. */
function pv(name: string, namespace: string | null) {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolume',
    metadata: { name, labels: { 'nexgile.com/runner-policy-test': 'true' } },
    spec: {
      capacity: { storage: '1Gi' },
      accessModes: ['ReadWriteOncePod'],
      persistentVolumeReclaimPolicy: 'Retain',
      storageClassName: 'nexgile-runner-volumes',
      hostPath: { path: `/tmp/${name}` },
      ...(namespace ? { claimRef: { apiVersion: 'v1', kind: 'PersistentVolumeClaim', namespace, name: 'ws-a', uid: CLAIM_UID } } : {}),
    },
  }
}
function content(name: string, namespace: string) {
  return {
    apiVersion: 'snapshot.storage.k8s.io/v1',
    kind: 'VolumeSnapshotContent',
    metadata: { name, labels: { 'nexgile.com/runner-policy-test': 'true' } },
    spec: {
      deletionPolicy: 'Retain',
      driver: 'ebs.csi.eks.amazonaws.com',
      source: { snapshotHandle: `snap-${name}` },
      volumeSnapshotClassName: 'nexgile-runner-volumes',
      volumeSnapshotRef: { apiVersion: 'snapshot.storage.k8s.io/v1', kind: 'VolumeSnapshot', namespace, name: 'snap-a', uid: SNAPSHOT_UID },
    },
  }
}

type Op = { op: string; path: string; value?: unknown }
/** The binding's own patch (patchToDelete): set the policy to Delete while the reference still holds the uid. */
const toDelete = (refPath: string, refUid: string, field: string): Op[] => [
  { op: 'test', path: refPath, value: refUid },
  { op: 'replace', path: field, value: 'Delete' },
]
const PV_DELETE = toDelete('/spec/claimRef/uid', CLAIM_UID, '/spec/persistentVolumeReclaimPolicy')
const VSC_DELETE = toDelete('/spec/volumeSnapshotRef/uid', SNAPSHOT_UID, '/spec/deletionPolicy')

function patch(resource: string, name: string, ops: Op[], who: Who = 'platform-api') {
  return kubectl(['patch', resource, name, '--type', 'json', '--patch', JSON.stringify(ops), '--dry-run=server', '--output', 'name'], undefined, who)
}

type NetworkPolicy = ReturnType<typeof egressPolicyManifest>
/** The binding's own NetworkPolicy for a claim (kubernetes-host.ts), changed as a case asks. */
function egressPolicy(claim: string, change?: (p: NetworkPolicy) => void, ownerUid = CLAIM_UID): NetworkPolicy {
  const p = egressPolicyManifest(claim, { namespace: NAMESPACE }, EGRESS, { name: claim, uid: ownerUid })
  change?.(p)
  return p
}
const create = (body: unknown, who: Who = 'platform-api') => kubectl(['create', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(body), who)
const replace = (body: unknown, who: Who = 'platform-api') => kubectl(['replace', '--dry-run=server', '--filename', '-', '--output', 'name'], JSON.stringify(body), who)

describe.skipIf(!K8S)('on a real API server', () => {
  let ownCrd = false
  /** The uid of a real claim ws-b: a policy written for real must have its owner, or the garbage collector removes it. */
  let claimB = ''
  beforeAll(async () => {
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE, OTHER_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=true'])
    kubectl(['delete', 'persistentvolumes', '--selector', 'nexgile.com/runner-policy-test=true', '--ignore-not-found', '--wait=true'])
    if (kubectl(['get', 'crd', SNAPSHOT_CRD]).status !== 0) {
      must(kubectl(['apply', '--filename', '-'], SNAPSHOT_CRD_STAND_IN))
      must(kubectl(['wait', '--for=condition=Established', `crd/${SNAPSHOT_CRD}`, '--timeout=60s']))
      ownCrd = true
    }
    kubectl(['delete', 'volumesnapshotcontents', '--selector', 'nexgile.com/runner-policy-test=true', '--ignore-not-found', '--wait=true'])
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE, OTHER_NAMESPACE]) must(kubectl(['create', 'namespace', ns]))
    must(kubectl(['apply', '--filename', '-'], POLICY_YAML))
    must(kubectl(['apply', '--filename', '-'], SETUP_YAML))
    for (const o of [pv('nexgile-policy-pv-runners', NAMESPACE), pv('nexgile-policy-pv-other', OTHER_NAMESPACE), pv('nexgile-policy-pv-free', null)]) must(kubectl(['create', '--filename', '-'], JSON.stringify(o)))
    for (const o of [content('nexgile-policy-vsc-runners', NAMESPACE), content('nexgile-policy-vsc-other', OTHER_NAMESPACE)]) must(kubectl(['create', '--filename', '-'], JSON.stringify(o)))
    const claim = { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'ws-b', namespace: NAMESPACE }, spec: { accessModes: ['ReadWriteOncePod'], resources: { requests: { storage: '1Gi' } } } }
    claimB = must(kubectl(['create', '--filename', '-', '--output', 'jsonpath={.metadata.uid}'], JSON.stringify(claim))).trim()
    // The API server takes a new policy within a few seconds: wait until an allow-all policy is refused.
    const allowAll = egressPolicy('ws-a', p => void (p.spec = { podSelector: {}, ingress: [{}] }))
    for (let i = 0; i < 60; i++) {
      if (create(allowAll).out.includes('ValidatingAdmissionPolicy')) return
      await Bun.sleep(1000)
    }
    throw new Error('the policy never took effect')
  }, 180_000)

  afterAll(() => {
    for (const ns of [NAMESPACE, PLATFORM_NAMESPACE, OTHER_NAMESPACE]) kubectl(['delete', 'namespace', ns, '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'persistentvolumes', '--selector', 'nexgile.com/runner-policy-test=true', '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'volumesnapshotcontents', '--selector', 'nexgile.com/runner-policy-test=true', '--ignore-not-found', '--wait=false'])
    kubectl(['delete', 'validatingadmissionpolicybinding', POLICY, '--ignore-not-found'])
    kubectl(['delete', 'validatingadmissionpolicy', POLICY, '--ignore-not-found'])
    for (const kind of ['clusterrolebinding', 'clusterrole']) kubectl(['delete', kind, 'nexgile-runner-volume-reclaim', 'nexgile-runner-runtime-class', 'nexgile-runner-policy-drift', '--ignore-not-found'])
    if (ownCrd) kubectl(['delete', 'crd', SNAPSHOT_CRD, '--ignore-not-found', '--wait=false'])
  })

  const admitted = (r: { status: number; out: string }) => expect({ status: r.status, out: r.status === 0 ? '' : r.out.trim() }).toEqual({ status: 0, out: '' })
  const refused = (r: { status: number; out: string }, why: string) => {
    expect(r.status).not.toBe(0)
    // 403 Forbidden, which the binding reports as unauthorized (not 422 Invalid: a failed JSON patch test).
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

  describe('persistent volumes', () => {
    const NOT_HERE = `platform-api changes only a persistent volume bound to a claim, or a snapshot content bound to a snapshot, in ${NAMESPACE}.`
    const ONLY_POLICY = "platform-api changes nothing in a persistent volume's or a snapshot content's spec but its reclaim or deletion policy"
    const NOTHING_ELSE = 'platform-api changes nothing else in a persistent volume or a snapshot content'
    test("admits the binding's patch: Delete on a volume bound to a claim in the runners' namespace", () => admitted(patch('pv', 'nexgile-policy-pv-runners', PV_DELETE)))
    test('refuses it on a volume bound to a claim in another namespace', () => refused(patch('pv', 'nexgile-policy-pv-other', PV_DELETE.slice(1)), NOT_HERE))
    test('refuses it on a volume bound to no claim', () => refused(patch('pv', 'nexgile-policy-pv-free', PV_DELETE.slice(1)), NOT_HERE))
    test("refuses re-pointing another namespace's released volume into the runners' namespace", () =>
      refused(patch('pv', 'nexgile-policy-pv-other', [{ op: 'replace', path: '/spec/claimRef/namespace', value: NAMESPACE }]), NOT_HERE))
    test('refuses re-pointing a volume to another claim in the runners\' namespace', () =>
      refused(patch('pv', 'nexgile-policy-pv-runners', [...PV_DELETE, { op: 'replace', path: '/spec/claimRef/name', value: 'ws-b' }]), ONLY_POLICY))
    test('refuses dropping the claim reference', () => refused(patch('pv', 'nexgile-policy-pv-runners', [{ op: 'remove', path: '/spec/claimRef' }, PV_DELETE[1]!]), ONLY_POLICY))
    test('refuses a reclaim policy other than Delete', () =>
      refused(patch('pv', 'nexgile-policy-pv-runners', [{ op: 'replace', path: '/spec/persistentVolumeReclaimPolicy', value: 'Recycle' }]), 'platform-api sets a reclaim policy or a deletion policy to Delete, never to anything else.'))
    test('refuses another change to the spec', () => refused(patch('pv', 'nexgile-policy-pv-runners', [...PV_DELETE, { op: 'replace', path: '/spec/capacity/storage', value: '2Gi' }]), ONLY_POLICY))
    test('refuses a label', () => refused(patch('pv', 'nexgile-policy-pv-runners', [...PV_DELETE, { op: 'add', path: '/metadata/labels/extra', value: 'x' }]), NOTHING_ELSE))
    test('refuses an owner (the garbage collector would delete the volume)', () =>
      refused(patch('pv', 'nexgile-policy-pv-runners', [...PV_DELETE, { op: 'add', path: '/metadata/ownerReferences', value: [{ apiVersion: 'v1', kind: 'ConfigMap', name: 'x', uid: uid() }] }]), NOTHING_ELSE))
    test('refuses dropping the protection finalizer', () => refused(patch('pv', 'nexgile-policy-pv-runners', [...PV_DELETE, { op: 'remove', path: '/metadata/finalizers' }]), NOTHING_ELSE))
    test('leaves other identities alone (the cluster admin re-points a volume)', () =>
      admitted(patch('pv', 'nexgile-policy-pv-other', [{ op: 'replace', path: '/spec/claimRef/namespace', value: NAMESPACE }], 'admin')))
  })

  describe('snapshot contents', () => {
    const NOT_HERE = `platform-api changes only a persistent volume bound to a claim, or a snapshot content bound to a snapshot, in ${NAMESPACE}.`
    test("admits the binding's patch: Delete on a content bound to a snapshot in the runners' namespace", () => admitted(patch('volumesnapshotcontent', 'nexgile-policy-vsc-runners', VSC_DELETE)))
    test('refuses it on a content bound to a snapshot in another namespace', () => refused(patch('volumesnapshotcontent', 'nexgile-policy-vsc-other', VSC_DELETE.slice(1)), NOT_HERE))
    test("refuses re-pointing a content into the runners' namespace", () =>
      refused(patch('volumesnapshotcontent', 'nexgile-policy-vsc-other', [{ op: 'replace', path: '/spec/volumeSnapshotRef/namespace', value: NAMESPACE }]), NOT_HERE))
    test('refuses re-pointing a content to another snapshot', () =>
      refused(patch('volumesnapshotcontent', 'nexgile-policy-vsc-runners', [...VSC_DELETE, { op: 'replace', path: '/spec/volumeSnapshotRef/name', value: 'snap-b' }]), "but its reclaim or deletion policy"))
    test('refuses an annotation', () =>
      refused(patch('volumesnapshotcontent', 'nexgile-policy-vsc-runners', [...VSC_DELETE, { op: 'add', path: '/metadata/annotations', value: { x: 'y' } }]), 'platform-api changes nothing else'))
  })

  describe('NetworkPolicies', () => {
    const SHAPE = "A NetworkPolicy platform-api writes is a workspace's"
    const SPEC = "A workspace's NetworkPolicy lets only that claim's runners into that claim's egress gateways"
    const STATIC = "platform-api never writes or deletes the runner-hosts module's NetworkPolicies"
    test("admits the binding's <claim>-egress policy", () => admitted(create(egressPolicy('ws-a'))))
    test('admits its update', () => {
      must(kubectl(['create', '--filename', '-', '--output', 'name'], JSON.stringify(egressPolicy('ws-b', undefined, claimB)), 'platform-api'))
      admitted(replace(egressPolicy('ws-b', undefined, claimB)))
    })
    test('refuses an allow-all policy', () => refused(create(egressPolicy('ws-a', p => void (p.spec = { podSelector: {}, ingress: [{}] }))), SPEC))
    test('refuses one with an egress rule', () => refused(create(egressPolicy('ws-a', p => void (p.spec.policyTypes = ['Ingress', 'Egress']))), SPEC))
    test('refuses another port', () => refused(create(egressPolicy('ws-a', p => void (p.spec.ingress[0].ports[0].port = 22))), SPEC))
    test('refuses runners of every namespace', () => refused(create(egressPolicy('ws-a', p => void (p.spec.ingress[0].from[0].namespaceSelector = {}))), SPEC))
    test("refuses another claim's runners", () => refused(create(egressPolicy('ws-a', p => void (p.spec.ingress[0].from[0].podSelector.matchLabels['nexgile.com/volume'] = 'ws-c'))), SPEC))
    test('refuses a name that is not its claim\'s', () => refused(create(egressPolicy('ws-a', p => void (p.metadata.name = 'ws-c-egress'))), SHAPE))
    test("refuses one without the binding's labels", () => refused(create(egressPolicy('ws-a', p => void delete p.metadata.labels['app.kubernetes.io/managed-by'])), SHAPE))
    test('refuses another owner', () => refused(create(egressPolicy('ws-a', p => void (p.metadata.ownerReferences[0].kind = 'ConfigMap'))), SHAPE))
    for (const name of ['nexgile-runner', 'nexgile-egress-gateway']) {
      test(`refuses rewriting the module's ${name}`, () => {
        const current = JSON.parse(must(kubectl(['get', 'networkpolicy', name, '--namespace', NAMESPACE, '--output', 'json'])))
        refused(replace({ ...current, spec: { podSelector: {}, ingress: [{}], egress: [{}], policyTypes: ['Ingress', 'Egress'] } }), STATIC)
      })
    }
  })

  describe("platform-api's RBAC", () => {
    // The answer's first line (kubectl warns on a later one when a namespace is given for a cluster-scoped resource).
    const can = (verb: string, resource: string, namespace?: string) => kubectl(['auth', 'can-i', verb, resource, ...(namespace ? ['--namespace', namespace] : [])], undefined, 'platform-api').out.trim().split('\n')[0]
    test('claims are read by name, created and deleted, never listed', () => {
      expect([can('get', 'persistentvolumeclaims', NAMESPACE), can('create', 'persistentvolumeclaims', NAMESPACE), can('delete', 'persistentvolumeclaims', NAMESPACE), can('list', 'persistentvolumeclaims', NAMESPACE)]).toEqual(['yes', 'yes', 'yes', 'no'])
    })
    test('its own RuntimeClass is read, and no other', () => {
      expect([can('get', `runtimeclasses.node.k8s.io/${RUNTIME_CLASS}`), can('get', 'runtimeclasses.node.k8s.io/runc'), can('list', 'runtimeclasses.node.k8s.io'), can('patch', `runtimeclasses.node.k8s.io/${RUNTIME_CLASS}`)]).toEqual(['yes', 'no', 'no', 'no'])
    })
    test('volumes and snapshot contents are never created or deleted, NetworkPolicies never deleted', () => {
      expect([can('create', 'persistentvolumes'), can('delete', 'persistentvolumes'), can('create', 'volumesnapshotcontents.snapshot.storage.k8s.io'), can('delete', 'networkpolicies', NAMESPACE)]).toEqual(['no', 'no', 'no', 'no'])
    })
  })

  // RBAC refuses these first; the policy refuses them too, should a later Role grant more.
  describe('with broader RBAC than platform-access.tf grants', () => {
    beforeAll(async () => {
      must(kubectl(['apply', '--filename', '-'], `
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: { name: nexgile-runner-policy-drift }
rules:
  - { apiGroups: [""], resources: [persistentvolumes], verbs: [create, delete] }
  - { apiGroups: [snapshot.storage.k8s.io], resources: [volumesnapshotcontents], verbs: [create, delete] }
  - { apiGroups: [networking.k8s.io], resources: [networkpolicies], verbs: [create, update, delete] }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: { name: nexgile-runner-policy-drift }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: nexgile-runner-policy-drift }
subjects: [{ kind: ServiceAccount, name: platform-api, namespace: ${PLATFORM_NAMESPACE} }]
`))
      for (let i = 0; i < 30 && kubectl(['auth', 'can-i', 'create', 'persistentvolumes'], undefined, 'platform-api').out.trim() !== 'yes'; i++) await Bun.sleep(500)
    }, 30_000)
    afterAll(() => {
      kubectl(['delete', 'clusterrolebinding,clusterrole', 'nexgile-runner-policy-drift', '--ignore-not-found'])
    })
    const dryDelete = (args: string[]) => kubectl(['delete', ...args, '--dry-run=server'], undefined, 'platform-api')
    test('refuses creating a volume', () => refused(create(pv('nexgile-policy-pv-new', NAMESPACE)), 'platform-api never creates or deletes a persistent volume or a snapshot content'))
    test('refuses deleting a volume', () => refused(dryDelete(['pv', 'nexgile-policy-pv-runners']), 'platform-api never creates or deletes a persistent volume or a snapshot content'))
    test('refuses deleting a snapshot content', () => refused(dryDelete(['volumesnapshotcontent', 'nexgile-policy-vsc-runners']), 'platform-api never creates or deletes'))
    test("refuses deleting a workspace's NetworkPolicy", () => refused(dryDelete(['networkpolicy', 'ws-b-egress', '--namespace', NAMESPACE]), 'platform-api deletes no NetworkPolicy'))
    test("refuses deleting the module's NetworkPolicies", () => {
      for (const name of ['nexgile-runner', 'nexgile-egress-gateway']) refused(dryDelete(['networkpolicy', name, '--namespace', NAMESPACE]), "platform-api never writes or deletes the runner-hosts module's NetworkPolicies")
    })
    test('refuses a NetworkPolicy in another namespace', () => refused(create({ ...egressPolicy('ws-a'), metadata: { ...egressPolicy('ws-a').metadata, namespace: OTHER_NAMESPACE } }), "A NetworkPolicy platform-api writes is a workspace's"))
  })
})
