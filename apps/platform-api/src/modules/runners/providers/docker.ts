/**
 * `DockerRunnerProvider` (PLT-07 step 4): runners as containers on the local Docker daemon, for development and the
 * local stack. Startup refuses it in staging and production (`config.ts`): it publishes ports on loopback, writes the
 * bootstrap token to a host file and sets no TLS variables.
 *
 * - The `docker` CLI is run with an argument array (`Bun.spawn(['docker', …])`, never a shell), as the repository
 *   does for `gh`. Names, labels and arguments hold ids only, never a value a person typed.
 * - Volume `nexgile-ws-<workspaceId>` mounted at `/data`, `nosuid,nodev` as RUN-09's profile asks (`profile.json`'s
 *   `volume.options`, which it leaves to the provider). `--mount type=volume` takes no mount flags, and a local volume
 *   bound from a folder (`o=bind,nosuid,nodev`) comes up without them (the kernel ignores them on a bind), so the
 *   workspace's volume is a local overlay volume with `nosuid,nodev` (`ensureWorkspaceVolume`). Its layers are three
 *   plain volumes, `nexgile-layer-<workspaceId>-lower` (empty), `-upper` (the files) and `-work` (overlayfs's own), at the
 *   daemon's paths (`docker volume inspect`'s Mountpoint), so they hold on Docker Desktop's VM too, and only the daemon
 *   writes and removes them (the runner's files are uid 10001's, overlayfs's work folder is root's). Docker mounts the
 *   overlay while a container uses it; the files stay in `-upper` across stop and wake, and `deleteVolume` removes all
 *   four. A plain volume of that name (made before this, or by Docker itself for a missing name) is refused, never
 *   mounted without the flags, and a daemon that cannot mount the overlay fails with `OVERLAY_MOUNT_FAILED`'s message.
 *   No volume here has a size limit, so `sizeGiB` is not enforced (staging's provider sizes it).
 * - The volume of a thread's machine (MCH-1) is the same overlay on a copy of its workspace's files in place of the empty
 *   folder (`docker-copies.ts`).
 * - Container `nexgile-runner-<runnerInstanceId>` (the provider ref) on `RUNNER_DOCKER_NETWORK`, created when missing.
 * - Limits `--cpus`, `--memory`, `--memory-swap` (equal to `--memory`) and `--pids-limit` always come from the resource
 *   class. `security.dockerArgs` may not set them, nor the name, network, ports or privileges.
 * - RPC (9100) and health (9101) ports are published on 127.0.0.1 only. `status` reads them back with `docker container
 *   inspect`, which reports the same bindings as `docker port`, in the call that reads the state.
 * - Security: `runnerSecurity` (the `security` option) is what `runnerSpec` gives every spec. `providerFor` passes
 *   RUN-09's profile (docker-security.ts): no root, no capability, a read-only root, RUN-09's seccomp and AppArmor
 *   profiles and an unmasked /proc, without which bubblewrap cannot start and, since RUN-16, the runner never becomes
 *   ready. Its `dockerArgs` include RUN-09's tmpfs mounts; with `security.profile` `none` (the default, for tests
 *   with the stub) RUN-02's tmpfs mounts `/tmp` and `/run/nexgile` are added instead. On a host with AppArmor and
 *   RUN-09's profile not loaded the start fails with `APPARMOR_NOT_LOADED`'s message.
 * - Fake GitHub over HTTPS: in development only, when `RUNNER_DOCKER_DEV_GH_CA_FILE` exists, the runner gets
 *   `NEXGILE_DEV_GH_HOST`, `NEXGILE_DEV_GH_CA_FILE` and a read-only bind mount of that public certificate, and the
 *   fake's `host:port`s join `NEXGILE_EGRESS_ALLOWED_DOMAINS` (`withDevGithubEgress`, also in the gateway's copy).
 *   When the file is missing, `runner_dev_gh_ca_missing` is logged once and none of these is added.
 * - Fake GitLab over HTTPS (RUN-19, `cloud:dev --gitlab=fake`): in development only, when
 *   `RUNNER_DOCKER_DEV_GITLAB_CA_FILE` exists, the runner gets a read-only bind mount of that public certificate,
 *   `NEXGILE_DEV_GITLAB_HOST` and `NEXGILE_DEV_GITLAB_CA_FILE` (its Git trusts the certificate for that address only)
 *   and `NODE_EXTRA_CA_CERTS` (its GitLab calls). The connection's host reaches the egress list through
 *   `reachableFromRunner` (env.ts). A missing file is normal (no `--gitlab=fake`) and adds nothing.
 * - Bootstrap token: written to `<RUNNER_DOCKER_BOOTSTRAP_DIR>/<runnerInstanceId>/runner-credential` (parent 0700,
 *   folder 0755, file 0644), bind-mounted read-only at `/run/nexgile-bootstrap`, named by
 *   `NEXGILE_RUNNER_CREDENTIAL_FILE`. `onRunning` empties the folder, and `stop`, `delete` and `wake` remove it: removing
 *   it under a running container left `/run/nexgile-bootstrap` on a deleted folder, where bubblewrap cannot mount the
 *   tmpfs that hides it, so a sandboxed command that had seen the folder a moment before failed. The token is never
 *   part of an argument, an environment value, a label or a log line.
 * - `reachableFromRunner` replaces a loopback host (127.0.0.0/8, `localhost`, `[::1]`) with `host.docker.internal`,
 *   keeping everything else. On Linux the runner gets `--add-host=host.docker.internal:host-gateway`.
 * - `wake` removes the stopped container and creates a new one from the new spec on the same volume.
 * - Egress gateway seam (RUN-09): once `registerDockerEgress` has been called, `create` and `wake` start the
 *   workspace's gateway first (telling it the runner's alias and its RPC and health ports) and attach the runner only
 *   to the gateway's `--internal` network, with its proxy variables and the alias `runner` (the gateway outlives a
 *   wake, and a woken runner has a new container name). Docker publishes no port of a container on an internal
 *   network, so the runner publishes none: the gateway publishes them and relays to `runner`, and `status` asks the
 *   gateway for those host ports (`ports`) instead of reading the runner's. `delete` stops the gateway.
 * - Every method is idempotent and safe to call concurrently on one ref: "no such container" counts as done, a name
 *   conflict on `create` returns the existing container, and a removal already in progress is waited for.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { NexgileEnv } from '../../../config.ts'
import type { Logger } from '../../../observability/logger.ts'
import { DockerVolumeCopies } from './docker-copies.ts'
import { NoKvm, type kvmArgs } from './docker-kvm.ts'
import { checkCopyRef, VolumeCopyError, type VolumeCopies } from '../volume-copies.ts'
import { RESOURCE_CLASSES, type ManagedRunner, type RunnerPhase, type RunnerProvider, type RunnerSecuritySpec, type RunnerSpec, type RunnerStatus } from '../provider.ts'

export const RPC_PORT = 9100
export const HEALTH_PORT = 9101
export const BOOTSTRAP_MOUNT = '/run/nexgile-bootstrap'
export const BOOTSTRAP_FILE_NAME = 'runner-credential'
export const CREDENTIAL_FILE = `${BOOTSTRAP_MOUNT}/${BOOTSTRAP_FILE_NAME}`
export const DEV_GH_HOST = 'host.docker.internal:4112'
export const DEV_GH_CA_TARGET = '/etc/nexgile-dev/fake-github-ca.pem'
/** RUN-19: OPS-01's fake GitLab (`NEXGILE_DEV_GITLAB_PORT`, 4111) as a runner container reaches it. */
export const DEV_GITLAB_HOST = 'host.docker.internal:4111'
export const DEV_GITLAB_CA_TARGET = '/etc/nexgile-dev/fake-gitlab-ca.pem'
/** RUN-02's tmpfs mounts, used when `security.profile` is `none`. */
export const RUNNER_TMPFS: readonly string[] = Object.freeze(['/tmp:rw,nosuid,nodev,size=1g', '/run/nexgile:rw,nosuid,nodev,noexec,size=1m,uid=10001,gid=10001'])
export const CONTAINER_PREFIX = 'nexgile-runner-'
/** RUN-09's egress gateway: its container and network are `nexgile-egress-<workspace>`, labelled with the workspace. */
export const EGRESS_PREFIX = 'nexgile-egress-'
export const EGRESS_LABEL = 'nexgile.egress.workspace'
export const VOLUME_PREFIX = 'nexgile-ws-'
/** The plain volumes a workspace volume's overlay is made of: `nexgile-layer-<workspaceId>-<layer>`. */
export const LAYER_PREFIX = 'nexgile-layer-'
export const VOLUME_LAYERS = Object.freeze(['lower', 'upper', 'work'] as const)
export type VolumeLayer = (typeof VOLUME_LAYERS)[number]
/** `profile.json`'s `volume.options` besides `rw`: the flags the workspace volume is mounted with. */
export const VOLUME_MOUNT_FLAGS: readonly string[] = Object.freeze(['nosuid', 'nodev'])

