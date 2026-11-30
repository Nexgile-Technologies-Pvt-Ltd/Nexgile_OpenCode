/**
 * OPS-11: the hosted runners' security settings are RUN-09's profile (infra/runner/security/profile.json) and match
 * its Kubernetes form (pod-security.yaml) field by field; anything weaker is refused.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkPodSecurity, podSecurityFromProfile, type RunnerPodSecurity, type RunnerProfileShape } from './hosted-security.ts'

const SECURITY_DIR = resolve(import.meta.dir, '../../../../../../infra/runner/security')
const profile = JSON.parse(readFileSync(resolve(SECURITY_DIR, 'profile.json'), 'utf-8')) as RunnerProfileShape
const pod = (Bun.YAML.parse(readFileSync(resolve(SECURITY_DIR, 'pod-security.yaml'), 'utf-8')) as Array<Record<string, any>>)[0]!
const security = podSecurityFromProfile(profile)

const SIZE: Record<string, number> = { Gi: 1024 ** 3, Mi: 1024 ** 2 }
const bytesOf = (limit: string) => Number(limit.slice(0, -2)) * SIZE[limit.slice(-2)]!

describe('podSecurityFromProfile', () => {
  test('is the strict form: non-root, own user namespace, no host namespaces, no token, no privilege, read-only root', () => {
    expect(security).toEqual({
      runAsUser: 10001,
      runAsGroup: 10001,
      fsGroup: 10001,
      runAsNonRoot: true,
      hostUsers: false,
      hostNetwork: false,
      hostPID: false,
      hostIPC: false,
      automountServiceAccountToken: false,
      enableServiceLinks: false,
      privileged: false,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      capabilitiesDrop: ['ALL'],
      procMount: 'Unmasked',
      seccompLocalhostProfile: 'nexgile-runner.json',
      appArmorLocalhostProfile: 'nexgile-runner',
      tmpfs: [
        { path: '/tmp', sizeBytes: 1073741824 },
        { path: '/run/nexgile', sizeBytes: 1048576 },
      ],
    })
  })

  test("matches RUN-09's pod-security.yaml field by field", () => {
    const spec = pod.spec
    const container = spec.containers[0].securityContext
    expect(pod.kind).toBe('Pod')
    expect({ hostUsers: spec.hostUsers, hostNetwork: spec.hostNetwork, hostPID: spec.hostPID, hostIPC: spec.hostIPC, automountServiceAccountToken: spec.automountServiceAccountToken, enableServiceLinks: spec.enableServiceLinks }).toEqual({
      hostUsers: security.hostUsers,
      hostNetwork: security.hostNetwork,
      hostPID: security.hostPID,
      hostIPC: security.hostIPC,
      automountServiceAccountToken: security.automountServiceAccountToken,
      enableServiceLinks: security.enableServiceLinks,
    })
    for (const ctx of [spec.securityContext, container]) {
      expect(ctx.runAsUser).toBe(security.runAsUser)
      expect(ctx.runAsGroup).toBe(security.runAsGroup)
      expect(ctx.runAsNonRoot).toBe(true)
      expect(ctx.seccompProfile).toEqual({ type: 'Localhost', localhostProfile: security.seccompLocalhostProfile })
      expect(ctx.appArmorProfile).toEqual({ type: 'Localhost', localhostProfile: security.appArmorLocalhostProfile })
    }
    expect(spec.securityContext.fsGroup).toBe(security.fsGroup)
    expect({ privileged: container.privileged, allowPrivilegeEscalation: container.allowPrivilegeEscalation, readOnlyRootFilesystem: container.readOnlyRootFilesystem, procMount: container.procMount, drop: container.capabilities.drop, add: container.capabilities.add }).toEqual({
      privileged: false,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      procMount: security.procMount,
      drop: ['ALL'],
      add: undefined,
    })
    // The tmpfs folders are the pod's memory-backed emptyDirs, same paths and sizes.
    const mounts = Object.fromEntries(spec.containers[0].volumeMounts.map((m: { name: string; mountPath: string }) => [m.name, m.mountPath]))
    const memory = spec.volumes.filter((v: { emptyDir?: { medium?: string } }) => v.emptyDir?.medium === 'Memory').map((v: { name: string; emptyDir: { sizeLimit: string } }) => ({ path: mounts[v.name], sizeBytes: bytesOf(v.emptyDir.sizeLimit) }))
    expect(memory).toEqual([...security.tmpfs])
  })

  const weaker: Array<[string, (p: RunnerProfileShape) => RunnerProfileShape]> = [
    ['user', (p) => ({ ...p, user: { ...p.user, uid: 0 } })],
    ['user', (p) => ({ ...p, user: { ...p.user, runAsNonRoot: false } })],
    ['rootFilesystem', (p) => ({ ...p, rootFilesystem: 'read-write' })],
    ['capabilities', (p) => ({ ...p, capabilities: { drop: ['ALL'], add: ['NET_ADMIN'] } })],
    ['capabilities', (p) => ({ ...p, capabilities: { drop: ['NET_RAW'], add: [] } })],
    ['noNewPrivileges', (p) => ({ ...p, noNewPrivileges: false })],
    ['privileged', (p) => ({ ...p, privileged: true })],
    ['host namespaces', (p) => ({ ...p, hostNetwork: true })],
    ['host namespaces', (p) => ({ ...p, hostPID: true })],
    ['podUserNamespace', (p) => ({ ...p, podUserNamespace: false })],
    ['serviceAccountToken', (p) => ({ ...p, serviceAccountToken: true })],
    ['procMount', (p) => ({ ...p, procMount: 'default' })],
  ]
  for (const [field, change] of weaker) {
    test(`a profile weaker in ${field} is refused`, () => {
      expect(() => podSecurityFromProfile(change(structuredClone(profile)))).toThrow(field)
    })
  }
})

describe('checkPodSecurity', () => {
  const loosened: Array<[string, Partial<Record<keyof RunnerPodSecurity, unknown>>]> = [
    ['hostUsers', { hostUsers: true }],
    ['automountServiceAccountToken', { automountServiceAccountToken: true }],
    ['allowPrivilegeEscalation', { allowPrivilegeEscalation: true }],
    ['readOnlyRootFilesystem', { readOnlyRootFilesystem: false }],
    ['runAsUser', { runAsUser: 0 }],
    ['fsGroup', { fsGroup: 0 }],
    ['capabilitiesDrop', { capabilitiesDrop: [] }],
    ['seccompLocalhostProfile', { seccompLocalhostProfile: 'unconfined profile' }],
    ['tmpfs /data', { tmpfs: [{ path: '/data', sizeBytes: 1024 }] }],
    ['tmpfs /tmp', { tmpfs: [{ path: '/tmp', sizeBytes: 64 * 1024 ** 3 }] }],
  ]
  for (const [what, change] of loosened) {
    test(`refuses a hand-built value with ${what} loosened`, () => {
      expect(() => checkPodSecurity({ ...security, ...change } as RunnerPodSecurity)).toThrow('hosted runner security')
    })
  }

  test('accepts the profile form', () => {
    expect(() => checkPodSecurity(security)).not.toThrow()
  })
})
