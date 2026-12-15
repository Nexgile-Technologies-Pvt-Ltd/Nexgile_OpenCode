import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dockerRunArgs, MODULE_OBJECTS, type PodRun } from '../apply-check.ts'
import { collectorSettings } from '../apply.ts'
import { COLLECTOR, collectorObjects } from '../collector/kubernetes.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
type Obj = Record<string, any>

const podSpec = (): Obj => {
  const settings = collectorSettings('staging', { NEXGILE_OBS_OTLP_URL: 'https://otlp-gateway.example.test/otlp', NEXGILE_OBS_OTLP_USER: '100001' }, ROOT)
  const ds = collectorObjects(settings).find((o) => o.kind === 'DaemonSet') as Obj
  return structuredClone(ds.spec.template.spec)
}
const podRun: PodRun = {
  node: 'node-a',
  volumes: { config: '/h/config', secrets: '/h/secrets', 'pod-logs': '/h/pod-logs', checkpoints: '/h/checkpoints' },
  serviceAccountDir: '/h/sa',
  apiServer: { host: '172.17.0.9', port: 6443 },
  ports: { 4318: 19318, 13133: 19133 },
  override: { GRAFANA_CLOUD_OTLP_ENDPOINT: 'http://172.17.0.3:4318' },
}
const pairs = (args: string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]!] : []))

describe("apply-check runs the DaemonSet's container as the kubelet would", () => {
  test('the security context, memory limit, environment, mounts, service account and ports', () => {
    const args = dockerRunArgs(podSpec(), podRun)
    expect(pairs(args, '--user')).toEqual(['0:0'])
    expect(args).toContain('--read-only')
    expect(pairs(args, '--security-opt')).toEqual(['no-new-privileges'])
    expect(pairs(args, '--cap-drop')).toEqual(['ALL'])
    expect(pairs(args, '--cap-add')).toEqual([])
    expect(pairs(args, '--memory')).toEqual(['512m'])
    const env = Object.fromEntries(pairs(args, '-e').map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]))
    expect(env.K8S_NODE_NAME).toBe('node-a')
    // $(K8S_NODE_NAME) resolved as the kubelet resolves it
    expect(env.OTEL_RESOURCE_ATTRIBUTES).toBe('cloud.provider=aws,cloud.region=us-east-2,k8s.node.name=node-a')
    expect(env.GRAFANA_CLOUD_OTLP_ENDPOINT).toBe('http://172.17.0.3:4318')
    expect(env.GRAFANA_CLOUD_OTLP_INSTANCE_ID).toBe('100001')
    expect(env.KUBERNETES_SERVICE_HOST).toBe('172.17.0.9')
    expect(env.KUBERNETES_SERVICE_PORT).toBe('6443')
    expect(pairs(args, '-v')).toEqual([
      '/h/config:/etc/nexgile-otelcol/config:ro',
      '/h/secrets:/etc/nexgile-otelcol/secrets:ro',
      '/h/pod-logs:/var/log/pods:ro',
      '/h/checkpoints:/var/lib/nexgile-otelcol',
      '/h/sa:/var/run/secrets/kubernetes.io/serviceaccount:ro',
    ])
    expect(pairs(args, '-p')).toEqual(['127.0.0.1:19318:4318', '127.0.0.1:19133:13133'])
    expect(args.slice(-2)).toEqual([COLLECTOR.image, '--config=/etc/nexgile-otelcol/config/config.yaml'])
  })

  test('refuses what it cannot reproduce, so a new field fails the check instead of being left out', () => {
    const privileged = podSpec()
    privileged.containers[0].securityContext.privileged = true
    expect(() => dockerRunArgs(privileged, podRun)).toThrow('securityContext.privileged')
    const sysctls = podSpec()
    sysctls.securityContext.sysctls = []
    expect(() => dockerRunArgs(sysctls, podRun)).toThrow("pod's securityContext.sysctls")
    const emptyDir = podSpec()
    emptyDir.volumes = emptyDir.volumes.map((v: Obj) => (v.name === 'checkpoints' ? { name: v.name, emptyDir: {} } : v))
    expect(() => dockerRunArgs(emptyDir, podRun)).toThrow('volume checkpoints')
    const fromSecret = podSpec()
    fromSecret.containers[0].env.push({ name: 'X', valueFrom: { secretKeyRef: { name: 's', key: 'k' } } })
    expect(() => dockerRunArgs(fromSecret, podRun)).toThrow("X's valueFrom")
    expect(() => dockerRunArgs(podSpec(), { ...podRun, ports: { 4318: 19318 } })).toThrow('no port for 13133')
    const sidecar = podSpec()
    sidecar.containers.push({ ...sidecar.containers[0], name: 'second' })
    expect(() => dockerRunArgs(sidecar, podRun)).toThrow('exactly one container')
  })

  test("the module's objects it creates are OpenTofu's otel-collector module's", () => {
    const tf = readFileSync(join(ROOT, 'infra', 'tofu', 'modules', 'otel-collector', 'aws', 'main.tf'), 'utf8')
    const docs = MODULE_OBJECTS.split('\n---\n').map((d) => Bun.YAML.parse(d) as Obj)
    expect(docs.map((d) => d.kind)).toEqual(['Namespace', 'ServiceAccount', 'ClusterRole', 'ClusterRoleBinding'])
    for (const [key, value] of Object.entries(docs[0]!.metadata.labels as Record<string, string>)) {
      expect(tf).toMatch(new RegExp(`"${key.replace(/[.\/]/g, '\\$&')}"\\s+= "${value}"`))
    }
    expect(docs[2]!.rules).toEqual([{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }])
    expect(tf).toMatch(/resources\s+= \["pods"\]\n\s+verbs\s+= \["get", "list", "watch"\]/)
    expect(docs[3]!.subjects).toEqual([{ kind: 'ServiceAccount', name: COLLECTOR.name, namespace: COLLECTOR.namespace }])
  })
})
