/**
 * The runner security profile (RUN-09 step 1): how every runner provider must start a cloud runner.
 *
 * `profile.json` is the data; this file is its schema (written out as `profile.schema.json` by
 * `bun infra/runner/security/generate.ts`) and the loader the providers use (PLT-07's Docker provider through
 * `docker-run-args.ts`, OPS-11's production provider through `pod-security.yaml`). Values that are the point
 * of the profile (no root, no capability, no privilege escalation, nothing of the host) are fixed by the
 * schema itself, so a change to them fails validation instead of passing review unnoticed.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'

export const PROFILE_FILE = join(import.meta.dir, 'profile.json')
export const PROFILE_SCHEMA_FILE = join(import.meta.dir, 'profile.schema.json')

const MountOption = z.enum(['rw', 'exec', 'noexec', 'nosuid', 'nodev'])

const Tmpfs = z.object({
  path: z.string().regex(/^\/[a-z0-9/_-]+$/),
  sizeBytes: z.number().int().positive(),
  /** Every option is written out: Docker adds `noexec` to a tmpfs unless `exec` is given. */
  options: z.array(MountOption).min(1),
  uid: z.number().int().positive().optional(),
  gid: z.number().int().positive().optional(),
}).strict()

export const RunnerSecurityProfileSchema = z.object({
  $schema: z.string().optional(),
  version: z.literal(1),
  name: z.literal('runner'),
  user: z.object({
    uid: z.number().int().min(1000),
    gid: z.number().int().min(1000),
    runAsNonRoot: z.literal(true),
  }).strict(),
  rootFilesystem: z.literal('read-only'),
  capabilities: z.object({
    drop: z.array(z.literal('ALL')).length(1),
    add: z.array(z.string()).max(0),
  }).strict(),
  noNewPrivileges: z.literal(true),
  privileged: z.literal(false),
  hostNetwork: z.literal(false),
  hostPID: z.literal(false),
  hostIPC: z.literal(false),
  ipc: z.literal('private'),
  seccomp: z.object({
    /** Next to profile.json; Docker takes its path, Kubernetes the copy in the kubelet's seccomp folder */
    file: z.literal('seccomp-runner.json'),
    localhostProfile: z.literal('nexgile-runner.json'),
    base: z.string().min(1),
  }).strict(),
  apparmor: z.object({
    profile: z.literal('nexgile-runner'),
    file: z.literal('apparmor-runner'),
  }).strict(),
  /**
   * bubblewrap's `--proc` mounts a new /proc, which the kernel allows only where the container's /proc is
   * fully visible, so the runtime's masked paths must go (Docker `systempaths=unconfined`, Kubernetes
   * `procMount: Unmasked`). The AppArmor profile refuses the masked files by path instead.
   */
  procMount: z.literal('unmasked'),
  /** Kubernetes: `procMount: Unmasked` needs the pod in a user namespace (`hostUsers: false`). */
  podUserNamespace: z.literal(true),
  resources: z.object({
    /** CPU, memory, PIDs and disk come from PLT-07's resource class, set by the provider */
    from: z.literal('resource-class'),
    setBy: z.literal('provider'),
    /** swap equal to memory: none */
    swap: z.literal('none'),
  }).strict(),
  tmpfs: z.array(Tmpfs).min(1),
  volume: z.object({
    path: z.literal('/data'),
    options: z.array(MountOption).min(1),
    sizeFrom: z.literal('resource-class'),
    setBy: z.literal('provider'),
  }).strict(),
  /** Nothing else is mounted; never these */
  forbiddenMounts: z.array(z.string().min(1)).min(1),
  serviceAccountToken: z.literal(false),
  network: z.object({
    default: z.literal('deny'),
    reachable: z.array(z.enum(['egress-gateway', 'platform-api-internal', 'otlp-collector'])).min(1),
  }).strict(),
  host: z.object({
    seccomp: z.literal('required'),
    apparmor: z.literal('required-outside-development'),
    userNamespaces: z.literal('required'),
    /** `kernel.yama.ptrace_scope`: 1 or more, so a command can trace only its own descendants */
    yamaPtraceScope: z.number().int().min(1).max(3),
  }).strict(),
}).strict()

export type RunnerSecurityProfile = z.infer<typeof RunnerSecurityProfileSchema>

/** Reads and validates profile.json; throws with zod's message naming the field. */
export function loadRunnerSecurityProfile(file: string = PROFILE_FILE): RunnerSecurityProfile {
  return RunnerSecurityProfileSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
}

/** The JSON Schema written to profile.schema.json */
export function runnerSecurityProfileJsonSchema(): Record<string, unknown> {
  return {
    ...z.toJSONSchema(RunnerSecurityProfileSchema, { target: 'draft-2020-12' }),
    $id: 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/infra/runner/security/profile.schema.json',
    title: 'Cloud runner security profile (RUN-09)',
  }
}

export function profileSchemaText(): string {
  return `${JSON.stringify(runnerSecurityProfileJsonSchema(), null, 2)}\n`
}