/** Ids are UUIDs; anything else never reaches a `docker` argument or a path. */
const ID = /^[0-9a-fA-F][0-9a-fA-F-]{0,63}$/
/** A Docker object name or ref: never starts with `-`, so it cannot be read as a flag. */
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/
/** An image reference (`name[:tag][@sha256:…]`), never starting with `-`. */
const IMAGE = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,511}$/
/** An environment variable name: letters, digits and `_`, not starting with a digit (lower case for RUN-09's `http_proxy`, which curl reads). */
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const LABEL_KEY = /^[a-z][a-z0-9.-]{0,127}$/

/** runc's error when a container asks for an AppArmor profile the host has not loaded (Docker does not check it first). */
const APPARMOR_FAILED = /apparmor failed to apply profile|unable to apply apparmor profile/i
/** The error detail in its place: the first line of runc's error does not say what to do. */
export const APPARMOR_NOT_LOADED =
  "the host has AppArmor and RUN-09's runner profile is not loaded, so the runner cannot start: run `sudo infra/runner/security/load-apparmor.sh` once (it lasts until the next reboot)"

/** Docker's error when it cannot mount a volume of the local driver with options (here: the workspace's overlay). */
const VOLUME_MOUNT_FAILED = /error while mounting volume|failed to mount local volume/i
/** The error detail in its place, followed by Docker's own line. */
export const OVERLAY_MOUNT_FAILED =
  "Docker could not mount the workspace volume, an overlay volume with nosuid,nodev as RUN-09's profile asks: the Docker provider needs a Linux daemon (Docker Engine, or Docker Desktop's VM) whose data folder supports overlayfs, and the workspace's three nexgile-layer- volumes"

/** A refused plain volume: what to do, since the provider never mounts it without `nosuid,nodev`. */
export function plainVolumeMessage(name: string): string {
  return `${name} is a plain Docker volume (made before the provider mounted /data nosuid,nodev, or by Docker for a missing name), and the provider does not mount /data without those flags: copy out what you need, remove it (docker volume rm ${name}) and start the workspace again, which makes a new one`
}

/** overlayfs takes its folders in one option, separated by `,` and `:`: a daemon path with either (or a space) cannot be a layer. */
const LAYER_PATH = /^\/[^,:\s]{1,4095}$/

/** Flags `security.dockerArgs` may not carry: the provider owns limits, name, network, ports, mounts of /data and privileges. */
const RESERVED_FLAGS = ['--cpus', '--memory', '-m', '--memory-swap', '--pids-limit', '--name', '--network', '--net', '--network-alias', '-p', '--publish', '-P', '--publish-all', '--privileged', '--pull', '--rm', '--restart']

export function containerName(runnerInstanceId: string): string {
  return `${CONTAINER_PREFIX}${runnerInstanceId}`
}

export function volumeName(workspaceId: string): string {
  return `${VOLUME_PREFIX}${workspaceId}`
}

export function layerVolumeName(workspaceId: string, layer: VolumeLayer): string {
  return `${LAYER_PREFIX}${workspaceId}-${layer}`
}

/** The runner instance id of a container ref, or null for a ref this provider did not name. */
export function instanceIdOf(providerRef: string): string | null {
  if (!providerRef.startsWith(CONTAINER_PREFIX)) return null
  const id = providerRef.slice(CONTAINER_PREFIX.length)
  return ID.test(id) ? id : null
}

// ---------------------------------------------------------------------------------------------------------------
// The egress gateway seam (RUN-09 registers its functions at platform-api start).

/** The runner's name on the egress gateway's network, the same for every runner instance of the workspace. */
export const RUNNER_NETWORK_ALIAS = 'runner'

export interface DockerEgressStart {
  workspaceId: string
  image: string
  externalNetwork: string
  env: Record<string, string>
  platformUrl: string
  /** The runner's alias on the gateway's network, to relay to (`RUNNER_NETWORK_ALIAS`). */
  runnerHost: string
  /** The runner's ports for the gateway to publish on the host and relay: RPC (9100) and health (9101). */
  runnerPorts: { rpc: number; health: number }
}

export interface DockerEgress {
  start(opts: DockerEgressStart): Promise<{ network: string; runnerEnv: Record<string, string> }>
  stop(workspaceId: string): Promise<void>
  /**
   * The host ports (on 127.0.0.1) the gateway publishes for the runner's RPC and health ports, or null while it has
   * none (not started, or gone). `status` builds the runner's endpoint from them.
   */
  ports(workspaceId: string): Promise<{ rpc: number; health: number } | null>
}

let registeredEgress: DockerEgress | null = null

