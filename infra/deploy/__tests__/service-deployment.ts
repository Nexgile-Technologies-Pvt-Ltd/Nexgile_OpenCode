/**
 * platform-api's Deployment as api-service/aws makes it (infra/tofu/modules/api-service/aws/main.tf): its identity,
 * hosts, environment, secrets volume, probes and ports. The task tests build tasks from it and run the cluster's
 * admission policy against it.
 */
import type { Deployment } from '../task.ts'

export const SERVICE = 'platform-api'
export const NAMESPACE = 'nexgile-platform-api'
export const IMAGE = '111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/platform-api@sha256:0f2b8d1bf41c3c0e6d0a4f1b3f3a3b8f2e5e8c6d7a9b0c1d2e3f405162738495'

export function serviceDeployment(): Deployment & Record<string, unknown> {
  const labels = { 'app.kubernetes.io/name': 'nexgile-platform-api', 'app.kubernetes.io/part-of': 'nexgile-cloud' }
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: SERVICE, namespace: NAMESPACE, labels },
    spec: {
      replicas: 1,
      selector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-platform-api' } },
      template: {
        metadata: { labels },
        spec: {
          serviceAccountName: SERVICE,
          automountServiceAccountToken: true,
          enableServiceLinks: false,
          terminationGracePeriodSeconds: 60,
          nodeSelector: { 'nexgile.com/host-pool': SERVICE },
          tolerations: [{ key: 'nexgile.com/host-pool', operator: 'Equal', value: SERVICE, effect: 'NoSchedule' }],
          topologySpreadConstraints: [
            { maxSkew: 1, topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'DoNotSchedule', labelSelector: { matchLabels: { 'app.kubernetes.io/name': 'nexgile-platform-api' } } },
          ],
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [
            {
              name: SERVICE,
              image: IMAGE,
              imagePullPolicy: 'IfNotPresent',
              ports: [
                { name: 'http', containerPort: 8080, protocol: 'TCP' },
                { name: 'internal', containerPort: 8081, protocol: 'TCP' },
              ],
              env: [
                { name: 'NEXGILE_ENV', value: 'staging' },
                { name: 'PLATFORM_PORT', value: '8080' },
                { name: 'DATABASE_URL_FILE', value: '/run/secrets/nexgile/DATABASE_URL' },
              ],
              resources: { requests: { cpu: '1', memory: '2Gi' }, limits: { cpu: '1', memory: '2Gi' } },
              livenessProbe: { httpGet: { path: '/healthz', port: 'http' }, periodSeconds: 10, failureThreshold: 3 },
              readinessProbe: { httpGet: { path: '/readyz', port: 'http' }, periodSeconds: 5, failureThreshold: 2 },
              securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ['ALL'] } },
              volumeMounts: [
                { name: 'tmp', mountPath: '/tmp' },
                { name: 'secrets', mountPath: '/run/secrets/nexgile', readOnly: true },
              ],
            },
          ],
          volumes: [
            { name: 'tmp', emptyDir: { sizeLimit: '1Gi' } },
            { name: 'secrets', csi: { driver: 'secrets-store.csi.k8s.io', readOnly: true, volumeAttributes: { secretProviderClass: SERVICE } } },
          ],
        },
      },
    },
  }
}
