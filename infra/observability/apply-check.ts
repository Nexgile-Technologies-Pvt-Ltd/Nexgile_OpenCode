/**
 * The local stand-in for the deploy's observability step (OPS-04 M2) while the Grafana Cloud stacks (#580 D) and the
 * staging cluster (#580 A) wait: `apply.ts all` against the same open-source services Grafana Cloud runs (Mimir's ruler,
 * Alertmanager and query API, Loki's ruler, Grafana) and a Kubernetes API server of EKS's version, then the checks that
 * each backend took everything and that the collector runs as the DaemonSet defines it.
 *
 *   bun run infra/observability/apply-check.ts [--report <file.md>] [--keep]
 *
 * It needs Docker and the pinned images below, published on loopback ports only. It:
 * 1. starts Mimir (ruler with its config API, Alertmanager), Loki (ruler with its config API), the otel-lgtm image
 *    (Grafana, and the OTLP gateway, Tempo, Loki and Prometheus that stand in for Grafana Cloud's) and k3s (Kubernetes
 *    1.37, one node) with what OpenTofu's otel-collector module makes there; makes a Grafana service account token
 *    (Editor) as the deploy's would be;
 * 2. runs `apply.ts all --env staging`, kubectl going to k3s: every check below reads the backend, not apply.ts's
 *    output. k3s's node cannot start the collector's pod (its secrets come through the Secrets Store CSI driver and
 *    AWS), so `kubectl rollout status` is answered by a stand-in that checks the DaemonSet put a pod on the node and the
 *    pod waits for nothing but that driver;
 * 3. checks that each ruler holds exactly the groups rules.ts loads (Mimir and Loki parse each expression when it is
 *    written), that Alertmanager holds the rendered routing, that the folder holds the six dashboards, the deploy marker
 *    is there, the API server holds the collector's four objects and Synthetic Monitoring the five checks, each k6
 *    script one k6 parses with the environment's origin written in, and the two certificate checks HTTP checks. Synthetic Monitoring is a Grafana Cloud service with
 *    nothing to run here (#580 D): `fakeSyntheticMonitoring` below stands in for its API;
 * 4. waits until both rulers have evaluated every group and checks that no rule failed to evaluate;
 * 5. runs `apply.ts all` again (no rule group, Alertmanager setting, Kubernetes object or synthetic check written) and
 *    `runner-alerts` (the query parses and no runner alert fired);
 * 6. runs the collector's container from the DaemonSet the API server holds (image, arguments, environment, security
 *    context, memory limit, mounts, service account), with the secrets as stand-in files and otel-lgtm's gateway in
 *    place of Grafana Cloud's: it turns ready, discovers pods through the API server without an error, and a span, a
 *    pod's log lines and its own metrics arrive with the environment's attributes and the PII masked; after a restart
 *    a new line arrives once and no earlier one again.
 * Exit 0 when every check holds.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { canonical, type CommandRunner, dashboardFiles, main as apply, namespaceOf } from './apply.ts'
import { renderAlertmanagerConfig } from './alertmanager/config.ts'
import { COLLECTOR, SECRET_FILES } from './collector/kubernetes.ts'
import { deployableRuleFiles, type RuleGroup } from './rules.ts'
import { CHECKS, HTTP_SETTINGS, JOB_PREFIX, tlsChecks } from './synthetics/checks.ts'
import { K6_IMAGE } from './synthetics/run-local.ts'

export const CHECK_IMAGES = {
  mimir: 'grafana/mimir:2.17.0@sha256:614146229384e3dd3367d98cbd9ddc195dffe13fdfb88d77520148f09735fa8f',
  loki: 'grafana/loki:3.5.3@sha256:3165cecce301ce5b9b6e3530284b080934a05cd5cafac3d3d82edcb887b45ecd',
  // The local otel profile's image: its Grafana is the one the dashboards are drawn for, and its OTLP gateway, Tempo,
  // Loki and Prometheus receive what the collector sends
  grafana: 'grafana/otel-lgtm:0.41.2@sha256:79dbbe04d810bfe93fd0310610a1643ba4ed420e7432143a810e71e9cba2541e',
  // EKS's version (envs/*/terraform.tfvars `kubernetes_version`)
  k3s: 'rancher/k3s:v1.37.3-k3s1@sha256:80bfd663457d6bab8f12c97a6023bd681ceca2a3e9de8279e995665a33a2b956',
} as const
/** The staging domain the checks' origin is made from (infra/deploy/environments/staging.json `appUrl`). */
const STAGING_DOMAIN = 'staging.apply-check.invalid'
const STAGING_FRAMES_DOMAIN = 'frames-staging.apply-check.invalid'
export const CHECK_PORTS = {
  mimir: 19009,
  loki: 19110,
  grafana: 19300,
  lgtmLoki: 19310,
  lgtmTempo: 19320,
  lgtmPrometheus: 19390,
  collectorOtlp: 19318,
  collectorHealth: 19133,
} as const

const ROOT = resolve(import.meta.dir, '..', '..')

export interface FakeSmCheck {
  id: number
  tenantId: number
  job: string
  target: string
  frequency: number
  timeout: number
  probes: number[]
  settings: { scripted?: { script: string }; browser?: { script: string }; http?: Record<string, unknown> }
  [field: string]: unknown
}

/**
 * Synthetic Monitoring's API as apply.ts uses it (GET /api/v1/probe/list and /api/v1/check/list, POST
 * /api/v1/check/add and /api/v1/check/update, DELETE /api/v1/check/delete/:id; a bearer token), with the checks in
 * memory. It refuses a request without the token, a check without a job, a target, probes or exactly one script (or an
 * HTTP check's settings: a URL, a known method and IP version, boolean flags), an
 * add that carries an id or a job and target it holds, and an update or delete of a check it does not hold or of
 * another tenant; `requests` counts each method and path.
 */