/** RUN-09's gateway; returns a function that removes the registration. */
export function registerDockerEgress(egress: DockerEgress): () => void {
  registeredEgress = egress
  return () => {
    if (registeredEgress === egress) registeredEgress = null
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Running the CLI.

export interface DockerExecResult {
  code: number
  stdout: string
  stderr: string
}

/**
 * MCH-9: what is different on a machine that a customer connected (apps/own-machine/src/machine.ts), where this provider runs in every
 * environment: its own gateway in place of the registered one, and a runner with a certificate for its port.
 */
export interface DockerOnMachine {
  egress: DockerEgress
  /** On all that it makes. Nothing without them is listed: other containers on the machine are the customer's. */
  labels: Readonly<Record<string, string>>
  /** What a runner gets beside its token (`files`, in the same folder), variables, and arguments of the machine's own. */
  beside(spec: RunnerSpec): { files: Readonly<Record<string, string>>; env: Readonly<Record<string, string>>; args: readonly string[] }
}

/** Runs `docker <args>`; never a shell. Tests pass a recording one. */
export type DockerExec = (args: readonly string[], opts?: { timeoutMs?: number }) => Promise<DockerExecResult>

/** An exec that runs `binary` (default `docker` on PATH; DOCKER_HOST and DOCKER_CONTEXT apply as for the CLI). `env`: beside the environment of this process. */
export function createDockerExec(binary = 'docker', env?: Readonly<Record<string, string>>): DockerExec {
  return (args, opts) => runDocker(binary, args, opts, env)
}

async function runDocker(binary: string, args: readonly string[], opts: { timeoutMs?: number } = {}, env?: Readonly<Record<string, string>>): Promise<DockerExecResult> {
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn([binary, ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', ...(env && { env: { ...process.env, ...env } }) })
  } catch (err) {
    return { code: 127, stdout: '', stderr: `docker CLI could not be started: ${err instanceof Error ? err.message : String(err)}` }
  }
  const timeoutMs = opts.timeoutMs ?? 60_000
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill('SIGKILL')
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout as ReadableStream).text(), new Response(proc.stderr as ReadableStream).text(), proc.exited])
    if (timedOut) return { code: 124, stdout, stderr: `docker ${args[0] ?? ''} did not finish within ${timeoutMs} ms` }
    return { code, stdout, stderr }
  } finally {
    clearTimeout(timer)
  }
}

/** The default exec: the `docker` CLI on PATH. */
export const spawnDocker: DockerExec = createDockerExec()

/** `docker <args>` with its stdin and stdout open: a program in a container that waits for a word (MCH-1). */
export interface DockerTalk {
  say(line: string): void
  /** The next line of its output, or null when it ended. */
  hear(): Promise<string | null>
  /** Its exit code and what it wrote to stderr. */
  ended(): Promise<{ code: number; stderr: string }>
  kill(): void
}
export type DockerTalker = (args: readonly string[]) => DockerTalk

