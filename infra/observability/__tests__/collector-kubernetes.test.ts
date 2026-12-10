/**
 * OPS-04 step 2: the collector's objects in the cluster (collector/kubernetes.ts) and `apply.ts collector`, which the
 * deploy runs. The objects are checked against what the other side of each tie expects: the configuration's mounted
 * files and ports, runner-hosts' egress rule (the pod label), api-service's internal address (the certificate's name)
 * and OpenTofu's otel-collector module (namespace, service account, SecretProviderClass and its file names).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyCollector, collectorSettings, main, type CommandRunner } from '../apply.ts'
import { CHECKPOINTS_DIR, COLLECTOR, collectorManifest, collectorObjects, CONFIG_DIR, SECRET_FILES, SECRETS_DIR, SENDER_NAMESPACES, settingsProblem, type CollectorSettings } from '../collector/kubernetes.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const OTLP = { NEXGILE_OBS_OTLP_URL: 'https://otlp.example.test/otlp', NEXGILE_OBS_OTLP_USER: '123456' }
const staging = (): CollectorSettings => collectorSettings('staging', OTLP, ROOT)
type Obj = Record<string, any>
const byKind = (s = staging()) => Object.fromEntries(collectorObjects(s).map((o) => [o.kind as string, o as Obj]))

describe('the collector in the cluster', () => {
  test('four objects, in the order they apply, all nexgile-otel-collector in nexgile-observability', () => {
    const objects = collectorObjects(staging()) as Obj[]
    expect(objects.map((o) => o.kind)).toEqual(['ConfigMap', 'DaemonSet', 'Service', 'NetworkPolicy'])
    for (const o of objects) {
      expect(o.metadata).toMatchObject({ name: 'nexgile-otel-collector', namespace: 'nexgile-observability' })
      expect(o.metadata.labels).toEqual({ 'app.kubernetes.io/name': 'nexgile-otel-collector', 'app.kubernetes.io/part-of': 'nexgile-cloud', 'nexgile.com/env': 'staging' })
    }
    expect(JSON.parse(collectorManifest(staging()))).toEqual({ apiVersion: 'v1', kind: 'List', items: objects })
  })

  test("the ConfigMap holds the environment's configuration as it is", () => {
    expect(byKind().ConfigMap!.data).toEqual({ 'config.yaml': readFileSync(join(ROOT, 'infra', 'observability', 'collector', 'staging.yaml'), 'utf8') })
    expect(byKind(collectorSettings('production', OTLP, ROOT)).ConfigMap!.data['config.yaml']).toContain('value: production, action: insert')
  })

  test('the DaemonSet: every node, the pinned image, root with no capability, logs read-only, secrets from the CSI driver', () => {
    const ds = byKind().DaemonSet!
    const pod = ds.spec.template.spec
    const [container] = pod.containers
    expect(ds.spec.selector.matchLabels).toEqual({ 'app.kubernetes.io/name': 'nexgile-otel-collector' })
    expect(pod.tolerations).toEqual([{ operator: 'Exists' }])
    expect(pod.serviceAccountName).toBe('nexgile-otel-collector')
    expect(container.image).toBe(COLLECTOR.image)
    expect(container.image).toMatch(/^otel\/opentelemetry-collector-contrib:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/)
    expect(container.args).toEqual([`--config=${CONFIG_DIR}/config.yaml`])
    expect(container.securityContext).toEqual({ runAsUser: 0, runAsGroup: 0, runAsNonRoot: false, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } })
    expect(pod.securityContext).toEqual({ seccompProfile: { type: 'RuntimeDefault' } })
    expect(JSON.stringify(ds)).not.toContain('privileged')
    expect(pod.hostNetwork).toBeUndefined()
    const mounts = Object.fromEntries(container.volumeMounts.map((m: Obj) => [m.name, m]))
    const volumes = Object.fromEntries(pod.volumes.map((v: Obj) => [v.name, v]))
    expect(mounts['pod-logs']).toEqual({ name: 'pod-logs', mountPath: '/var/log/pods', readOnly: true })
    expect(volumes['pod-logs'].hostPath).toEqual({ path: '/var/log/pods', type: 'Directory' })
    expect(mounts.checkpoints.mountPath).toBe(CHECKPOINTS_DIR)
    expect(volumes.checkpoints.hostPath.path).toBe(CHECKPOINTS_DIR)
    expect(mounts.secrets).toEqual({ name: 'secrets', mountPath: SECRETS_DIR, readOnly: true })
    expect(volumes.secrets.csi).toEqual({ driver: 'secrets-store.csi.k8s.io', readOnly: true, volumeAttributes: { secretProviderClass: 'nexgile-otel-collector' } })
    expect(mounts.config.mountPath).toBe(CONFIG_DIR)
    // Only those four: nothing else of the host
    expect(Object.keys(volumes).sort()).toEqual(['checkpoints', 'config', 'pod-logs', 'secrets'])
    expect(container.resources.limits).toEqual({ memory: COLLECTOR.memoryLimit })
    expect(container.ports.map((p: Obj) => p.containerPort)).toEqual([4318, 13133])
    expect(container.readinessProbe.httpGet).toEqual({ path: '/ready', port: 'health' })
  })

  test("its environment holds every value the configuration reads, and no secret", () => {
    const container = byKind().DaemonSet!.spec.template.spec.containers[0]
    const env = Object.fromEntries(container.env.map((e: Obj) => [e.name, e.value ?? e.valueFrom]))
    const config = readFileSync(join(ROOT, 'infra', 'observability', 'collector', 'staging.yaml'), 'utf8')
    const read = [...new Set([...config.matchAll(/\$\{env:([A-Z0-9_]+)\}/g)].map((m) => m[1]!))]
    for (const name of read) expect({ name, set: name in env }).toEqual({ name, set: true })
    expect(env.K8S_NODE_NAME).toEqual({ fieldRef: { fieldPath: 'spec.nodeName' } })
    expect(env.PLATFORM_INTERNAL_TLS_NAME).toBe('platform-api.nexgile-platform-api.svc.cluster.local')
    expect(env.GRAFANA_CLOUD_OTLP_ENDPOINT).toBe(OTLP.NEXGILE_OBS_OTLP_URL)
    expect(env.OTEL_RESOURCE_ATTRIBUTES).toBe('cloud.provider=aws,cloud.region=us-east-2,k8s.node.name=$(K8S_NODE_NAME)')
    expect(Object.keys(env).some((name) => /TOKEN|SECRET|PASSWORD|KEY/.test(name))).toBe(false)
    // The Go heap's soft limit stays under the pod's limit
    expect(Number(env.GOMEMLIMIT.replace('MiB', ''))).toBeLessThan(Number(COLLECTOR.memoryLimit.replace('Mi', '')))
  })

  test('a change to the configuration or a setting rolls the pods, and nothing else does', () => {
    const rollout = (s: CollectorSettings) => byKind(s).DaemonSet!.spec.template.metadata.annotations['nexgile.com/rollout']
    const base = staging()
    expect(rollout(base)).toMatch(/^[0-9a-f]{64}$/)
    expect(rollout(staging())).toBe(rollout(base))
    expect(rollout({ ...base, config: `${base.config}\n# a comment\n` })).not.toBe(rollout(base))
    expect(rollout({ ...base, otlpInstanceId: '654321' })).not.toBe(rollout(base))
  })

  test("the Service sends each sender to its own node's collector on 4318", () => {
    expect(byKind().Service!.spec).toEqual({ selector: { 'app.kubernetes.io/name': 'nexgile-otel-collector' }, internalTrafficPolicy: 'Local', ports: [{ name: 'otlp-http', port: 4318, targetPort: 'otlp-http', protocol: 'TCP' }] })
  })

  test('the NetworkPolicy admits OTLP from the senders only, and the probes', () => {
    const spec = byKind().NetworkPolicy!.spec
    expect(spec.policyTypes).toEqual(['Ingress'])
    expect(spec.ingress[0]).toEqual({ from: [{ namespaceSelector: { matchExpressions: [{ key: 'kubernetes.io/metadata.name', operator: 'In', values: [...SENDER_NAMESPACES] }] } }], ports: [{ protocol: 'TCP', port: 4318 }] })
    expect(spec.ingress[1]).toEqual({ ports: [{ protocol: 'TCP', port: 13133 }] })
    expect(SENDER_NAMESPACES).toContain('nexgile-runners')
    expect(SENDER_NAMESPACES).toContain('nexgile-platform-api')
  })

  test('refuses settings it cannot run with', () => {
    const base = staging()
    expect(settingsProblem(base)).toBeNull()
    expect(settingsProblem({ ...base, otlpEndpoint: 'http://otlp.example.test/otlp' })).toBe('the OTLP endpoint must be https')
    expect(settingsProblem({ ...base, otlpEndpoint: 'not a url' })).toBe('the OTLP endpoint is not a URL')
    expect(settingsProblem({ ...base, otlpInstanceId: 'abc' })).toBe('the OTLP instance id is a number')
    expect(settingsProblem({ ...base, region: 'mars' })).toBe('mars is not a region')
    expect(settingsProblem({ ...base, internalTlsName: 'bad name' })).toBe('bad name is not a host name')
    expect(settingsProblem({ ...base, env: 'production' })).toBe('the configuration names staging environment, not production')
    expect(() => collectorObjects({ ...base, otlpInstanceId: 'abc' })).toThrow('the OTLP instance id is a number')
  })
})

describe('the ties to the rest of the infrastructure', () => {
  const tofu = (path: string) => readFileSync(join(ROOT, 'infra', 'tofu', path), 'utf8')

  test("runner-hosts' egress rule selects the collector's pods by their label", () => {
    expect(tofu('modules/runner-hosts/aws/main.tf')).toContain('match_labels = { "app.kubernetes.io/name" = "nexgile-otel-collector" }')
  })

  test("the certificate's name is api-service's internal address", () => {
    expect(tofu('modules/api-service/aws/main.tf')).toContain('internal_address = "${var.name}.${local.namespace}.svc.cluster.local:${var.internal_port}"')
    const env = JSON.parse(readFileSync(join(ROOT, 'infra', 'deploy', 'environments', 'production.json'), 'utf8')) as { namespace: string; deployment: string }
    expect(env.namespace).toBe(`nexgile-${env.deployment}`)
  })

  test("OpenTofu's otel-collector module makes the namespace, service account and SecretProviderClass these objects use", () => {
    const contract = tofu('modules/otel-collector/contract.tf')
    expect(contract).toContain(`namespace = "${COLLECTOR.namespace}"`)
    expect(contract).toContain(`name      = "${COLLECTOR.name}"`)
    for (const [key, file] of Object.entries({ otlp_token: SECRET_FILES.otlpToken, metrics_token: SECRET_FILES.metricsToken, internal_tls_cert: SECRET_FILES.internalTlsCert })) {
      expect(contract).toMatch(new RegExp(`\\n\\s+"${file}"\\s+= var\\.secret_refs\\.${key}\\n`))
    }
    expect(tofu('modules/otel-collector/contract.tf')).toContain(`otlp_port = ${COLLECTOR.otlpPort}`)
  })
})

describe('apply.ts collector', () => {
  const recorder = (answers: Record<string, number> = {}) => {
    const calls: Array<{ argv: string[]; stdin?: string }> = []
    const run: CommandRunner = (argv, stdin) => {
      calls.push({ argv, stdin })
      const verb = argv[1]!
      return { status: answers[verb] ?? 0, output: verb === 'apply' ? 'configmap/nexgile-otel-collector serverside-applied\ndaemonset.apps/nexgile-otel-collector serverside-applied' : 'daemon set "nexgile-otel-collector" successfully rolled out' }
    }
    return { calls, run }
  }
  const go = async (argv: string[], run: CommandRunner, env: Record<string, string | undefined> = OTLP) => {
    const out: string[] = []
    const err: string[] = []
    const code = await main(argv, { env, run, log: (l) => out.push(l), error: (l) => err.push(l), repoRoot: ROOT })
    return { code, out: out.join('\n'), err: err.join('\n') }
  }

  test('applies the manifest server-side, then waits for the rollout', async () => {
    const r = recorder()
    const result = await go(['collector', '--env', 'staging'], r.run)
    expect(result).toMatchObject({ code: 0, err: '' })
    expect(r.calls.map((c) => c.argv.join(' '))).toEqual([
      'kubectl apply --server-side --field-manager=nexgile-deploy --force-conflicts -f -',
      'kubectl rollout status daemonset/nexgile-otel-collector --namespace nexgile-observability --timeout=10m',
    ])
    expect(r.calls[0]!.stdin).toBe(collectorManifest(staging()))
    expect(result.out).toContain('collector: every node runs the new configuration')
  })

  test('the dry run asks the cluster to check the objects and changes nothing', async () => {
    const r = recorder()
    const result = await go(['collector', '--env', 'production', '--dry-run'], r.run)
    expect(result.code).toBe(0)
    expect(r.calls.map((c) => c.argv.join(' '))).toEqual(['kubectl apply --server-side --field-manager=nexgile-deploy --force-conflicts --dry-run=server -f -'])
    expect(result.out).toContain('[dry run]   collector: the cluster accepts the objects')
  })

  test('a refused apply or an unfinished rollout fails the deploy step', async () => {
    const refused = recorder({ apply: 1 })
    expect((await go(['collector', '--env', 'staging'], refused.run)).code).toBe(1)
    expect(refused.calls).toHaveLength(1)
    const stuck = recorder({ rollout: 1 })
    const result = await go(['collector', '--env', 'staging'], stuck.run)
    expect(result.code).toBe(1)
    expect(result.err).toContain("the collector's rollout did not finish")
  })

  test('needs the OTLP settings, and refuses plain http before running anything', async () => {
    const r = recorder()
    expect((await go(['collector', '--env', 'staging'], r.run, {})).err).toContain('needs NEXGILE_OBS_OTLP_URL, NEXGILE_OBS_OTLP_USER')
    const plain = await go(['collector', '--env', 'staging'], r.run, { ...OTLP, NEXGILE_OBS_OTLP_URL: 'http://otlp.example.test/otlp' })
    expect(plain).toMatchObject({ code: 2, err: 'apply.ts collector: the OTLP endpoint must be https' })
    expect(r.calls).toEqual([])
  })

  test('applyCollector logs what kubectl applied and how the rollout ended', () => {
    const r = recorder()
    const lines: string[] = []
    applyCollector(staging(), r.run, { log: (l) => lines.push(l) })
    expect(lines).toEqual([
      '  configmap/nexgile-otel-collector serverside-applied',
      '  daemonset.apps/nexgile-otel-collector serverside-applied',
      '  daemon set "nexgile-otel-collector" successfully rolled out',
    ])
  })
})