export function fakeSyntheticMonitoring(token: string, probes = [{ id: 7, name: 'Frankfurt' }, { id: 12, name: 'London' }, { id: 30, name: 'Mumbai' }, { id: 41, name: 'Ohio' }]) {
  const TENANT = 1201
  const checks: FakeSmCheck[] = []
  const requests: string[] = []
  let nextId = 5001
  const refuse = (status: number, msg: string) => Response.json({ err: msg, msg }, { status })
  const invalid = (c: Partial<FakeSmCheck>): string | null => {
    if (typeof c.job !== 'string' || !c.job) return 'job is required'
    if (typeof c.target !== 'string' || !c.target) return 'target is required'
    if (!Array.isArray(c.probes) || c.probes.length === 0 || !c.probes.every((id) => probes.some((p) => p.id === id))) return 'probes must name probes there are'
    if (typeof c.frequency !== 'number' || typeof c.timeout !== 'number' || c.timeout > c.frequency) return 'timeout must be at most the frequency'
    const kinds = Object.keys(c.settings ?? {})
    if (kinds.length === 1 && kinds[0] === 'http') {
      // An HTTP check (Synthetic Monitoring's own prober): a URL target, a method and IP version it knows, flags as booleans
      const http = (c.settings as { http?: Record<string, unknown> }).http ?? {}
      if (!/^https?:\/\/[^\s/]+(\/\S*)?$/.test(c.target)) return 'an http check targets a URL'
      if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'].includes(String(http.method))) return 'http.method must be an HTTP method'
      if (http.ipVersion !== undefined && !['Any', 'V4', 'V6'].includes(String(http.ipVersion))) return 'http.ipVersion must be Any, V4 or V6'
      for (const flag of ['noFollowRedirects', 'failIfSSL', 'failIfNotSSL']) if (http[flag] !== undefined && typeof http[flag] !== 'boolean') return `http.${flag} must be a boolean`
      if (http.failIfSSL === true && http.failIfNotSSL === true) return 'failIfSSL and failIfNotSSL cannot both be set'
      return null
    }
    const script = (c.settings as Record<string, { script?: unknown }> | undefined)?.[kinds[0] ?? '']?.script
    if (kinds.length !== 1 || !['scripted', 'browser'].includes(kinds[0]!) || typeof script !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(script)) return 'settings must hold one scripted or browser script (base64), or http settings'
    return null
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      requests.push(`${req.method} ${path}`)
      if (req.headers.get('authorization') !== `Bearer ${token}`) return refuse(401, 'invalid authentication credentials')
      if (req.method === 'GET' && path === '/api/v1/probe/list') return Response.json(probes)
      if (req.method === 'GET' && path === '/api/v1/check/list') return Response.json(checks)
      if (req.method === 'POST' && (path === '/api/v1/check/add' || path === '/api/v1/check/update')) {
        const body = (await req.json()) as Partial<FakeSmCheck>
        const problem = invalid(body)
        if (problem) return refuse(400, problem)
        if (path === '/api/v1/check/add') {
          if (body.id !== undefined || body.tenantId !== undefined) return refuse(400, 'a new check has no id or tenantId')
          if (checks.some((c) => c.job === body.job && c.target === body.target)) return refuse(409, 'check already exists')
          const stored = { ...body, id: nextId++, tenantId: TENANT } as FakeSmCheck
          checks.push(stored)
          return Response.json(stored)
        }
        const at = checks.findIndex((c) => c.id === body.id)
        if (at < 0 || body.tenantId !== TENANT) return refuse(404, 'check not found')
        checks[at] = { ...body, id: body.id!, tenantId: TENANT } as FakeSmCheck
        return Response.json(checks[at])
      }
      if (req.method === 'DELETE' && path.startsWith('/api/v1/check/delete/')) {
        const at = checks.findIndex((c) => c.id === Number(path.slice('/api/v1/check/delete/'.length)))
        if (at < 0) return refuse(404, 'check not found')
        checks.splice(at, 1)
        return Response.json({ msg: 'check deleted' })
      }
      return refuse(404, 'not found')
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, checks, requests, stop: () => server.stop(true) }
}
const SERVICE_ACCOUNT_DIR = '/var/run/secrets/kubernetes.io/serviceaccount'

export const MIMIR_CONFIG = `multitenancy_enabled: false
target: all,alertmanager
server:
  http_listen_port: 9009
  log_level: warn
common:
  storage:
    backend: filesystem
    filesystem:
      dir: /data/common
blocks_storage:
  filesystem:
    dir: /data/blocks
  tsdb:
    dir: /data/tsdb
  bucket_store:
    sync_dir: /data/tsdb-sync
ruler_storage:
  backend: filesystem
  filesystem:
    dir: /data/rules
alertmanager_storage:
  backend: filesystem
  filesystem:
    dir: /data/alertmanager
alertmanager:
  data_dir: /data/am
  poll_interval: 5s
  enable_api: true
  external_url: http://127.0.0.1:${CHECK_PORTS.mimir}/alertmanager
ruler:
  enable_api: true
  rule_path: /data/ruler
  evaluation_interval: 15s
  poll_interval: 5s
  alertmanager_url: http://127.0.0.1:9009/alertmanager
ingester:
  ring:
    replication_factor: 1
    instance_addr: 127.0.0.1
    kvstore:
      store: inmemory
store_gateway:
  sharding_ring:
    replication_factor: 1
`

export const LOKI_CONFIG = `auth_enabled: false
server:
  http_listen_port: 3100
  grpc_listen_port: 9095
  log_level: warn
common:
  path_prefix: /tmp/loki
  instance_addr: 127.0.0.1
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory
  storage:
    filesystem:
      chunks_directory: /tmp/loki/chunks
      rules_directory: /tmp/loki/rules
schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h
limits_config:
  allow_structured_metadata: true
# The ruler's config API needs a store it can write (the local one only reads)
storage_config:
  use_thanos_objstore: true
  object_store:
    filesystem:
      dir: /tmp/loki/objects
ruler_storage:
  backend: filesystem
  filesystem:
    dir: /tmp/loki/rulestore
ruler:
  rule_path: /tmp/loki/rules-temp
  evaluation_interval: 15s
  poll_interval: 5s
  enable_api: true
analytics:
  reporting_enabled: false
`

/**
 * What OpenTofu's otel-collector module makes in the cluster before any deploy (aws/main.tf), less its AWS parts (the
 * Pod Identity role and the SecretProviderClass, whose resource type only the CSI driver installs).
 */
export const MODULE_OBJECTS = `apiVersion: v1
kind: Namespace
metadata:
  name: ${COLLECTOR.namespace}
  labels:
    pod-security.kubernetes.io/enforce: privileged
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/audit: restricted
    app.kubernetes.io/part-of: nexgile-cloud
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: ${COLLECTOR.name}
  namespace: ${COLLECTOR.namespace}
automountServiceAccountToken: true
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: ${COLLECTOR.name}
rules:
  - apiGroups: [""]
    resources: [pods]
    verbs: [get, list, watch]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ${COLLECTOR.name}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: ${COLLECTOR.name}
subjects:
  - kind: ServiceAccount
    name: ${COLLECTOR.name}
    namespace: ${COLLECTOR.namespace}
`

