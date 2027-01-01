/**
 * The platform's own adapter for hosted machines, `HostedRunnerProvider`, on the doubles of the two services that it knows: Fly.io's Machines API and the
 * API server of a Kubernetes cluster. `exists()` says what such a service has now and would ask money for, so a test can see that nothing is left.
 *
 * The runners are stand-ins that only answer their health port. They do not register, so `registers` is false.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as dockerEgress from '../../../../infra/runner/security/docker-egress.ts'
import { FakeFlyApi } from '../../src/modules/runners/providers/fly-fake-api.ts'
import { FLY_RUNTIME_CLASS, FLY_VOLUME_KEY_ID, FlyMachinesRunnerHost } from '../../src/modules/runners/providers/fly-machines-host.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from '../../src/modules/runners/providers/hosted-security.ts'
import { HostedRunnerProvider, volumeNameOf } from '../../src/modules/runners/providers/hosted.ts'
import { FakeKubernetesApi } from '../../src/modules/runners/providers/kubernetes-fake-api.ts'
import { KubernetesRunnerHost } from '../../src/modules/runners/providers/kubernetes-host.ts'
import { createRunnerCa, RunnerCaIssuer } from '../../src/modules/runners/providers/runner-ca.ts'
import type { RunnerProvider } from '../../src/modules/runners/provider.ts'
import type { RunnerHost } from '../../src/modules/runners/providers/runner-host.ts'

const SECURITY_DIR = resolve(import.meta.dir, '../../../../infra/runner/security')
const security = podSecurityFromProfile(JSON.parse(readFileSync(join(SECURITY_DIR, 'profile.json'), 'utf8')) as RunnerProfileShape)
const DIGEST = `sha256:${'ab'.repeat(32)}`

export interface HostedDouble {
  provider: RunnerProvider
  /** The image that its runners start from. */
  image: string
  write(workspaceId: string, path: string, text: string): void
  /** Null: no such file, or no such disk. */
  read(workspaceId: string, path: string): string | null
  /** The machine of a workspace ends by itself, as when it runs out of memory. */
  kill(workspaceId: string): void
  /** How many machines work now, with the gateways beside them. Fly.io keeps a machine that is stopped, a cluster does not. */
  working(): number
  exists(): Record<'machines' | 'volumes' | 'snapshots' | 'other', string[]>
  close(): void
}

function adapter(host: RunnerHost & { runnerDomain: string }, repository: string, more: { encryptionKeyId: string; runtimeClass: string; platform: string }): { provider: RunnerProvider; close: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'hosted-double-'))
  const ca = createRunnerCa({ commonName: 'test runner CA' })
  writeFileSync(join(dir, 'ca.crt'), ca.certPem)
  writeFileSync(join(dir, 'ca.key'), ca.keyPem)
  const provider = new HostedRunnerProvider({
    host, env: 'test', runnerPlatformUrl: more.platform, imageRepository: repository, encryptionKeyId: more.encryptionKeyId, runtimeClass: more.runtimeClass, security,
    tls: new RunnerCaIssuer({ certFile: join(dir, 'ca.crt'), keyFile: join(dir, 'ca.key') }), runnerDomain: host.runnerDomain, callTimeoutMs: 3_000, deleteConfirmMs: 5_000, pollMs: 20,
  })
  return { provider: Object.assign(provider, { registers: false }), close: () => rmSync(dir, { recursive: true, force: true }) }
}