export const talkToDocker: DockerTalker = (args) => {
  const proc = Bun.spawn(['docker', ...args], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  const reader = proc.stdout.getReader()
  const decoder = new TextDecoder()
  const stderr = new Response(proc.stderr).text()
  let rest = ''
  return {
    say(line) {
      proc.stdin.write(`${line}\n`)
      void proc.stdin.flush()
    },
    async hear() {
      for (;;) {
        const at = rest.indexOf('\n')
        if (at >= 0) {
          const line = rest.slice(0, at)
          rest = rest.slice(at + 1)
          return line
        }
        const { value, done } = await reader.read()
        if (done) return null
        rest += decoder.decode(value, { stream: true })
      }
    },
    ended: async () => ({ code: await proc.exited, stderr: await stderr }),
    kill: () => proc.kill('SIGKILL'),
  }
}

export type DockerErrorKind = 'not_found' | 'conflict' | 'in_progress' | 'exists' | 'other'

export class DockerError extends Error {
  constructor(
    readonly command: string,
    readonly exitCode: number,
    readonly kind: DockerErrorKind,
    detail: string,
  ) {
    super(`docker ${command} failed (exit ${exitCode}): ${detail}`)
    this.name = 'DockerError'
  }
}

function classify(stderr: string): DockerErrorKind {
  // Docker 24+ says "No such container" / "no such volume"; networks answer "network <name> not found".
  if (/no such (container|object|volume|network)|network \S+ not found/i.test(stderr)) return 'not_found'
  if (/is already in use by container|Conflict\. The container name/i.test(stderr)) return 'conflict'
  if (/already in progress/i.test(stderr)) return 'in_progress'
  if (/already exists/i.test(stderr)) return 'exists'
  return 'other'
}

/**
 * Runs docker through `exec`; a non-zero exit throws `DockerError` unless its kind is in `ok`. The error's detail is
 * Docker's first line, or what to do in its place for the AppArmor profile and the workspace volume's overlay.
 */
export async function dockerCall(
  exec: DockerExec,
  args: readonly string[],
  opts: { ok?: readonly DockerErrorKind[]; timeoutMs?: number } = {},
): Promise<{ stdout: string; kind: DockerErrorKind | null }> {
  const r = await exec(args, opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {})
  if (r.code === 0) return { stdout: r.stdout, kind: null }
  const kind = classify(r.stderr)
  if (opts.ok?.includes(kind)) return { stdout: r.stdout, kind }
  const line = (r.stderr.trim().split('\n').find((l) => l.trim()) ?? 'no output').trim()
  let detail = line.slice(0, 300)
  if (APPARMOR_FAILED.test(r.stderr)) detail = APPARMOR_NOT_LOADED
  else if (VOLUME_MOUNT_FAILED.test(r.stderr) && r.stderr.includes(VOLUME_PREFIX)) detail = `${OVERLAY_MOUNT_FAILED}. Docker said: ${line.length > 300 ? `…${line.slice(-300)}` : line}`
  throw new DockerError(commandName(args), r.code, kind, detail)
}

/** `docker container create` → `container create`; only the subcommand words, never an argument value. */
function commandName(args: readonly string[]): string {
  const words: string[] = []
  for (const a of args) {
    if (a.startsWith('-') || words.length === 2) break
    words.push(a)
  }
  return words.join(' ')
}

// ---------------------------------------------------------------------------------------------------------------
// The arguments (pure, so docker-args.test.ts checks them exactly).

export interface DockerCreateInputs {
  /** The network the runner joins: RUNNER_DOCKER_NETWORK, or the egress gateway's network. */
  network: string
  /** The host folder bind-mounted at /run/nexgile-bootstrap (absolute). */
  bootstrapFolder: string
  /** The fake GitHub's certificate on the host, when the development variables apply (absolute). */
  devGhCaFile: string | null
  /** RUN-19: the fake GitLab's certificate on the host, when the development variables apply (absolute). */
  devGitLabCaFile?: string | null
  /** `process.platform` of the host; Linux gets `--add-host=host.docker.internal:host-gateway`. Null: the runner gets no name for the host. */
  hostPlatform: NodeJS.Platform | null
  /** MCH-9: `DockerOnMachine.beside`'s arguments. */
  extraArgs?: readonly string[]
  /** The egress gateway's proxy variables (RUN-09). */
  extraEnv?: Record<string, string>
  /**
   * Behind RUN-09's egress gateway: the runner gets the alias `runner` on `network` and publishes no port (Docker
   * publishes none on an internal network; the gateway does).
   */
  viaEgress?: boolean
}

/**
 * Development only, with the fake GitHub's variables: `env` with the fake's `host:port`s as the runner reaches them
 * added to `NEXGILE_EGRESS_ALLOWED_DOMAINS`: those of `GITHUB_WEB_URL` and `GITHUB_API_URL` on `host.docker.internal`
 * (OPS-01's `:4110`) and `NEXGILE_DEV_GH_HOST` (`:4112`, for `gh`). A thread's `git push` and `gh` run in RUN-16's
 * sandbox, whose proxy refused the fake without them, and RUN-09's gateway lets exactly these development ports of
 * `host.docker.internal` through when the list names them. github.com and api.github.com are on the starting list.
 */
export function withDevGithubEgress(env: Readonly<Record<string, string>>): Record<string, string> {
  const hosts = [DEV_GH_HOST]
  for (const name of ['GITHUB_WEB_URL', 'GITHUB_API_URL']) {
    const value = env[name]
    const url = value && URL.canParse(value) ? new URL(value) : null
    if (url?.hostname === 'host.docker.internal') hosts.push(url.host)
  }
  const list = (env.NEXGILE_EGRESS_ALLOWED_DOMAINS ?? '').split(',').filter(Boolean)
  for (const host of hosts) if (!list.includes(host)) list.push(host)
  return { ...env, NEXGILE_EGRESS_ALLOWED_DOMAINS: list.join(',') }
}

/** The environment a runner container gets: the spec's, the credential file, the development and egress variables. */
export function containerEnv(spec: RunnerSpec, inputs: Pick<DockerCreateInputs, 'devGhCaFile' | 'devGitLabCaFile' | 'extraEnv'>): Record<string, string> {
  const env: Record<string, string> = { ...(inputs.devGhCaFile ? withDevGithubEgress(spec.env) : spec.env), NEXGILE_RUNNER_CREDENTIAL_FILE: CREDENTIAL_FILE }
  if (inputs.devGhCaFile) {
    env.NEXGILE_DEV_GH_HOST = DEV_GH_HOST
    env.NEXGILE_DEV_GH_CA_FILE = DEV_GH_CA_TARGET
  }
  if (inputs.devGitLabCaFile) {
    env.NEXGILE_DEV_GITLAB_HOST = DEV_GITLAB_HOST
    env.NEXGILE_DEV_GITLAB_CA_FILE = DEV_GITLAB_CA_TARGET
    // Node and Bun read it at start, in addition to their own roots
    env.NODE_EXTRA_CA_CERTS = DEV_GITLAB_CA_TARGET
  }
  for (const [k, v] of Object.entries(inputs.extraEnv ?? {})) env[k] = v
  return env
}

function checkSpec(spec: RunnerSpec): void {
  for (const [field, value] of [
    ['orgId', spec.orgId],
    ['workspaceId', spec.workspaceId],
    ['runnerInstanceId', spec.runnerInstanceId],
  ] as const) {
    if (!ID.test(value)) throw new TypeError(`docker provider: ${field} is not an id`)
  }
  if (!IMAGE.test(spec.image)) throw new TypeError('docker provider: the image is not an image reference')
  for (const [k, v] of Object.entries(spec.labels)) {
    if (!LABEL_KEY.test(k) || !REF.test(v)) throw new TypeError(`docker provider: label ${JSON.stringify(k)} holds something other than an id`)
  }
}

function checkSecurityArgs(args: readonly string[]): void {
  for (const a of args) {
    const flag = a.split('=')[0] as string
    if (RESERVED_FLAGS.includes(flag)) throw new TypeError(`docker provider: security.dockerArgs may not set ${flag} (the provider sets it)`)
    if (/target=\/data(,|$)|^\/data:|:\/data(:|$)/.test(a)) throw new TypeError('docker provider: security.dockerArgs may not mount /data')
  }
}

/** The exact `docker` arguments that create the runner container of `spec`. */
export function dockerCreateArgs(spec: RunnerSpec, inputs: DockerCreateInputs): string[] {
  checkSpec(spec)
  if (!REF.test(inputs.network)) throw new TypeError('docker provider: the network is not a Docker name')
  if (spec.security.profile === 'runner') checkSecurityArgs(spec.security.dockerArgs)
  const limits = RESOURCE_CLASSES[spec.resourceClass]
  if (!limits) throw new TypeError('docker provider: unknown resource class')
  const env = containerEnv(spec, inputs)
  const args = [
    'container',
    'create',
    '--name',
    containerName(spec.runnerInstanceId),
    '--pull',
    'never',
    '--network',
    inputs.network,
  ]
  if (inputs.viaEgress) args.push('--network-alias', RUNNER_NETWORK_ALIAS)
  if (inputs.hostPlatform === 'linux') args.push('--add-host=host.docker.internal:host-gateway')
  args.push('--cpus', String(limits.cpus), '--memory', `${limits.memoryMiB}m`, '--memory-swap', `${limits.memoryMiB}m`, '--pids-limit', String(limits.pids))
  for (const k of Object.keys(spec.labels).sort()) args.push('--label', `${k}=${spec.labels[k]}`)
  args.push('--mount', `type=volume,source=${volumeName(spec.workspaceId)},target=${spec.volume.mountPath}`)
  args.push('--mount', `type=bind,source=${inputs.bootstrapFolder},target=${BOOTSTRAP_MOUNT},readonly`)
  if (inputs.devGhCaFile) args.push('--mount', `type=bind,source=${inputs.devGhCaFile},target=${DEV_GH_CA_TARGET},readonly`)
  if (inputs.extraArgs) args.push(...inputs.extraArgs)
  if (inputs.devGitLabCaFile) args.push('--mount', `type=bind,source=${inputs.devGitLabCaFile},target=${DEV_GITLAB_CA_TARGET},readonly`)
  if (spec.security.profile === 'none') for (const t of RUNNER_TMPFS) args.push('--tmpfs', t)
  else args.push(...spec.security.dockerArgs)
  if (!inputs.viaEgress) args.push('-p', `127.0.0.1::${RPC_PORT}`, '-p', `127.0.0.1::${HEALTH_PORT}`)
  for (const k of Object.keys(env).sort()) {
    const v = env[k] as string
    if (!ENV_KEY.test(k)) throw new TypeError(`docker provider: ${JSON.stringify(k)} is not an environment variable name`)
    if (/[\0\r\n]/.test(v)) throw new TypeError(`docker provider: ${k} holds a line break`)
    if (v.includes(spec.bootstrapToken)) throw new TypeError(`docker provider: ${k} holds the bootstrap token`)
    args.push('-e', `${k}=${v}`)
  }
  args.push(spec.image)
  return args
}

/** MCH-1: the label of a thread's volume that names the copy it lies on. */
export const COPIED_FROM_LABEL = 'nexgile.copied-from'
/** The folder of a copy's volume that holds the files. */
export const COPY_FILES_FOLDER = 'files'

function copyVolumeOf(copyRef: string): string {
  checkCopyRef(copyRef)
  return copyRef
}

// ---------------------------------------------------------------------------------------------------------------
// The workspace volume: an overlay with nosuid,nodev over three plain volumes (see the header).

/** True when `{{json .Options}}` of a volume is the workspace overlay: three layers and every `VOLUME_MOUNT_FLAGS`. */
export function isWorkspaceOverlay(optionsJson: string): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(optionsJson)
  } catch {
    return false
  }
  if (!parsed || typeof parsed !== 'object') return false
  const { type, device, o } = parsed as Record<string, unknown>
  if (type !== 'overlay' || device !== 'overlay' || typeof o !== 'string') return false
  const items = o.split(',')
  return VOLUME_MOUNT_FLAGS.every((f) => items.includes(f)) && ['lowerdir=', 'upperdir=', 'workdir='].every((k) => items.some((i) => i.startsWith(k)))
}

