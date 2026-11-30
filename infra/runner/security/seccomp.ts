/**
 * The runner's seccomp profile (RUN-09 step 2), made from Docker's default profile.
 *
 * Base: `seccomp/default.json` of github.com/moby/profiles at `seccomp/v0.2.4`, the version Docker Engine
 * 29.9.3 builds in (`go version -m $(which dockerd)` lists `github.com/moby/profiles/seccomp v0.2.4`). The copy
 * in `seccomp/docker-default-v0.2.4.json` is byte for byte that file (Apache-2.0, Copyright The Moby Authors);
 * its SHA-256 is DOCKER_DEFAULT_SHA256.
 *
 * Read from the profile itself, not from the table at https://docs.docker.com/engine/security/seccomp/: the
 * table says `clone` is gated by CAP_SYS_ADMIN "except CLONE_NEWUSER" and `unshare` is blocked "with the
 * exception of `unshare --user`", but v0.2.4's `clone` rule masks CLONE_NEWUSER too (0x7E020000) and lists
 * `unshare` only under CAP_SYS_ADMIN. A container without capabilities therefore cannot create a user
 * namespace, so bubblewrap fails ("No permissions to create a new namespace").
 *
 * The change is one added rule (RUNNER_NAMESPACE_RULE). Every upstream rule stays as it is, so:
 * - `clone3` is still answered with ENOSYS without CAP_SYS_ADMIN: seccomp cannot read the flags in the
 *   structure its argument points to, and glibc and bubblewrap fall back to `clone` (moby/moby#42836);
 * - `bpf`, `perf_event_open`, `keyctl`, `add_key`, `request_key`, `kexec_load`, `init_module`,
 *   `finit_module`, `delete_module`, `open_by_handle_at` and `userfaultfd` stay refused (EPERM), because a
 *   runner has no capability;
 * - `ptrace` stays allowed (kernel 4.8 and later, as upstream): seccomp cannot tell a child from another
 *   process. Tracing only descendants is the host's Yama setting (`kernel.yama.ptrace_scope` 1), which the
 *   profile requires (profile.json `host.yamaPtraceScope`), and RUN-16's PID namespace hides the runner.
 */

import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

export const SECURITY_DIR = import.meta.dir
export const DOCKER_DEFAULT_FILE = join(SECURITY_DIR, 'seccomp', 'docker-default-v0.2.4.json')
export const DOCKER_DEFAULT_VERSION = 'github.com/moby/profiles/seccomp v0.2.4 (Docker Engine 29.9.3)'
export const DOCKER_DEFAULT_SHA256 = '785b2429264afba4d594320337cb17f144f3c7d51585f9805eef72e28f4f9334'
export const RUNNER_SECCOMP_FILE = join(SECURITY_DIR, 'seccomp-runner.json')

export interface SeccompRule {
  names: string[]
  action: string
  errnoRet?: number
  args?: Array<{ index: number; value: number; valueTwo?: number; op: string }>
  comment?: string
  includes?: { caps?: string[]; arches?: string[]; minKernel?: string }
  excludes?: { caps?: string[]; arches?: string[]; minKernel?: string }
}

export interface SeccompProfile {
  defaultAction: string
  defaultErrnoRet?: number
  archMap?: Array<{ architecture: string; subArchitectures: string[] }>
  syscalls: SeccompRule[]
}

/**
 * The syscalls bubblewrap needs to build its sandbox, and `chroot`, with which Chromium's sandbox (RUN-06) shuts
 * its zygote into an empty directory inside its own user namespace (upstream allows `chroot` only with
 * CAP_SYS_CHROOT, so without this Chromium aborts with "Zygote process exited prematurely ... (namespace
 * sandbox)"). Without CAP_SYS_ADMIN and CAP_SYS_CHROOT in the container's own user namespace, the kernel lets
 * them act only inside a user namespace the process created, so they change nothing the runner or the host sees.
 */
export const NAMESPACE_SYSCALLS = ['clone', 'unshare', 'setns', 'mount', 'umount', 'umount2', 'pivot_root', 'chroot'] as const

/** Syscalls that must stay refused for a process without capabilities (checked by the tests and check 11). */
export const REFUSED_SYSCALLS = [
  'bpf', 'perf_event_open', 'keyctl', 'add_key', 'request_key', 'kexec_load', 'kexec_file_load',
  'init_module', 'finit_module', 'delete_module', 'open_by_handle_at', 'userfaultfd',
] as const

export const RUNNER_NAMESPACE_RULE: SeccompRule = {
  names: [...NAMESPACE_SYSCALLS],
  action: 'SCMP_ACT_ALLOW',
  comment: 'RUN-09: bubblewrap (RUN-16) creates user, mount, PID and network namespaces in the runner, and Chromium\'s sandbox (RUN-06) chroots inside its own. Without CAP_SYS_ADMIN and CAP_SYS_CHROOT these act only inside a new user namespace.',
}

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Docker's default profile with the runner's one added rule, placed after the upstream rules. */
export function buildRunnerSeccomp(upstream: SeccompProfile): SeccompProfile {
  return { ...upstream, syscalls: [...upstream.syscalls, RUNNER_NAMESPACE_RULE] }
}

/** The file content of seccomp-runner.json: tab-indented like Docker's own file, with a final newline. */
export function runnerSeccompText(upstreamText: string = readFileSync(DOCKER_DEFAULT_FILE, 'utf8')): string {
  return `${JSON.stringify(buildRunnerSeccomp(JSON.parse(upstreamText) as SeccompProfile), null, '\t')}\n`
}

/**
 * The rules that apply to `name` for a container with no capabilities on `arch`, as Docker reads them: a
 * rule that `includes` capabilities is left out, one that `excludes` CAP_SYS_ADMIN is kept. Rules with an
 * argument filter are left out too, so a masked `clone` rule does not count as allowing `clone`.
 */
export function unconditionalRules(profile: SeccompProfile, name: string, arch = 'amd64'): SeccompRule[] {
  return profile.syscalls.filter(rule => rule.names.includes(name)
    && !rule.includes?.caps?.length
    && !(rule.includes?.arches?.length && !rule.includes.arches.includes(arch))
    && !rule.excludes?.arches?.includes(arch)
    && !rule.args?.length)
}

/** The action for `name` without argument filters: its one unconditional rule's, else the default. */
export function unconditionalAction(profile: SeccompProfile, name: string, arch = 'amd64'): { action: string; errnoRet?: number } {
  const rules = unconditionalRules(profile, name, arch)
  const actions = new Set(rules.map(rule => `${rule.action}:${rule.errnoRet ?? ''}`))
  if (actions.size > 1) throw new Error(`${name} has rules with different actions: ${[...actions].join(', ')}`)
  const rule = rules[0]
  return rule ? { action: rule.action, errnoRet: rule.errnoRet } : { action: profile.defaultAction, errnoRet: profile.defaultErrnoRet }
}