export function flyDouble(): HostedDouble {
  const [runners, egress] = ['nexgile-test-runners', 'nexgile-test-egress']
  const fake = new FakeFlyApi([runners, egress], { health: true })
  // Fly.io moves the data of a fork after its answer
  fake.forkReads = 3
  const ports = (list: number[]) => list.map(port => ({ protocol: 'tcp', port }))
  fake.policies.set(runners, [{ id: 'p1', name: 'runner-ports', netpolSelector: { all: true }, rules: [{ action: 'allow', direction: 'egress', ports: ports([3128, 1]) }, { action: 'allow', direction: 'ingress', ports: ports([9100, 9101]) }] }])
  fake.policies.set(egress, [{ id: 'p2', name: 'gateway-ingress', netpolSelector: { all: true }, rules: [{ action: 'allow', direction: 'ingress', ports: ports([3128]) }] }])
  const host = new FlyMachinesRunnerHost({
    apiUrl: fake.url, runnersApp: runners, tokenFile: fake.tokenFile(runners), egressApp: egress, egressTokenFile: fake.tokenFile(egress), region: 'iad', encryptionKeyId: FLY_VOLUME_KEY_ID,
    init: readFileSync(join(SECURITY_DIR, 'fly-init.sh'), 'utf8'), egress: { module: dockerEgress }, resolve: async () => [], fetch: fake.fetch, gatewayWaitMs: 3_000, stopMarginMs: 1_000,
  })
  const { provider, close } = adapter(host, `registry.fly.io/${runners}`, { encryptionKeyId: FLY_VOLUME_KEY_ID, runtimeClass: FLY_RUNTIME_CLASS, platform: 'http://127.0.0.1:1' })
  const machineOf = (workspaceId: string) => [...fake.machines.values()].find(one => one.app === runners && one.state === 'started' && Object.values(one.config.metadata ?? {}).some(text => text.includes(workspaceId)))
  const disk = (workspaceId: string) => fake.volumes.get(machineOf(workspaceId)?.config.mounts?.[0]?.volume ?? '')
  return {
    provider,
    image: `registry.fly.io/${runners}@${DIGEST}`,
    write: (workspaceId, path, text) => void disk(workspaceId)!.files.set(`workspace/${path}`, text),
    read: (workspaceId, path) => disk(workspaceId)?.files.get(`workspace/${path}`) ?? null,
    kill: workspaceId => fake.exit(machineOf(workspaceId)!.id, { code: 137, oom: true }),
    working: () => [...fake.machines.values()].filter(({ state }) => state === 'started').length,
    exists: () => ({
      machines: [...fake.machines.values()].map(({ app, name }) => `${app}/${name}`),
      volumes: [...fake.volumes.values()].map(({ name }) => name).filter(name => !name.startsWith('cp_')),
      snapshots: [...fake.volumes.values()].map(({ name }) => name).filter(name => name.startsWith('cp_')),
      other: [],
    }),
    close: () => {
      fake.close()
      close()
    },
  }
}

export function kubernetesDouble(): HostedDouble {
  const fake = new FakeKubernetesApi()
  const host = new KubernetesRunnerHost({
    api: { url: fake.url, tokenFile: fake.tokenFile, caFile: fake.caFile }, namespace: 'nexgile-runners', region: 'test-region-1', storageClass: 'nexgile-runner-volumes', snapshotClass: 'nexgile-runner-volumes',
    service: 'nexgile-runners', userNamespaces: true, nodeProfiles: 'localhost', hostPool: { key: 'nexgile.com/host-pool', value: 'runners' }, reclaim: 'retain', restartWaitMs: 3_000,
    egress: { module: dockerEgress }, resolveHost: async () => ['10.96.200.10'],
  })
  const repository = 'registry.stub.invalid/nexgile-test/cloud-runner'
  const { provider, close } = adapter(host, repository, { encryptionKeyId: 'test-volume-key', runtimeClass: 'nexgile-runner', platform: 'http://127.0.0.1:8081' })
  const names = (kind: string) => fake.all(kind).map(one => (one.metadata as { name: string }).name)
  return {
    provider,
    image: `${repository}@${DIGEST}`,
    write: (workspaceId, path, text) => fake.writeFile(volumeNameOf(workspaceId), `workspace/${path}`, new TextEncoder().encode(text)),
    read: (workspaceId, path) => {
      const bytes = fake.readFile(volumeNameOf(workspaceId), `workspace/${path}`)
      return bytes ? new TextDecoder().decode(bytes) : null
    },
    kill: workspaceId => fake.crash(names('pods').find(pod => fake.claimOf(pod) === volumeNameOf(workspaceId))!),
    working: () => names('pods').length,
    exists: () => ({
      machines: names('pods'),
      volumes: [...names('persistentvolumeclaims'), ...names('persistentvolumes')],
      snapshots: [...names('volumesnapshots'), ...names('volumesnapshotcontents')],
      other: [...names('secrets'), ...names('services'), ...names('networkpolicies')],
    }),
    close: () => {
      fake.close()
      close()
    },
  }
}