/** The workspace id of `nexgile-ws-<id>`, or null. */
function workspaceOfVolume(volumeRef: string): string | null {
  if (!volumeRef.startsWith(VOLUME_PREFIX)) return null
  const id = volumeRef.slice(VOLUME_PREFIX.length)
  return ID.test(id) ? id : null
}

/**
 * Makes the workspace's volume when it is missing (its three layers, then the overlay on their paths), or checks the
 * one there is: a plain volume of that name is refused. Idempotent and safe to run twice at once (Docker answers an
 * existing name with that volume); the overlay's options are read back, so a plain volume made at the same moment is
 * refused too. Also used by the snapshot restore (`labels`: `nexgile.restored-from`).
 */
export async function ensureWorkspaceVolume(
  exec: DockerExec,
  o: { orgId: string; workspaceId: string; labels?: Record<string, string>; from?: { copyRef: string; image: string } },
): Promise<{ volumeRef: string }> {
  if (!ID.test(o.workspaceId)) throw new TypeError('docker provider: workspaceId is not an id')
  if (!ID.test(o.orgId)) throw new TypeError('docker provider: orgId is not an id')
  const extra = Object.entries(o.labels ?? {})
  for (const [k, v] of extra) if (!LABEL_KEY.test(k) || !REF.test(v)) throw new TypeError(`docker provider: label ${JSON.stringify(k)} holds something other than an id`)
  const name = volumeName(o.workspaceId)
  const options = (): Promise<{ stdout: string; kind: DockerErrorKind | null }> => dockerCall(exec, ['volume', 'inspect', '--format', '{{json .Options}}', name], { ok: ['not_found'] })
  const refusePlain = (r: { stdout: string; kind: DockerErrorKind | null }): void => {
    if (r.kind === null && !isWorkspaceOverlay(r.stdout.trim())) throw new DockerError('volume inspect', 0, 'other', plainVolumeMessage(name))
  }
  const found = await options()
  refusePlain(found)
  if (found.kind === null) return { volumeRef: name }
  const copied = o.from ? copyVolumeOf(o.from.copyRef) : null
  const labels = ['--label', 'nexgile.managed=1', '--label', `nexgile.org=${o.orgId}`, '--label', `nexgile.workspace=${o.workspaceId}`, ...(copied ? ['--label', `${COPIED_FROM_LABEL}=${copied}`] : []), ...extra.flatMap(([k, v]) => ['--label', `${k}=${v}`])]
  // MCH-1: a thread's volume lies on the workspace's copy, in place of an empty folder
  if (copied && (await dockerCall(exec, ['volume', 'inspect', '--format', '{{.Name}}', copied], { ok: ['not_found'] })).kind === 'not_found') throw new VolumeCopyError('copy_missing', `docker: there is no copy ${copied}`)
  const layers = VOLUME_LAYERS.map((layer) => (copied && layer === 'lower' ? copied : layerVolumeName(o.workspaceId, layer)))
  for (const [i, layer] of layers.entries()) if (layer !== copied) await dockerCall(exec, ['volume', 'create', ...labels, '--label', `nexgile.volume-layer=${VOLUME_LAYERS[i]}`, layer])
  const paths = (await dockerCall(exec, ['volume', 'inspect', '--format', '{{.Mountpoint}}', ...layers])).stdout.trim().split('\n').map((l) => l.trim())
  if (paths.length !== layers.length || !paths.every((p) => LAYER_PATH.test(p))) {
    throw new DockerError('volume inspect', 0, 'other', `the daemon keeps volumes where overlayfs cannot name them (an absolute path without a comma, colon or space): ${paths.join(' ').slice(0, 200)}`)
  }
  const [lower, upper, work] = paths as [string, string, string]
  // `redirect_dir`: a folder of the copy can be renamed; without it overlayfs refuses that, and `npm install` renames folders
  if (copied && o.from) await giveFolderOfCopy(exec, o.from.image, copied, layers[1] as string)
  const under = copied ? `lowerdir=${lower}/${COPY_FILES_FOLDER},redirect_dir=on` : `lowerdir=${lower}`
  await dockerCall(exec, ['volume', 'create', '--driver', 'local', '--opt', 'type=overlay', '--opt', 'device=overlay', '--opt', `o=${under},upperdir=${upper},workdir=${work},${VOLUME_MOUNT_FLAGS.join(',')}`, ...labels, name])
  const made = await options()
  if (made.kind !== null) throw new DockerError('volume inspect', 1, 'not_found', `${name} was removed while it was made`)
  refusePlain(made)
  return { volumeRef: name }
}

/**
 * The top folder of an overlay is its writable layer's, which Docker makes for root. An empty volume gets the owner and
 * the mode of the image's folder at the first mount. One that lies on a copy is not empty, so nothing gives them, and
 * the runner (uid 10001) could not write its lease: the layer takes them from the copy here, before the overlay is made.
 */
async function giveFolderOfCopy(exec: DockerExec, image: string, copy: string, upper: string): Promise<void> {
  await dockerCall(exec, [
    'run', '--rm', '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--security-opt', 'no-new-privileges',
    '--mount', `type=volume,source=${copy},target=/copy,readonly`, '--mount', `type=volume,source=${upper},target=/upper`,
    '--entrypoint', 'sh', image, '-c', `chmod --reference=/copy/${COPY_FILES_FOLDER} /upper && chown --reference=/copy/${COPY_FILES_FOLDER} /upper`,
  ])
}