type Json = Record<string, any>

export interface PodRun {
  /** The node's name: what `fieldRef: spec.nodeName` resolves to. */
  node: string
  /** A host directory for each of the pod's volumes, by volume name. */
  volumes: Record<string, string>
  /** The service account's token, ca.crt and namespace, as the kubelet would mount them. */
  serviceAccountDir: string
  apiServer: { host: string; port: number }
  /** The loopback port each container port is published on. */
  ports: Record<number, number>
  /** Environment values that replace the DaemonSet's (the stand-in backend). */
  override: Record<string, string>
}

const CONTAINER_SECURITY = new Set(['runAsUser', 'runAsGroup', 'runAsNonRoot', 'allowPrivilegeEscalation', 'readOnlyRootFilesystem', 'capabilities'])

/**
 * `docker run` arguments that run a pod's one container as the kubelet would: its image, arguments, environment
 * (fieldRef spec.nodeName and $(VAR) resolved), security context, memory limit, mounts and service account. Throws on
 * anything it cannot reproduce, so a new field in the DaemonSet fails the check rather than being left out.
 */
export function dockerRunArgs(pod: Json, run: PodRun): string[] {
  if (pod.containers?.length !== 1 || pod.initContainers?.length) throw new Error('apply-check runs a pod of exactly one container')
  const c = pod.containers[0]
  const args: string[] = []
  for (const key of Object.keys(pod.securityContext ?? {})) {
    if (key !== 'seccompProfile' || pod.securityContext.seccompProfile.type !== 'RuntimeDefault') throw new Error(`apply-check cannot reproduce the pod's securityContext.${key}`)
  }
  // RuntimeDefault is Docker's default seccomp profile: no flag
  const sc = c.securityContext ?? {}
  for (const key of Object.keys(sc)) if (!CONTAINER_SECURITY.has(key)) throw new Error(`apply-check cannot reproduce securityContext.${key}`)
  if (sc.runAsUser !== undefined) args.push('--user', `${sc.runAsUser}${sc.runAsGroup !== undefined ? `:${sc.runAsGroup}` : ''}`)
  if (sc.readOnlyRootFilesystem) args.push('--read-only')
  if (sc.allowPrivilegeEscalation === false) args.push('--security-opt', 'no-new-privileges')
  for (const cap of sc.capabilities?.drop ?? []) args.push('--cap-drop', cap)
  for (const cap of sc.capabilities?.add ?? []) args.push('--cap-add', cap)
  const memory = c.resources?.limits?.memory as string | undefined
  if (memory) {
    const m = /^(\d+)(Mi|Gi)$/.exec(memory)
    if (!m) throw new Error(`apply-check cannot reproduce the memory limit ${memory}`)
    args.push('--memory', `${m[1]}${m[2] === 'Mi' ? 'm' : 'g'}`)
  }
  const env: Record<string, string> = {}
  for (const e of c.env ?? []) {
    if (e.valueFrom) {
      if (e.valueFrom.fieldRef?.fieldPath !== 'spec.nodeName') throw new Error(`apply-check cannot resolve ${e.name}'s valueFrom`)
      env[e.name] = run.node
    } else {
      env[e.name] = String(e.value ?? '').replace(/\$\(([A-Za-z_][A-Za-z0-9_]*)\)/g, (whole, name: string) => env[name] ?? whole)
    }
  }
  Object.assign(env, run.override)
  for (const m of c.volumeMounts ?? []) {
    const volume = (pod.volumes ?? []).find((v: Json) => v.name === m.name)
    if (!volume) throw new Error(`the mount ${m.name} names no volume`)
    if (!['configMap', 'secret', 'csi', 'hostPath'].some((kind) => kind in volume)) throw new Error(`apply-check cannot reproduce the volume ${m.name}`)
    const dir = run.volumes[m.name]
    if (!dir) throw new Error(`apply-check has no directory for the volume ${m.name}`)
    args.push('-v', `${dir}:${m.mountPath}${m.readOnly ? ':ro' : ''}`)
  }
  if (pod.automountServiceAccountToken !== false) {
    args.push('-v', `${run.serviceAccountDir}:${SERVICE_ACCOUNT_DIR}:ro`)
    env.KUBERNETES_SERVICE_HOST = run.apiServer.host
    env.KUBERNETES_SERVICE_PORT = String(run.apiServer.port)
  }
  for (const [name, value] of Object.entries(env)) args.push('-e', `${name}=${value}`)
  for (const p of c.ports ?? []) {
    const local = run.ports[p.containerPort]
    if (!local) throw new Error(`apply-check publishes no port for ${p.containerPort}`)
    args.push('-p', `127.0.0.1:${local}:${p.containerPort}`)
  }
  return [...args, c.image, ...(c.command ?? []), ...(c.args ?? [])]
}

function docker(args: string[], input?: string) {
  return spawnSync('docker', args, { encoding: 'utf8', input })
}

function containerIp(name: string): string {
  return docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', name]).stdout.trim()
}

async function waitFor(what: string, url: string, timeoutMs: number, init?: RequestInit): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, init)).ok) return
    } catch {}
    await Bun.sleep(1000)
  }
  throw new Error(`${what} was not ready within ${timeoutMs / 1000} s (${url})`)
}

/** Polls `read` until `done` holds or the time runs out; returns the last value read. */
async function poll<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let value = await read()
  while (!done(value) && Date.now() < deadline) {
    await Bun.sleep(2000)
    value = await read()
  }
  return value
}

interface PromRules {
  data: { groups: Array<{ name: string; file: string; lastEvaluation: string; rules: Array<{ name: string; health: string; lastError?: string }> }> }
}

