/**
 * The security settings every hosted runner gets (OPS-11 step 3): RUN-09's profile (`infra/runner/security/
 * profile.json`) in the provider-neutral form `RunnerHost` takes, which is the field set of RUN-09's Kubernetes form
 * (`pod-security.yaml`). A Kubernetes host copies the fields one for one; a microVM service maps what it has and refuses
 * a sandbox it cannot isolate as asked (OPS-11 M2).
 *
 * `podSecurityFromProfile` reads the profile's shape without importing RUN-09's code (platform-api does not import
 * `infra/`); `hosted-security.test.ts` checks the result against `profile.json` and `pod-security.yaml`.
 * `checkPodSecurity` refuses anything weaker, so a provider is never built with a profile that lets a runner run as
 * root, keep a capability, share a host namespace or mount the service account token.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface RunnerPodSecurity {
  runAsUser: number
  runAsGroup: number
  fsGroup: number
  runAsNonRoot: true
  /** Kubernetes `hostUsers: false`: the runner runs in its own user namespace. */
  hostUsers: false
  hostNetwork: false
  hostPID: false
  hostIPC: false
  automountServiceAccountToken: false
  enableServiceLinks: false
  privileged: false
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilitiesDrop: readonly ['ALL']
  /** bubblewrap's new /proc needs it (RUN-09 README); only valid with `hostUsers: false`. */
  procMount: 'Unmasked'
  /** The kubelet's localhost seccomp profile (RUN-09's `seccomp-runner.json`, installed as this name). */
  seccompLocalhostProfile: string
  appArmorLocalhostProfile: string
  /** Memory-backed scratch folders and their sizes. */
  tmpfs: ReadonlyArray<{ path: string; sizeBytes: number }>
}

/** The fields of RUN-09's profile.json this needs (a structural subset, so nothing is imported from infra/). */
export interface RunnerProfileShape {
  user: { uid: number; gid: number; runAsNonRoot: boolean }
  rootFilesystem: string
  capabilities: { drop: readonly string[]; add: readonly string[] }
  noNewPrivileges: boolean
  privileged: boolean
  hostNetwork: boolean
  hostPID: boolean
  hostIPC: boolean
  seccomp: { localhostProfile: string }
  apparmor: { profile: string }
  procMount: string
  podUserNamespace: boolean
  serviceAccountToken: boolean
  tmpfs: ReadonlyArray<{ path: string; sizeBytes: number }>
}

export function podSecurityFromProfile(p: RunnerProfileShape): RunnerPodSecurity {
  const security: RunnerPodSecurity = {
    runAsUser: p.user.uid,
    runAsGroup: p.user.gid,
    fsGroup: p.user.gid,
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
    seccompLocalhostProfile: p.seccomp.localhostProfile,
    appArmorLocalhostProfile: p.apparmor.profile,
    tmpfs: p.tmpfs.map((t) => ({ path: t.path, sizeBytes: t.sizeBytes })),
  }
  // Every field above is fixed to the strict value; refuse a profile that asked for less instead of quietly
  // tightening it, so a changed profile.json is noticed here and not in production.
  const weaker: string[] = []
  if (!p.user.runAsNonRoot || p.user.uid < 1000 || p.user.gid < 1000) weaker.push('user')
  if (p.rootFilesystem !== 'read-only') weaker.push('rootFilesystem')
  if (p.capabilities.drop.join(',') !== 'ALL' || p.capabilities.add.length > 0) weaker.push('capabilities')
  if (!p.noNewPrivileges) weaker.push('noNewPrivileges')
  if (p.privileged) weaker.push('privileged')
  if (p.hostNetwork || p.hostPID || p.hostIPC) weaker.push('host namespaces')
  if (!p.podUserNamespace) weaker.push('podUserNamespace')
  if (p.serviceAccountToken) weaker.push('serviceAccountToken')
  if (p.procMount !== 'unmasked') weaker.push('procMount')
  if (weaker.length > 0) throw new Error(`the runner security profile is weaker than OPS-11 allows: ${weaker.join(', ')}`)
  checkPodSecurity(security)
  return security
}

/**
 * RUN-09's profile from its folder (`profile.json`; RUNNER_DOCKER_SECURITY_DIR, which the `kubernetes` provider reads
 * too), in the strict form; throws naming the folder when it is missing or weaker.
 */
export function loadRunnerPodSecurity(dir: string): RunnerPodSecurity {
  const file = join(dir, 'profile.json')
  let profile: RunnerProfileShape
  try {
    profile = JSON.parse(readFileSync(file, 'utf8')) as RunnerProfileShape
  } catch {
    throw new Error(`RUNNER_DOCKER_SECURITY_DIR (${dir}) has no readable profile.json: point it at RUN-09's infra/runner/security folder`)
  }
  return podSecurityFromProfile(profile)
}

const PROFILE_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/
const TMPFS_PATHS = new Set(['/tmp', '/run/nexgile'])

/** Throws when `s` is not the strict form above (a hand-built value, or one a later change loosened). */
export function checkPodSecurity(s: RunnerPodSecurity): void {
  const problems: string[] = []
  if (!Number.isInteger(s.runAsUser) || s.runAsUser < 1000 || !Number.isInteger(s.runAsGroup) || s.runAsGroup < 1000) problems.push('runAsUser and runAsGroup must be 1000 or more')
  if (s.fsGroup !== s.runAsGroup) problems.push('fsGroup must equal runAsGroup')
  const fixed: Array<[keyof RunnerPodSecurity, unknown]> = [
    ['runAsNonRoot', true],
    ['hostUsers', false],
    ['hostNetwork', false],
    ['hostPID', false],
    ['hostIPC', false],
    ['automountServiceAccountToken', false],
    ['enableServiceLinks', false],
    ['privileged', false],
    ['allowPrivilegeEscalation', false],
    ['readOnlyRootFilesystem', true],
    ['procMount', 'Unmasked'],
  ]
  for (const [key, value] of fixed) if (s[key] !== value) problems.push(`${key} must be ${String(value)}`)
  if (s.capabilitiesDrop.length !== 1 || s.capabilitiesDrop[0] !== 'ALL') problems.push('capabilitiesDrop must be [ALL]')
  if (!PROFILE_NAME.test(s.seccompLocalhostProfile)) problems.push('seccompLocalhostProfile must name a profile')
  if (!PROFILE_NAME.test(s.appArmorLocalhostProfile)) problems.push('appArmorLocalhostProfile must name a profile')
  for (const t of s.tmpfs) {
    if (!TMPFS_PATHS.has(t.path)) problems.push(`tmpfs ${t.path} is not one of ${[...TMPFS_PATHS].join(', ')}`)
    if (!Number.isInteger(t.sizeBytes) || t.sizeBytes <= 0 || t.sizeBytes > 4 * 1024 ** 3) problems.push(`tmpfs ${t.path} must be from 1 byte to 4 GiB`)
  }
  if (problems.length > 0) throw new Error(`hosted runner security: ${problems.join('; ')}`)
}