/** Removes the workspace's volume, then its layers (a volume in use throws before any layer is touched). */
export async function removeWorkspaceVolume(exec: DockerExec, volumeRef: string): Promise<void> {
  if (!REF.test(volumeRef)) return
  await dockerCall(exec, ['volume', 'rm', volumeRef], { ok: ['not_found'] })
  const workspaceId = workspaceOfVolume(volumeRef)
  if (!workspaceId) return
  for (const layer of VOLUME_LAYERS) await dockerCall(exec, ['volume', 'rm', layerVolumeName(workspaceId, layer)], { ok: ['not_found'] })
}

// ---------------------------------------------------------------------------------------------------------------
// Inspect output.

interface DockerState {
  Status?: string
  Running?: boolean
  Restarting?: boolean
  OOMKilled?: boolean
  ExitCode?: number
  Error?: string
  StartedAt?: string
}

type DockerPorts = Record<string, Array<{ HostIp?: string; HostPort?: string }> | null> | null

export function phaseOf(state: DockerState): RunnerPhase {
  switch (state.Status) {
    case 'created':
      return 'created'
    case 'running':
      return state.Restarting ? 'starting' : 'running'
    case 'restarting':
      return 'starting'
    case 'removing':
      return 'stopping'
    case 'paused':
      return 'stopped'
    case 'exited':
      return (state.ExitCode ?? 0) === 0 ? 'stopped' : 'failed'
    case 'dead':
      return 'failed'
    default:
      return 'failed'
  }
}

function hostPort(ports: DockerPorts, port: number): string | null {
  const bindings = ports?.[`${port}/tcp`] ?? null
  if (!bindings || bindings.length === 0) return null
  const b = bindings.find((x) => x.HostIp === '127.0.0.1') ?? bindings[0]
  return b?.HostPort && /^\d{1,5}$/.test(b.HostPort) ? b.HostPort : null
}

/** A runner's status from `{{json .State}}` and `{{json .NetworkSettings.Ports}}`. */
export function statusFromInspect(state: DockerState, ports: DockerPorts): RunnerStatus {
  const phase = phaseOf(state)
  const status: RunnerStatus = { phase }
  if (state.StartedAt && !state.StartedAt.startsWith('0001-')) status.startedAt = state.StartedAt
  if (state.Status === 'exited' || state.Status === 'dead') status.exitCode = state.ExitCode ?? 0
  if (state.OOMKilled) status.message = 'oom_killed'
  else if (state.Error) status.message = state.Error.slice(0, 300)
  if (phase === 'running') {
    const rpc = hostPort(ports, RPC_PORT)
    const health = hostPort(ports, HEALTH_PORT)
    if (rpc && health) status.endpoint = { rpcUrl: `ws://127.0.0.1:${rpc}`, healthUrl: `http://127.0.0.1:${health}/health` }
  }
  return status
}

// ---------------------------------------------------------------------------------------------------------------
// URLs seen from a runner.

const LOOPBACK_URL = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#@]*@)?(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i

/** `http://127.0.0.1:4110` → `http://host.docker.internal:4110`; any other URL is returned unchanged. */
export function dockerReachable(url: string): string {
  return url.replace(LOOPBACK_URL, (_m, scheme: string, userinfo: string | undefined) => `${scheme}${userinfo ?? ''}host.docker.internal`)
}

// ---------------------------------------------------------------------------------------------------------------

export interface DockerRunnerProviderOptions {
  env: NexgileEnv
  /** RUNNER_DOCKER_NETWORK. */
  network: string
  /** RUNNER_DOCKER_PLATFORM_URL (the runner's NEXGILE_PLATFORM_URL). */
  platformUrl: string
  /** RUNNER_DOCKER_BOOTSTRAP_DIR, absolute. */
  bootstrapDir: string
  /** RUNNER_DOCKER_DEV_GH_CA_FILE, absolute (null: no certificate of a fake GitHub is ever mounted). */
  devGhCaFile: string | null
  /** RUN-19: RUNNER_DOCKER_DEV_GITLAB_CA_FILE, absolute (none: no fake GitLab certificate is mounted). */
  devGitLabCaFile?: string
  /**
   * What every runner spec gets (`runnerSecurity`): RUN-09's profile from `loadDockerRunnerSecurity`, which
   * `providerFor` always passes. Default `{ profile: 'none' }`, which only the stub image works under (tests).
   */
  security?: RunnerSecuritySpec
  /** RUNNER_IMAGE: the image in which volumes are copied for threads (MCH-1). Without it the provider makes no copies. */
  copyImage?: string
  logger?: Logger
  exec?: DockerExec
  /** Default `process.platform`. */
  hostPlatform?: NodeJS.Platform
  /** MCH-9: on a customer's own machine. */
  onMachine?: DockerOnMachine
  /** MCH-8: what a workspace gets of this machine's virtualisation, for phones (`kvmArgs`); without it nothing. */
  kvm?: typeof kvmArgs
}

export class DockerRunnerProvider implements RunnerProvider {
  readonly name = 'docker'
  readonly sharesMachine = true
  readonly runnerPlatformUrl: string
  /** Its runners (the stub, RUN-02's image) register with PLT-15's control channel. */
  readonly registers = true
  readonly runnerSecurity: RunnerSecuritySpec
  readonly copies?: VolumeCopies
  private readonly exec: DockerExec
  private readonly hostPlatform: NodeJS.Platform
  private network: Promise<void> | null = null
  private caMissingLogged = false

  constructor(private readonly o: DockerRunnerProviderOptions) {
    if (!o.onMachine && (o.env === 'staging' || o.env === 'production')) throw new Error(`the Docker runner provider is for development and test only, not ${o.env}`)
    if (!REF.test(o.network)) throw new TypeError('docker provider: RUNNER_DOCKER_NETWORK is not a Docker network name')
    for (const [name, p] of [
      ['RUNNER_DOCKER_BOOTSTRAP_DIR', o.bootstrapDir],
      ['RUNNER_DOCKER_DEV_GH_CA_FILE', o.devGhCaFile ?? '/'],
      ['RUNNER_DOCKER_DEV_GITLAB_CA_FILE', o.devGitLabCaFile ?? '/'],
    ] as const) {
      if (!isAbsolute(p) || p.includes(',')) throw new TypeError(`docker provider: ${name} must be an absolute path without a comma`)
    }
    this.runnerPlatformUrl = o.platformUrl
    this.runnerSecurity = o.security ?? { profile: 'none' }
    if (this.runnerSecurity.profile === 'runner') checkSecurityArgs(this.runnerSecurity.dockerArgs)
    this.exec = o.exec ?? spawnDocker
    this.hostPlatform = o.hostPlatform ?? process.platform
    if (o.copyImage) {
      if (!IMAGE.test(o.copyImage)) throw new TypeError('docker provider: copyImage is not an image reference')
      this.copies = new DockerVolumeCopies({ exec: this.exec, image: o.copyImage })
    }
  }