async function main(argv = process.argv.slice(2)): Promise<number> {
  const reportAt = argv.indexOf('--report')
  const report = reportAt >= 0 ? argv[reportAt + 1] : undefined
  const keep = argv.includes('--keep')
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-apply-check-'))
  writeFileSync(join(dir, 'mimir.yaml'), MIMIR_CONFIG)
  writeFileSync(join(dir, 'loki.yaml'), LOKI_CONFIG)
  spawnSync('chmod', ['-R', 'a+rX', dir])
  chmodSync(dir, 0o755)

  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    console.log(line)
  }
  const problems: string[] = []
  const check = (ok: boolean, line: string) => {
    say(`- ${ok ? 'PASS' : 'FAIL'} ${line}`)
    if (!ok) problems.push(line)
  }
  const suffix = process.pid
  const names = {
    mimir: `nexgile-apply-check-mimir-${suffix}`,
    loki: `nexgile-apply-check-loki-${suffix}`,
    grafana: `nexgile-apply-check-grafana-${suffix}`,
    k3s: `nexgile-apply-check-k3s-${suffix}`,
    collector: `nexgile-apply-check-collector-${suffix}`,
  }
  const started: string[] = []
  const run = (name: string, argvRun: string[]) => {
    const r = docker(['run', '-d', '--rm', '--name', name, ...argvRun])
    if (r.status !== 0) throw new Error(`docker run ${name}: ${r.stderr.trim()}`)
    started.push(name)
  }
  const kubectl = (args: string[], stdin?: string) => {
    const r = docker(['exec', '-i', names.k3s, 'kubectl', ...args], stdin)
    return { status: r.status ?? 1, stdout: r.stdout ?? '', output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
  }
  const kubeJson = (args: string[]): Json => {
    const r = kubectl([...args, '--show-managed-fields', '-o', 'json'])
    if (r.status !== 0) throw new Error(`kubectl ${args.join(' ')}: ${r.output.slice(0, 300)}`)
    return JSON.parse(r.stdout) as Json
  }
  const ns = COLLECTOR.namespace
  const objectNames = ['configmap', 'daemonset', 'service', 'networkpolicy'].map((kind) => `${kind}/${COLLECTOR.name}`)
  const versions = () => kubeJson(['get', '--namespace', ns, ...objectNames]).items.map((o: Json) => `${o.kind}@${o.metadata.resourceVersion}`).join(' ')

  // k3s's node cannot start the collector's pod: its secrets come through the Secrets Store CSI driver and AWS (#580 A).
  // `kubectl rollout status` is answered here: the DaemonSet's controller took this generation and put a pod on every
  // node, and that pod waits for nothing but the CSI driver. Section 4 of the report runs the pod's container itself.
  const rolloutStandIn = (): { status: number; output: string } => {
    let state = 'no DaemonSet'
    for (const until = Date.now() + 120_000; Date.now() < until; Bun.sleepSync(2000)) {
      const ds = kubeJson(['get', '--namespace', ns, `daemonset/${COLLECTOR.name}`])
      const pods = kubeJson(['get', 'pods', '--namespace', ns, '--selector', `app.kubernetes.io/name=${COLLECTOR.name}`]).items as Json[]
      const events = kubeJson(['get', 'events', '--namespace', ns]).items as Json[]
      const waitsForCsi = (pod: Json) =>
        events.some((e) => e.involvedObject?.name === pod.metadata.name && e.reason === 'FailedMount' && String(e.message).includes('driver name secrets-store.csi.k8s.io not found'))
      const s = ds.status ?? {}
      state = `generation ${ds.metadata.generation}, observed ${s.observedGeneration}, ${s.updatedNumberScheduled ?? 0} of ${s.desiredNumberScheduled ?? 0} nodes have this generation's pod, ${pods.filter(waitsForCsi).length} of ${pods.length} pods wait for the CSI driver`
      if (s.observedGeneration === ds.metadata.generation && s.desiredNumberScheduled > 0 && s.updatedNumberScheduled === s.desiredNumberScheduled && pods.length === s.desiredNumberScheduled && pods.every((p) => p.status?.phase === 'Pending' && waitsForCsi(p))) {
        return { status: 0, output: `stand-in for kubectl rollout status: ${state}` }
      }
    }
    return { status: 1, output: `stand-in for kubectl rollout status: ${state}` }
  }
  const kubectlRuns: string[] = []
  const runner: CommandRunner = (args, stdin) => {
    if (args[0] !== 'kubectl') return { status: 127, output: `apply-check runs no ${args[0]}` }
    kubectlRuns.push(args.join(' '))
    if (args[1] === 'rollout') return rolloutStandIn()
    const r = kubectl(args.slice(1), stdin)
    return { status: r.status, output: r.output }
  }

  const mimir = `http://127.0.0.1:${CHECK_PORTS.mimir}`
  const loki = `http://127.0.0.1:${CHECK_PORTS.loki}`
  const grafana = `http://127.0.0.1:${CHECK_PORTS.grafana}`
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
  const staging = JSON.parse(await Bun.file(join(ROOT, 'infra', 'deploy', 'environments', 'staging.json')).text()) as { region: string }
  const smToken = `apply-check-sm-${crypto.randomUUID()}`
  const sm = fakeSyntheticMonitoring(smToken)
  try {
    say(`# apply.ts against a local Mimir, Loki, Grafana and Kubernetes (${new Date().toISOString()})`)
    say('')
    say(`Images: ${Object.values(CHECK_IMAGES).join(', ')}. Commit ${sha}.`)
    say('')
    run(names.mimir, ['-p', `127.0.0.1:${CHECK_PORTS.mimir}:9009`, '--tmpfs', '/data:uid=10001', '-v', `${dir}/mimir.yaml:/etc/check/mimir.yaml:ro`, CHECK_IMAGES.mimir, '-config.file=/etc/check/mimir.yaml'])
    run(names.loki, ['-p', `127.0.0.1:${CHECK_PORTS.loki}:3100`, '-v', `${dir}/loki.yaml:/etc/check/loki.yaml:ro`, CHECK_IMAGES.loki, '-config.file=/etc/check/loki.yaml'])
    run(names.grafana, [
      ...['-p', `127.0.0.1:${CHECK_PORTS.grafana}:3000`, '-p', `127.0.0.1:${CHECK_PORTS.lgtmLoki}:3100`],
      ...['-p', `127.0.0.1:${CHECK_PORTS.lgtmTempo}:3200`, '-p', `127.0.0.1:${CHECK_PORTS.lgtmPrometheus}:9090`],
      CHECK_IMAGES.grafana,
    ])
    // k3s runs a kubelet, hence privileged. fail-cgroupv1=false: Kubernetes 1.35+ refuses a cgroup v1 host, which some
    // CI runners and cloud sandboxes still are. The eviction thresholds: this machine's free disk is not a node's.
    run(names.k3s, [
      '--privileged',
      CHECK_IMAGES.k3s,
      ...['server', '--disable=traefik,metrics-server,servicelb,coredns,local-storage', '--kubelet-arg=fail-cgroupv1=false'],
      '--kubelet-arg=eviction-hard=nodefs.available<1Gi,imagefs.available<1Gi',
    ])
    await waitFor('Mimir', `${mimir}/ready`, 120_000)
    await waitFor('Loki', `${loki}/ready`, 120_000)
    await waitFor('Grafana', `${grafana}/api/health`, 180_000)
    const node = await poll(
      async () => kubectl(['get', 'nodes', '-o', 'jsonpath={range .items[*]}{.metadata.name} {.status.conditions[?(@.type=="Ready")].status}{end}']).stdout.trim(),
      (v) => v.endsWith(' True'),
      120_000,
    )
    if (!node.endsWith(' True')) throw new Error(`k3s's node was not ready within 120 s (${node || 'no node'})`)
    const nodeName = node.split(' ')[0]!
    const module = kubectl(['apply', '-f', '-'], MODULE_OBJECTS)
    if (module.status !== 0) throw new Error(`the otel-collector module's objects: ${module.output}`)

    // The deploy's Grafana credential: a service account with the Editor role and a token of its own
    const admin = { authorization: `Basic ${Buffer.from('admin:admin').toString('base64')}`, 'content-type': 'application/json' }
    const account = (await (await fetch(`${grafana}/api/serviceaccounts`, { method: 'POST', headers: admin, body: JSON.stringify({ name: 'nexgile-deploy', role: 'Editor' }) })).json()) as { id: number }
    const token = (await (await fetch(`${grafana}/api/serviceaccounts/${account.id}/tokens`, { method: 'POST', headers: admin, body: JSON.stringify({ name: 'apply-check' }) })).json()) as { key: string }
    if (!token.key) throw new Error('Grafana made no service account token')

    const env = {
      // Grafana Cloud's OTLP gateway and instance: only their shape matters to `apply.ts collector`; section 6 points the
      // collector at otel-lgtm's gateway instead
      NEXGILE_OBS_OTLP_URL: 'https://otlp-gateway.apply-check.invalid/otlp',
      NEXGILE_OBS_OTLP_USER: '100001',
      NEXGILE_OBS_MIMIR_URL: mimir,
      NEXGILE_OBS_MIMIR_USER: 'anonymous',
      NEXGILE_OBS_LOKI_URL: loki,
      NEXGILE_OBS_LOKI_USER: 'anonymous',
      NEXGILE_OBS_ALERTMANAGER_URL: mimir,
      NEXGILE_OBS_TOKEN: 'local-stand-in',
      NEXGILE_OBS_GRAFANA_URL: grafana,
      NEXGILE_OBS_GRAFANA_TOKEN: token.key,
      NEXGILE_ALERTS_PAGE_WEBHOOK_URL: 'http://127.0.0.1:19092/page',
      NEXGILE_ALERTS_TICKET_WEBHOOK_URL: 'http://127.0.0.1:19092/ticket',
      NEXGILE_OBS_SM_URL: sm.url,
      NEXGILE_OBS_SM_TOKEN: smToken,
      NEXGILE_STAGING_DOMAIN: STAGING_DOMAIN,
      NEXGILE_STAGING_FRAMES_DOMAIN: STAGING_FRAMES_DOMAIN,
      GITHUB_SHA: sha,
      GITHUB_REPOSITORY: 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode',
    }
    const out: string[] = []
    const applyRun = async (args: string[]) => {
      out.length = 0
      const code = await apply(args, { env, run: runner, log: (l) => out.push(l), error: (l) => out.push(`error: ${l}`) })
      return { code, text: out.join('\n') }
    }

    say('## 1. `apply.ts all --env staging`')
    say('')
    const first = await applyRun(['all', '--env', 'staging'])
    say('```')
    say(first.text.split('\n').filter((l) => !l.startsWith('  ') || l.includes('rollout status')).join('\n'))
    say('```')
    say('')
    check(first.code === 0, `exit ${first.code}`)

    const files = deployableRuleFiles(ROOT)
    for (const [kind, base, url] of [['prometheus', '/prometheus/config/v1/rules', mimir], ['loki', '/loki/api/v1/rules', loki]] as const) {
      // An empty ruler answers 404 (Loki) or {} (Mimir)
      const r = await fetch(`${url}${base}`)
      const held = (r.ok ? (Bun.YAML.parse(await r.text()) ?? {}) : {}) as Record<string, RuleGroup[]>
      const wanted = files.filter((f) => f.kind === kind)
      const wantedGroups = wanted.flatMap((f) => f.groups.map((g) => `${namespaceOf(f)}/${g.name}`)).sort()
      const heldGroups = Object.entries(held).flatMap(([namespace, gs]) => (Array.isArray(gs) ? gs : []).map((g) => `${namespace}/${g.name}`)).sort()
      const rules = Object.values(held).flatMap((gs) => (Array.isArray(gs) ? gs : [])).reduce((n, g) => n + g.rules.length, 0)
      check(canonical(heldGroups) === canonical(wantedGroups), `${kind === 'loki' ? 'Loki' : 'Mimir'}'s ruler holds the ${wantedGroups.length} groups of ${wanted.length} files (${rules} rules), and nothing else`)
    }
    const am = await fetch(`${mimir}/api/v1/alerts`)
    const amHeld = am.ok ? (Bun.YAML.parse(await am.text()) as { alertmanager_config: string }).alertmanager_config : ''
    const rendered = renderAlertmanagerConfig({ pageUrl: env.NEXGILE_ALERTS_PAGE_WEBHOOK_URL, ticketUrl: env.NEXGILE_ALERTS_TICKET_WEBHOOK_URL })
    check(am.ok && canonical(Bun.YAML.parse(amHeld)) === canonical(Bun.YAML.parse(rendered)), "Mimir's Alertmanager holds the rendered routing")
    // Mimir starts the tenant's Alertmanager at its next poll of the stored configuration (406 until then)
    let amStatus = 0
    for (const until = Date.now() + 60_000; Date.now() < until; await Bun.sleep(2000)) {
      amStatus = (await fetch(`${mimir}/alertmanager/api/v2/status`, { headers: { accept: 'application/json' } })).status
      if (amStatus === 200) break
    }
    check(amStatus === 200, `Mimir's Alertmanager runs it (GET /alertmanager/api/v2/status answered ${amStatus})`)
    const bearer = { authorization: `Bearer ${token.key}` }
    const search = (await (await fetch(`${grafana}/api/search?type=dash-db&folderUIDs=nexgile`, { headers: bearer })).json()) as Array<{ uid: string; title: string }>
    const uids = dashboardFiles().map((d) => d.uid).sort()
    check(canonical(search.map((s) => s.uid).sort()) === canonical(uids), `Grafana's folder nexgile holds the ${uids.length} dashboards: ${search.map((s) => s.title).sort().join(', ')}`)
    const marks = (await (await fetch(`${grafana}/api/annotations?tags=deploy&tags=staging`, { headers: bearer })).json()) as Array<{ text: string }>
    check(marks.length === 1 && marks[0]!.text === `Deploy of ${sha.slice(0, 12)} to staging`, `the deploy marker is there: "${marks[0]?.text ?? 'none'}"`)
    const objects = kubeJson(['get', '--namespace', ns, ...objectNames]).items as Json[]
    const applied = objects.filter((o) => (o.metadata.managedFields ?? []).some((f: Json) => f.manager === 'nexgile-deploy' && f.operation === 'Apply'))
    check(applied.length === 4, `Kubernetes 1.37 holds the collector's ${applied.map((o) => o.kind).join(', ')}, applied server-side by nexgile-deploy in ${ns} (Pod Security: privileged, the module's label)`)
    check(kubectlRuns.length === 2 && kubectlRuns[0]!.startsWith('kubectl apply --server-side') && kubectlRuns[1]!.startsWith('kubectl rollout status'), `apply.ts ran \`${kubectlRuns.map((r) => r.split(' ').slice(0, 3).join(' ')).join('`, then `')}\``)
    const origin = `https://app.${STAGING_DOMAIN}`
    const held = sm.checks.map((c) => `${c.job} ${c.target}`).sort()
    const tls = tlsChecks({ app: origin, frames: `https://frames.${STAGING_FRAMES_DOMAIN}` })
    const wantedChecks = [...CHECKS.map((c) => `${c.job} ${origin}${c.path}`), ...tls.map((c) => `${c.job} ${c.target}`)].sort()
    check(canonical(held) === canonical(wantedChecks), `Synthetic Monitoring holds the ${wantedChecks.length} checks: ${held.join(', ')}`)
    const isTls = (c: { job: string }) => tls.some((t) => t.job === c.job)
    check(sm.checks.every((c) => c.frequency === (isTls(c) ? 300_000 : 60_000) && canonical(c.probes) === canonical([7, 12, 30]) && c.job.startsWith(JOB_PREFIX)), 'each from Frankfurt, London and Mumbai (probes 7, 12, 30), the k6 checks every 60 s and the certificate checks every 300 s')
    check(sm.checks.filter(isTls).every((c) => canonical(c.settings) === canonical({ http: HTTP_SETTINGS })), `the certificate checks are HTTP checks: ${canonical(HTTP_SETTINGS)}`)
    for (const c of sm.checks.filter((x) => !isTls(x))) {
      const kind = c.settings.browser ? 'browser' : 'scripted'
      const script = Buffer.from((c.settings.browser ?? c.settings.scripted)!.script, 'base64').toString('utf8')
      const file = `${c.job}.js`
      writeFileSync(join(dir, file), script, { mode: 0o644 })
      const inspect = spawnSync('docker', ['run', '--rm', '--network', 'none', '--user', `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`, '-v', `${dir}/${file}:/scripts/${file}:ro`, K6_IMAGE, 'inspect', `/scripts/${file}`], { encoding: 'utf8', timeout: 120_000 })
      const thresholds = inspect.status === 0 ? Object.keys((JSON.parse(inspect.stdout) as { thresholds?: Record<string, unknown> }).thresholds ?? {}) : []
      check(
        inspect.status === 0 && script.includes(`'${origin}'`) && !script.includes('{{BASE_URL}}') && canonical(thresholds) === canonical(['checks']),
        `${c.job}'s ${kind} script, as uploaded, names ${origin} and k6 ${K6_IMAGE.split('@')[0]!.split(':')[1]} parses it (threshold ${thresholds.join(', ') || 'none'})${inspect.status === 0 ? '' : `: ${inspect.stderr.trim().slice(0, 200)}`}`,
      )
    }
    const smWrites = () => sm.requests.filter((r) => !r.startsWith('GET ')).length
    const smWritesBefore = smWrites()
    const versionsBefore = versions()

    say('')
    say('## 2. Both rulers evaluate every group')
    say('')
    const evaluated = await poll(
      async () => {
        const all: Array<{ who: string; groups: PromRules['data']['groups'] }> = []
        for (const [who, url] of [['Mimir', mimir], ['Loki', loki]] as const) {
          const r = await fetch(`${url}/prometheus/api/v1/rules`)
          all.push({ who, groups: r.ok ? ((await r.json()) as PromRules).data.groups : [] })
        }
        return all
      },
      (all) => all.every((e) => e.groups.length > 0 && e.groups.every((g) => !g.lastEvaluation.startsWith('0001-'))),
      120_000,
    )
    for (const { who, groups } of evaluated) {
      const rules = groups.flatMap((g) => g.rules)
      const failed = rules.filter((r) => r.health === 'err' || (r.lastError ?? '') !== '')
      check(groups.length > 0 && groups.every((g) => !g.lastEvaluation.startsWith('0001-')), `${who} evaluated all ${groups.length} groups`)
      check(failed.length === 0, `${who}: ${rules.length} rules, ${failed.length} failed to evaluate${failed.map((r) => `; ${r.name}: ${r.lastError}`).join('')}`)
    }

    say('')
    say('## 3. A second deploy, and the runner-promote gate')
    say('')
    const second = await applyRun(['all', '--env', 'staging'])
    say('```')
    say(second.text.split('\n').filter((l) => !l.startsWith('  ') || l.includes('rollout status')).join('\n'))
    say('```')
    say('')
    check(second.code === 0 && /metrics ruler: 0 created, 0 changed, \d+ unchanged, 0 deleted/.test(second.text) && /log ruler: 0 created, 0 changed, \d+ unchanged, 0 deleted/.test(second.text) && second.text.includes('alertmanager: configuration unchanged'), 'nothing changed in either ruler or in Alertmanager')
    check(second.text.includes(`synthetics: 0 added, 0 updated, ${CHECKS.length + 2} unchanged, 0 deleted`) && smWrites() === smWritesBefore, `no synthetic check written (${smWrites() - smWritesBefore} writes to Synthetic Monitoring)`)
    const versionsAfter = versions()
    check(versionsAfter === versionsBefore, `no Kubernetes object changed, so no pod rolled (${versionsAfter})`)
    const gate = await applyRun(['runner-alerts', '--env', 'staging'])
    say('```')
    say(gate.text)
    say('```')
    say('')
    check(gate.code === 0, `runner-alerts exit ${gate.code}: Mimir parsed the query and no runner alert fired`)

    say('')
    say("## 4. The collector's container, as the DaemonSet runs it")
    say('')
    const ds = kubeJson(['get', '--namespace', ns, `daemonset/${COLLECTOR.name}`])
    const configMap = kubeJson(['get', '--namespace', ns, `configmap/${COLLECTOR.name}`])
    const pod = ds.spec.template.spec as Json
    const host = join(dir, 'node')
    const volumes: Record<string, string> = {}
    for (const v of pod.volumes as Json[]) {
      const d = join(host, v.name)
      mkdirSync(d, { recursive: true })
      volumes[v.name] = d
      if (v.configMap) for (const [file, text] of Object.entries(configMap.data as Record<string, string>)) writeFileSync(join(d, file), text, { mode: 0o644 })
      // The checkpoints directory: written by the container's root, which has no capability to pass another owner's mode
      if (v.hostPath) chmodSync(d, 0o777)
    }
    const caCert = docker(['exec', names.k3s, 'cat', '/var/lib/rancher/k3s/server/tls/server-ca.crt']).stdout
    const secrets = (pod.volumes as Json[]).find((v) => v.csi)
    if (!secrets) throw new Error('the DaemonSet mounts no CSI secrets volume')
    // Stand-in values in the files the SecretProviderClass would write; the internal listener's certificate is a real
    // one (k3s's CA), since the scrape configuration loads it
    writeFileSync(join(volumes[secrets.name]!, SECRET_FILES.otlpToken), 'stand-in-otlp-token', { mode: 0o644 })
    writeFileSync(join(volumes[secrets.name]!, SECRET_FILES.metricsToken), 'stand-in-metrics-token', { mode: 0o644 })
    writeFileSync(join(volumes[secrets.name]!, SECRET_FILES.internalTlsCert), caCert, { mode: 0o644 })
    const serviceAccountDir = join(dir, 'serviceaccount')
    mkdirSync(serviceAccountDir)
    const saToken = kubectl(['create', 'token', COLLECTOR.name, '--namespace', ns, '--duration=1h'])
    if (saToken.status !== 0) throw new Error(`kubectl create token: ${saToken.output}`)
    writeFileSync(join(serviceAccountDir, 'token'), saToken.stdout.trim(), { mode: 0o644 })
    writeFileSync(join(serviceAccountDir, 'ca.crt'), caCert, { mode: 0o644 })
    writeFileSync(join(serviceAccountDir, 'namespace'), ns, { mode: 0o644 })
    const lgtmIp = containerIp(names.grafana)
    const collectorArgs = dockerRunArgs(pod, {
      node: nodeName,
      volumes,
      serviceAccountDir,
      apiServer: { host: containerIp(names.k3s), port: 6443 },
      ports: { [COLLECTOR.otlpPort]: CHECK_PORTS.collectorOtlp, [COLLECTOR.healthPort]: CHECK_PORTS.collectorHealth },
      override: { GRAFANA_CLOUD_OTLP_ENDPOINT: `http://${lgtmIp}:4318` },
    })
    const flags = collectorArgs.flatMap((a, i) => (['--user', '--security-opt', '--cap-drop', '--memory'].includes(a) ? [`${a} ${collectorArgs[i + 1]}`] : a === '--read-only' ? [a] : []))
    say(`The DaemonSet the API server holds, run on node ${nodeName} as \`docker run ${flags.join(' ')}\` with its image, arguments, environment and mounts; the secrets are stand-in files and otel-lgtm's gateway (http://${lgtmIp}:4318) stands in for Grafana Cloud's.`)
    say('')
    const started4 = docker(['run', '-d', '--name', names.collector, ...collectorArgs])
    if (started4.status !== 0) throw new Error(`docker run the collector: ${started4.stderr.trim()}`)
    started.push(names.collector)
    const health = `http://127.0.0.1:${CHECK_PORTS.collectorHealth}${pod.containers[0].readinessProbe.httpGet.path}`
    const ready = async () => {
      try {
        return (await fetch(health)).status
      } catch {
        return 0
      }
    }
    const readyStatus = await poll(ready, (s) => s === 200, 60_000)
    check(readyStatus === 200, `the readiness probe (GET ${pod.containers[0].readinessProbe.httpGet.path} on the health port) answers ${readyStatus}`)

    const runId = `apply-check-${suffix}-${Date.now()}`
    const traceId = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex')
    const now = BigInt(Date.now()) * 1_000_000n
    const span = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'nexgile-platform-api' } }] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString('hex'),
                  name: 'GET /v1/apply-check',
                  kind: 2,
                  startTimeUnixNano: String(now),
                  endTimeUnixNano: String(now + 5_000_000n),
                  attributes: [
                    { key: 'user.email', value: { stringValue: 'a.person@example.com' } },
                    { key: 'nexgile.note', value: { stringValue: `${runId} for a.person@example.com` } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }
    const sent = await fetch(`http://127.0.0.1:${CHECK_PORTS.collectorOtlp}/v1/traces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(span) })
    check(sent.status === 200, `OTLP over HTTP on ${COLLECTOR.otlpPort} took a span (${sent.status})`)
    // A platform-api pod's log file as the kubelet writes it (CRI lines), created after the collector started
    const logDir = join(volumes['pod-logs']!, 'nexgile-platform-api_platform-api-5d8f7-x2k4q_7f1c2a9e', 'platform-api')
    mkdirSync(logDir, { recursive: true })
    const logFile = join(logDir, '0.log')
    const cri = (stream: string, text: string) => `${new Date().toISOString()} ${stream} F ${text}\n`
    const jsonLine = (level: string, msg: string) => JSON.stringify({ ts: new Date().toISOString(), level, service: 'nexgile-platform-api', msg, requestId: 'r-1' })
    writeFileSync(logFile, cri('stdout', jsonLine('error', `${runId} token ghp_abcdefghijklmnop1234 for a.person@example.com`)) + cri('stderr', `${runId} panic before the logger started`), { mode: 0o644 })

    const tempo = `http://127.0.0.1:${CHECK_PORTS.lgtmTempo}/api/v2/traces/${traceId}`
    const trace = await poll(
      async () => {
        const r = await fetch(tempo).catch(() => null)
        return r?.ok ? ((await r.json()) as Json) : null
      },
      (t) => (t?.trace?.resourceSpans?.length ?? 0) > 0,
      90_000,
    )
    const attrs = (list: Json[] = []) => Object.fromEntries(list.map((a) => [a.key, a.value?.stringValue]))
    const traceResource = attrs(trace?.trace?.resourceSpans?.[0]?.resource?.attributes)
    const spanAttributes = attrs(trace?.trace?.resourceSpans?.[0]?.scopeSpans?.[0]?.spans?.[0]?.attributes)
    check(
      traceResource['deployment.environment'] === 'staging' && traceResource['cloud.region'] === staging.region && traceResource['k8s.node.name'] === nodeName && traceResource['cloud.provider'] === 'aws',
      `the span reached Tempo with deployment.environment=${traceResource['deployment.environment']}, cloud.region=${traceResource['cloud.region']}, k8s.node.name=${traceResource['k8s.node.name']}`,
    )
    check(!('user.email' in spanAttributes) && spanAttributes['nexgile.note'] === `${runId} for [REDACTED_EMAIL]`, `its PII went before it left: user.email deleted, "${spanAttributes['nexgile.note'] ?? 'no note'}"`)

    const lokiLines = async () => {
      const q = new URLSearchParams({ query: `{service_name=~".+"} |= "${runId}"`, start: String((Date.now() - 600_000) * 1_000_000), limit: '100' })
      const r = await fetch(`http://127.0.0.1:${CHECK_PORTS.lgtmLoki}/loki/api/v1/query_range?${q}`).catch(() => null)
      const body = r?.ok ? ((await r.json()) as Json) : { data: { result: [] } }
      return (body.data.result as Json[]).flatMap((s) => (s.values as string[][]).map(([, line]) => ({ labels: s.stream as Record<string, string>, line: line! })))
    }
    const logs = await poll(lokiLines, (l) => l.length >= 2, 60_000)
    const structured = logs.find((l) => l.labels.service_name === 'nexgile-platform-api')
    const plain = logs.find((l) => l.labels.service_name === 'k8s/platform-api')
    check(
      structured?.line === `${runId} token ghp_[REDACTED] for [REDACTED_EMAIL]` && structured.labels.severity_text === 'error',
      `a JSON log line reached Loki masked, at its level: "${structured?.line ?? 'none'}" (${structured?.labels.severity_text ?? 'no level'})`,
    )
    check(
      structured?.labels.k8s_namespace_name === 'nexgile-platform-api' && structured.labels.k8s_pod_name === 'platform-api-5d8f7-x2k4q' && structured.labels.k8s_container_name === 'platform-api' && structured.labels.deployment_environment === 'staging' && structured.labels.cloud_region === staging.region,
      `named from its path and the node: namespace ${structured?.labels.k8s_namespace_name}, pod ${structured?.labels.k8s_pod_name}, container ${structured?.labels.k8s_container_name}, ${structured?.labels.deployment_environment}, ${structured?.labels.cloud_region}`,
    )
    check(plain?.line === `${runId} panic before the logger started`, `a line that is not JSON reached Loki as service ${plain?.labels.service_name ?? 'none'}`)
    const sentRecords = async () => {
      const q = new URLSearchParams({ query: `sum(otelcol_exporter_sent_log_records_total{exporter="otlp_http/grafana_cloud", deployment_environment="staging", k8s_node_name="${nodeName}"})` })
      const r = await fetch(`http://127.0.0.1:${CHECK_PORTS.lgtmPrometheus}/api/v1/query?${q}`).catch(() => null)
      const body = r?.ok ? ((await r.json()) as Json) : { data: { result: [] } }
      return Number(body.data.result[0]?.value?.[1] ?? 0)
    }
    const sentCount = await poll(sentRecords, (n) => n >= 2, 90_000)
    check(sentCount >= 2, `its own metrics reached Prometheus: otelcol_exporter_sent_log_records_total of node ${nodeName} in staging = ${sentCount}`)
    const errorLines = () => (docker(['logs', names.collector]).stderr ?? '').split('\n').filter((l) => /\terror\t|^E\d{4} |forbidden/.test(l))
    const errors = errorLines()
    check(errors.length === 0, `no error in the collector's log: pod discovery lists and watches pods through the API server as the ClusterRole allows${errors.length ? `; ${errors[0]!.slice(0, 200)}` : ''}`)

    // The node keeps the checkpoints: a restart reads on from where it stopped
    docker(['stop', '--time', '30', names.collector])
    appendFileSync(logFile, cri('stdout', jsonLine('info', `${runId} after the restart`)))
    docker(['start', names.collector])
    await poll(ready, (s) => s === 200, 60_000)
    const afterRestart = await poll(lokiLines, (l) => l.length >= 3, 60_000)
    await Bun.sleep(10_000)
    const settled = await lokiLines()
    const counts = new Map<string, number>()
    for (const l of settled) counts.set(l.line, (counts.get(l.line) ?? 0) + 1)
    check(afterRestart.length >= 3 && settled.length === 3 && [...counts.values()].every((n) => n === 1), `after a restart the new line arrived once and no earlier line again (${settled.length} lines in Loki)`)

    say('')
    say(problems.length === 0 ? 'Result: the backends took and evaluate everything apply.ts sends, and the collector runs as deployed.' : `Result: FAILED (${problems.length})`)
  } catch (err) {
    problems.push(err instanceof Error ? err.message : String(err))
    say(`- FAIL ${problems.at(-1)}`)
  } finally {
    sm.stop()
    if (keep) console.log(`[apply-check] --keep: left running ${started.join(', ')}`)
    else for (const name of started) docker(['rm', '-f', name])
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // The collector's checkpoints are its root's; without root here they stay until the next reboot clears tmp
      console.log(`[apply-check] left ${dir} (files the collector's root wrote)`)
    }
  }
  if (report) writeFileSync(report, `${lines.join('\n')}\n`)
  return problems.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
