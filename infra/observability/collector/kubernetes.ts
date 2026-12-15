/**
 * The environment's collector in its cluster (OPS-04 step 2): the objects the deploy applies with each release
 * (`apply.ts collector`), in the namespace OpenTofu's otel-collector module makes. That module owns what needs more
 * than the deploy's rights: the namespace, the service account, the cluster role that lists pods (the Prometheus
 * receiver finds the platform-api pods on its node), the Pod Identity role and the SecretProviderClass that mounts the
 * three secret files below. These objects are the rest:
 * - the ConfigMap with `collector/<env>.yaml`, as it is;
 * - the DaemonSet `nexgile-otel-collector`, one pod on every node (runner hosts included: it tolerates every taint),
 *   which reads `/var/log/pods` read-only (as root, every capability dropped: the kubelet's log files are root's) and
 *   keeps its log checkpoints on the node; its pods roll when the configuration or a setting changes;
 * - the Service `nexgile-otel-collector` on 4318, to the collector on the sender's own node (`internalTrafficPolicy:
 *   Local`), which platform-api (`OTEL_EXPORTER_OTLP_ENDPOINT`) and the runners (`RUNNER_OTLP_ENDPOINT`) send to;
 * - the NetworkPolicy: OTLP only from the senders' namespaces, the health port for the kubelet's probes.
 */
import { createHash } from 'node:crypto'

export const COLLECTOR = {
  namespace: 'nexgile-observability',
  name: 'nexgile-otel-collector',
  /** The OpenTelemetry Collector contrib distribution, the version the local profile runs (grafana/otel-lgtm 0.41.2). */
  image: 'otel/opentelemetry-collector-contrib:0.165.0@sha256:e40d61f10c9a617cca1ffd1be4d7e2b3a4b0f0001798ff07e58cabe82e618cea',
  otlpPort: 4318,
  healthPort: 13133,
  /** The pod's memory limit; the configuration's memory_limiter keeps the collector under 80% of it. */
  memoryLimit: '512Mi',
} as const

/** Where the SecretProviderClass mounts each secret (the module's `secret_files`) and the configuration reads it. */
export const SECRETS_DIR = '/etc/nexgile-otelcol/secrets'
export const SECRET_FILES = {
  otlpToken: 'grafana-cloud-otlp-token',
  metricsToken: 'platform-metrics-token',
  /** The internal listener's own certificate (public): the collector trusts exactly that certificate. */
  internalTlsCert: 'internal-tls-cert',
} as const
export const CONFIG_DIR = '/etc/nexgile-otelcol/config'
export const CHECKPOINTS_DIR = '/var/lib/nexgile-otelcol'

/** The namespaces whose pods send OTLP to the collector. */
export const SENDER_NAMESPACES = ['nexgile-platform-api', 'nexgile-knowledge-extract', 'nexgile-runners'] as const

export interface CollectorSettings {
  env: 'staging' | 'production'
  /** The cloud region (infra/deploy/environments/<env>.json), a resource attribute of everything it sends. */
  region: string
  /** collector/<env>.yaml. */
  config: string
  /** Grafana Cloud's OTLP gateway and the stack's instance id (#580 D). */
  otlpEndpoint: string
  otlpInstanceId: string
  /** The name in the internal listener's certificate: api-service's internal address without the port. */
  internalTlsName: string
}

const LABELS = { 'app.kubernetes.io/name': COLLECTOR.name, 'app.kubernetes.io/part-of': 'nexgile-cloud' }

/** Why the settings cannot be applied, or null. */
export function settingsProblem(s: CollectorSettings): string | null {
  let url: URL
  try {
    url = new URL(s.otlpEndpoint)
  } catch {
    return 'the OTLP endpoint is not a URL'
  }
  if (url.protocol !== 'https:') return 'the OTLP endpoint must be https'
  if (!/^\d+$/.test(s.otlpInstanceId)) return 'the OTLP instance id is a number'
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(s.region)) return `${s.region} is not a region`
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s.internalTlsName)) return `${s.internalTlsName} is not a host name`
  const config = Bun.YAML.parse(s.config) as { processors?: Record<string, { attributes?: Array<{ key: string; value: string }> }> }
  const named = config?.processors?.['resource/environment']?.attributes?.find((a) => a.key === 'deployment.environment')?.value
  if (named !== s.env) return `the configuration names ${named ?? 'no'} environment, not ${s.env}`
  return null
}