  reachableFromRunner(url: string): string {
    return dockerReachable(url)
  }

  private get egress(): DockerEgress | null {
    return this.o.onMachine?.egress ?? registeredEgress
  }

  /** `--filter` for what this provider made. */
  private mine(label: string): string[] {
    return [label, ...Object.entries(this.o.onMachine?.labels ?? {}).map(([k, v]) => `${k}=${v}`)].flatMap((l) => ['--filter', `label=${l}`])
  }

  private volumeOf(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    const labels = this.o.onMachine?.labels
    return ensureWorkspaceVolume(this.exec, { orgId: spec.orgId, workspaceId: spec.workspaceId, ...(labels && { labels }), ...(spec.volume.from && { from: { copyRef: spec.volume.from.copyRef, image: spec.image } }) })
  }

  /** Runs docker; a non-zero exit throws `DockerError` unless its kind is in `ok`. */
  private run(args: readonly string[], opts: { ok?: readonly DockerErrorKind[]; timeoutMs?: number } = {}): Promise<{ stdout: string; kind: DockerErrorKind | null }> {
    return dockerCall(this.exec, args, opts)
  }

  private ensureNetwork(): Promise<void> {
    this.network ??= (async () => {
      const inspected = await this.run(['network', 'inspect', '--format', '{{.Name}}', this.o.network], { ok: ['not_found'] })
      if (inspected.kind === 'not_found') await this.run(['network', 'create', '--label', 'nexgile.managed=1', this.o.network], { ok: ['exists'] })
    })().catch((err: unknown) => {
      this.network = null
      throw err
    })
    return this.network
  }

  /** The certificate file when the development variables apply, else null (missing: logged once). */
  private devGhCa(): string | null {
    if (this.o.env !== 'development' || !this.o.devGhCaFile) return null
    if (existsSync(this.o.devGhCaFile)) return this.o.devGhCaFile
    if (!this.caMissingLogged) {
      this.caMissingLogged = true
      this.o.logger?.warn('The fake GitHub certificate is missing; runners start without NEXGILE_DEV_GH_* (start the local stack to create it)', {
        event: 'runner_dev_gh_ca_missing',
        path: this.o.devGhCaFile,
      })
    }
    return null
  }

  /** RUN-19: the fake GitLab's certificate when the development variables apply and it exists, else null. */
  private devGitLabCa(): string | null {
    if (this.o.env !== 'development' || !this.o.devGitLabCaFile) return null
    return existsSync(this.o.devGitLabCaFile) ? this.o.devGitLabCaFile : null
  }

  private bootstrapFolder(runnerInstanceId: string): string {
    if (!ID.test(runnerInstanceId)) throw new TypeError('docker provider: runnerInstanceId is not an id')
    return join(this.o.bootstrapDir, runnerInstanceId)
  }

  /** Writes the token file: parent 0700, folder 0755, file 0644 (uid 10001 in the container reads it). */
  private writeBootstrap(spec: RunnerSpec, beside: Readonly<Record<string, string>> = {}): string {
    mkdirSync(this.o.bootstrapDir, { recursive: true, mode: 0o700 })
    chmodSync(this.o.bootstrapDir, 0o700)
    const folder = this.bootstrapFolder(spec.runnerInstanceId)
    mkdirSync(folder, { recursive: true, mode: 0o755 })
    chmodSync(folder, 0o755)
    for (const [name, text] of Object.entries({ ...beside, [BOOTSTRAP_FILE_NAME]: spec.bootstrapToken })) {
      const file = join(folder, name)
      writeFileSync(file, text, { mode: 0o644 })
      chmodSync(file, 0o644)
    }
    return folder
  }

  private removeBootstrap(providerRef: string): void {
    const id = instanceIdOf(providerRef)
    if (id) rmSync(this.bootstrapFolder(id), { recursive: true, force: true })
  }

  /** What is in the folder, not the folder: it stays mounted in the running container (see the file's comment). */
  private emptyBootstrap(providerRef: string): void {
    const id = instanceIdOf(providerRef)
    if (!id) return
    const folder = this.bootstrapFolder(id)
    if (!existsSync(folder)) return
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true, force: true })
  }

  /** The folder of an instance's bootstrap file on the host, while it exists (tests, the manual check). */
  bootstrapPathOf(runnerInstanceId: string): string {
    return this.bootstrapFolder(runnerInstanceId)
  }

  async ensureVolume(spec: RunnerSpec): Promise<{ volumeRef: string }> {
    checkSpec(spec)
    return this.volumeOf(spec)
  }

  async create(spec: RunnerSpec): Promise<{ providerRef: string }> {
    checkSpec(spec)
    // First: Docker would make a missing volume plain, and a plain one is never mounted (wake comes here too).
    await this.volumeOf(spec)
    const name = containerName(spec.runnerInstanceId)
    let network = this.o.network
    let extraEnv: Record<string, string> = {}
    const devGhCaFile = this.devGhCa()
    const { egress } = this
    if (egress) {
      const started = await egress.start({
        workspaceId: spec.workspaceId,
        image: spec.image,
        externalNetwork: this.o.network,
        env: devGhCaFile ? withDevGithubEgress(spec.env) : { ...spec.env },
        platformUrl: this.o.platformUrl,
        runnerHost: RUNNER_NETWORK_ALIAS,
        runnerPorts: { rpc: RPC_PORT, health: HEALTH_PORT },
      })
      network = started.network
      extraEnv = started.runnerEnv
    } else {
      await this.ensureNetwork()
    }
    const beside = this.o.onMachine?.beside(spec)
    const extraArgs = [...(beside?.args ?? []), ...this.kvmFor(spec)]
    const args = dockerCreateArgs(spec, {
      network,
      bootstrapFolder: this.writeBootstrap(spec, beside?.files),
      devGhCaFile,
      devGitLabCaFile: this.devGitLabCa(),
      // the machine of a customer has no name in a workspace
      hostPlatform: this.o.onMachine && this.o.env !== 'development' ? null : this.hostPlatform,
      extraEnv: { ...extraEnv, ...beside?.env },
      extraArgs,
      viaEgress: egress !== null,
    })
    try {
      await this.run(args, { ok: ['conflict'] })
    } catch (err) {
      // The network was removed since this process created it: create it again on the next attempt.
      if (!egress && err instanceof DockerError && /network .*not found/i.test(err.message)) this.network = null
      throw err
    }
    return { providerRef: name }
  }

  /** A workspace starts all the same on a machine whose virtualisation is gone: only its phones do not. */
  private kvmFor(spec: RunnerSpec): string[] {
    try {
      return this.o.kvm?.(spec.resourceClass) ?? []
    } catch (err) {
      if (!(err instanceof NoKvm)) throw err
      this.o.logger?.warn(`No phones on this machine: ${err.message}`, { event: 'runner_docker_no_kvm' })
      return []
    }
  }

  async start(providerRef: string): Promise<void> {
    if (!REF.test(providerRef)) throw new DockerError('container start', 1, 'not_found', 'no such container')
    await this.run(['container', 'start', providerRef])
  }

  async wake(providerRef: string, spec: RunnerSpec): Promise<{ providerRef: string }> {
    checkSpec(spec)
    const next = containerName(spec.runnerInstanceId)
    if (providerRef !== next) await this.removeContainer(providerRef)
    await this.create(spec)
    await this.start(next)
    return { providerRef: next }
  }

  async stop(providerRef: string, opts: { graceSeconds: number }): Promise<void> {
    const grace = Math.max(0, Math.floor(opts.graceSeconds))
    if (REF.test(providerRef)) await this.run(['container', 'stop', '--timeout', String(grace), providerRef], { ok: ['not_found'], timeoutMs: (grace + 30) * 1000 })
    this.removeBootstrap(providerRef)
  }

  private async removeContainer(providerRef: string): Promise<void> {
    if (!REF.test(providerRef)) return
    const r = await this.run(['container', 'rm', '--force', providerRef], { ok: ['not_found', 'in_progress'] })
    if (r.kind === 'in_progress') {
      const deadline = Date.now() + 30_000
      while ((await this.status(providerRef)).phase !== 'absent') {
        if (Date.now() > deadline) throw new DockerError('container rm', 1, 'in_progress', 'the removal did not finish within 30 s')
        await Bun.sleep(200)
      }
    }
    this.removeBootstrap(providerRef)
  }

  async delete(providerRef: string): Promise<void> {
    const { egress } = this
    let workspaceId: string | null = null
    if (egress && REF.test(providerRef)) {
      const r = await this.run(['container', 'inspect', '--format', '{{index .Config.Labels "nexgile.workspace"}}', providerRef], { ok: ['not_found'] })
      const label = r.kind === null ? r.stdout.trim() : ''
      workspaceId = ID.test(label) ? label : null
    }
    await this.removeContainer(providerRef)
    if (egress && workspaceId) await egress.stop(workspaceId)
  }

  volumeRefOf(workspaceId: string): string {
    return volumeName(workspaceId)
  }

  async deleteVolume(volumeRef: string): Promise<void> {
    await removeWorkspaceVolume(this.exec, volumeRef)
  }

  async status(providerRef: string): Promise<RunnerStatus> {
    if (!REF.test(providerRef)) return { phase: 'absent' }
    const { egress } = this
    // Behind the egress gateway the runner publishes nothing; its workspace label says whose gateway to ask.
    const format = egress ? '{{json .State}}\t{{json .NetworkSettings.Ports}}\t{{index .Config.Labels "nexgile.workspace"}}' : '{{json .State}}\t{{json .NetworkSettings.Ports}}'
    const r = await this.run(['container', 'inspect', '--format', format, providerRef], { ok: ['not_found'], timeoutMs: 15_000 })
    if (r.kind === 'not_found') return { phase: 'absent' }
    const [stateJson, portsJson, workspaceLabel] = r.stdout.trim().split('\t')
    let state: DockerState
    let ports: DockerPorts
    try {
      state = JSON.parse(stateJson ?? '') as DockerState
      ports = JSON.parse(portsJson ?? 'null') as DockerPorts
    } catch {
      throw new DockerError('container inspect', 0, 'other', 'unexpected output')
    }
    const status = statusFromInspect(state, egress ? null : ports)
    const workspaceId = workspaceLabel?.trim() ?? ''
    if (egress && status.phase === 'running' && ID.test(workspaceId)) {
      const published = await egress.ports(workspaceId)
      if (published) status.endpoint = { rpcUrl: `${this.o.onMachine ? 'wss' : 'ws'}://127.0.0.1:${published.rpc}`, healthUrl: `http://127.0.0.1:${published.health}/health` }
    }
    return status
  }

  async listManaged(): Promise<ManagedRunner[]> {
    const r = await this.run(['container', 'ls', '--all', '--no-trunc', ...this.mine('nexgile.managed=1'), '--format', '{{.Names}}\t{{.Label "nexgile.workspace"}}\t{{.Label "nexgile.instance"}}'], { timeoutMs: 30_000 })
    const out: ManagedRunner[] = []
    for (const line of r.stdout.split('\n')) {
      const [name, workspaceId, runnerInstanceId] = line.trim().split('\t')
      if (!name?.startsWith(CONTAINER_PREFIX) || !workspaceId || !runnerInstanceId) continue
      if (!ID.test(workspaceId) || !ID.test(runnerInstanceId)) continue
      out.push({ providerRef: name, workspaceId, runnerInstanceId })
    }
    return out
  }

  /**
   * Workspaces with an egress gateway container or network of RUN-09 (label `nexgile.egress.workspace`, names
   * `nexgile-egress-<workspace>`), for the orphan clean-up of step 6.
   */
  async listWorkspaceResources(): Promise<string[]> {
    const format = `{{.Label "${EGRESS_LABEL}"}}`
    const containers = await this.run(['container', 'ls', '--all', ...this.mine(EGRESS_LABEL), '--format', format], { timeoutMs: 30_000 })
    const networks = await this.run(['network', 'ls', ...this.mine(EGRESS_LABEL), '--format', format], { timeoutMs: 30_000 })
    const ids = new Set<string>()
    for (const line of `${containers.stdout}\n${networks.stdout}`.split('\n')) {
      const id = line.trim()
      if (ID.test(id)) ids.add(id)
    }
    return [...ids].sort()
  }

  /** The workspace's egress gateway and its network (RUN-09's `stop` when registered); never the volume. */
  async deleteWorkspaceResources(workspaceId: string): Promise<void> {
    if (!ID.test(workspaceId)) return
    const { egress } = this
    if (egress) {
      await egress.stop(workspaceId)
      return
    }
    const name = `${EGRESS_PREFIX}${workspaceId}`
    await this.run(['container', 'rm', '--force', name], { ok: ['not_found', 'in_progress'] })
    await this.run(['network', 'rm', name], { ok: ['not_found'] })
  }

  async onRunning(providerRef: string): Promise<void> {
    // The token goes, the folder stays until stop, delete or wake: with the folder removed here, a workspace's first
    // checkout failed with "bwrap: Can't mount tmpfs on /run/nexgile-bootstrap" (Cloud runner image run 49445871685)
    this.emptyBootstrap(providerRef)
  }
}