/** The four objects, in the order they are applied. */
export function collectorObjects(s: CollectorSettings): Array<Record<string, unknown>> {
  const problem = settingsProblem(s)
  if (problem) throw new Error(problem)
  const { namespace, name } = COLLECTOR
  const metadata = (extra: Record<string, unknown> = {}) => ({ name, namespace, labels: { ...LABELS, 'nexgile.com/env': s.env }, ...extra })
  const env = [
    { name: 'K8S_NODE_NAME', valueFrom: { fieldRef: { fieldPath: 'spec.nodeName' } } },
    { name: 'PLATFORM_INTERNAL_TLS_NAME', value: s.internalTlsName },
    { name: 'GRAFANA_CLOUD_OTLP_ENDPOINT', value: s.otlpEndpoint },
    { name: 'GRAFANA_CLOUD_OTLP_INSTANCE_ID', value: s.otlpInstanceId },
    // resource_detection's env detector; deployment.environment comes from the configuration
    { name: 'OTEL_RESOURCE_ATTRIBUTES', value: `cloud.provider=aws,cloud.region=${s.region},k8s.node.name=$(K8S_NODE_NAME)` },
    // The Go runtime's soft limit under the pod's limit, so garbage collection starts before memory_limiter refuses
    { name: 'GOMEMLIMIT', value: '400MiB' },
  ]
  // A change to the configuration or a setting rolls the pods; the secrets roll with the CSI driver's rotation
  const rollout = createHash('sha256').update(JSON.stringify({ config: s.config, env })).digest('hex')
  return [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: metadata(), data: { 'config.yaml': s.config } },
    {
      apiVersion: 'apps/v1',
      kind: 'DaemonSet',
      metadata: metadata(),
      spec: {
        selector: { matchLabels: { 'app.kubernetes.io/name': name } },
        updateStrategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 1 } },
        template: {
          metadata: { labels: { ...LABELS, 'nexgile.com/env': s.env }, annotations: { 'nexgile.com/rollout': rollout } },
          spec: {
            serviceAccountName: name,
            automountServiceAccountToken: true,
            // Every node, the runner hosts and platform-api's pool included
            tolerations: [{ operator: 'Exists' }],
            terminationGracePeriodSeconds: 30,
            securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
            containers: [
              {
                name: 'otel-collector',
                image: COLLECTOR.image,
                args: [`--config=${CONFIG_DIR}/config.yaml`],
                env,
                ports: [
                  { name: 'otlp-http', containerPort: COLLECTOR.otlpPort, protocol: 'TCP' },
                  { name: 'health', containerPort: COLLECTOR.healthPort, protocol: 'TCP' },
                ],
                readinessProbe: { httpGet: { path: '/ready', port: 'health' }, periodSeconds: 10 },
                livenessProbe: { httpGet: { path: '/ready', port: 'health' }, periodSeconds: 30, failureThreshold: 4 },
                resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { memory: COLLECTOR.memoryLimit } },
                securityContext: {
                  // The kubelet's log files are root's (0640); root with no capability reads them and nothing else
                  runAsUser: 0,
                  runAsGroup: 0,
                  runAsNonRoot: false,
                  allowPrivilegeEscalation: false,
                  readOnlyRootFilesystem: true,
                  capabilities: { drop: ['ALL'] },
                },
                volumeMounts: [
                  { name: 'config', mountPath: CONFIG_DIR, readOnly: true },
                  { name: 'secrets', mountPath: SECRETS_DIR, readOnly: true },
                  { name: 'pod-logs', mountPath: '/var/log/pods', readOnly: true },
                  { name: 'checkpoints', mountPath: CHECKPOINTS_DIR },
                ],
              },
            ],
            volumes: [
              { name: 'config', configMap: { name } },
              { name: 'secrets', csi: { driver: 'secrets-store.csi.k8s.io', readOnly: true, volumeAttributes: { secretProviderClass: name } } },
              { name: 'pod-logs', hostPath: { path: '/var/log/pods', type: 'Directory' } },
              { name: 'checkpoints', hostPath: { path: CHECKPOINTS_DIR, type: 'DirectoryOrCreate' } },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: metadata(),
      spec: {
        selector: { 'app.kubernetes.io/name': name },
        internalTrafficPolicy: 'Local',
        ports: [{ name: 'otlp-http', port: COLLECTOR.otlpPort, targetPort: 'otlp-http', protocol: 'TCP' }],
      },
    },
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: metadata(),
      spec: {
        podSelector: { matchLabels: { 'app.kubernetes.io/name': name } },
        policyTypes: ['Ingress'],
        ingress: [
          {
            from: [{ namespaceSelector: { matchExpressions: [{ key: 'kubernetes.io/metadata.name', operator: 'In', values: [...SENDER_NAMESPACES] }] } }],
            ports: [{ protocol: 'TCP', port: COLLECTOR.otlpPort }],
          },
          // The kubelet's probes; the health endpoint says only whether the collector runs
          { ports: [{ protocol: 'TCP', port: COLLECTOR.healthPort }] },
        ],
      },
    },
  ]
}

/** The objects as one Kubernetes List, which `kubectl apply -f -` reads. */
export function collectorManifest(s: CollectorSettings): string {
  return `${JSON.stringify({ apiVersion: 'v1', kind: 'List', items: collectorObjects(s) }, null, 2)}\n`
}
